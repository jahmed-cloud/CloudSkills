import { allowedSubscriptions } from './auth.js';
import { page } from '../../core/mcp/schemas.js';

const version = /^\d+\.\d+\.\d+$/;
const resourceGroupName = /^[a-z0-9_().-]{1,90}$/i;
const subscriptionPath = '/subscriptions/[0-9a-f-]{36}';
const managementGroupPath = '/providers/Microsoft\\.Management/managementGroups/[a-z0-9_.()-]+';
const policyLists = new RegExp(`^${subscriptionPath}(?:/resourceGroups/[a-z0-9_.()-]{1,90})?/providers/Microsoft\\.Authorization/policy(?:Assignments|Exemptions)\\?`, 'i');
const definitionPath = new RegExp(`^((?:${subscriptionPath}|${managementGroupPath})?/providers/Microsoft\\.Authorization/(policyDefinitions|policySetDefinitions))/([^/]+)(?:/versions/(\\d+\\.\\d+\\.\\d+))?$`, 'i');
const apiVersion = '2025-11-01';
const recordLimit = 5000;

function parseDefinitionId(id) {
  if (typeof id !== 'string' || /\/\.\.?(?:\/|$)/.test(id)) return null;
  const match = definitionPath.exec(id);
  if (!match) return null;
  try {
    // ARM may supply a raw resource name or its encoded form. Validate the decoded
    // name before encoding it as exactly one path segment for the outgoing GET.
    const name = decodeURIComponent(match[3]);
    if (/[<>%&:\\?/\u0000-\u001f\u007f]/u.test(name) || name.endsWith(' ') || name === '.' || name === '..') return null;
    const base = `${match[1]}/${encodeURIComponent(name)}`;
    const version = match[4];
    return { path: version ? `${base}/versions/${version}` : base, kind: match[2], version };
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}

export function isPolicyReadPath(path) {
  const pathname = path.split('?')[0];
  if (/\/\.\.?(?:\/|$)/.test(pathname)) return false;
  return policyLists.test(path) || parseDefinitionId(pathname)?.path === pathname;
}

function project(source, fields) {
  return Object.fromEntries(fields.filter(field => Object.hasOwn(source, field)).map(field => [field, source[field]]));
}

function assignmentEvidence({ id, name, properties: p }, scope) {
  const normalizedScope = scope.toLowerCase();
  const exclusions = (p.notScopes ?? []).map(value => value.toLowerCase().replace(/\/$/, ''));
  const assignmentScope = p.scope?.toLowerCase().replace(/\/$/, '');
  const matched = exclusions.some(excluded =>
    excluded === assignmentScope || normalizedScope === excluded || normalizedScope.startsWith(`${excluded}/`));
  // Subscription/resource-group IDs do not contain their management group ancestry.
  const unknownAncestor = exclusions.some(excluded => /^\/providers\/microsoft\.management\/managementgroups\/[^/]+$/.test(excluded));
  const excludedAtScope = matched || (unknownAncestor ? null : false);
  return {
    id, name, ...project(p, ['displayName', 'scope', 'policyDefinitionId', 'definitionVersion', 'effectiveDefinitionVersion', 'parameters', 'notScopes', 'overrides', 'resourceSelectors']),
    inherited: typeof p.scope === 'string' ? p.scope.toLowerCase() !== normalizedScope : null,
    enforcementMode: p.enforcementMode ?? 'Default',
    excludedAtScope,
  };
}

async function listAtScope(reader, scope, view) {
  const params = new URLSearchParams({ 'api-version': view === 'assignments' ? apiVersion : '2022-07-01-preview', '$filter': 'atScope()' });
  if (view === 'assignments') params.set('$expand', 'EffectiveDefinitionVersion');
  const endpoint = view === 'assignments' ? 'policyAssignments' : 'policyExemptions';
  const records = [];
  for await (const result of reader.armPages(`${scope}/providers/Microsoft.Authorization/${endpoint}?${params}`)) {
    if (!Array.isArray(result?.value) || result.value.some(row => typeof row?.id !== 'string' || !row.properties || typeof row.properties !== 'object')) {
      throw new Error('Azure Policy returned an invalid evidence page');
    }
    if (records.length + result.value.length > recordLimit) throw new Error('Azure Policy scope exceeds 5,000 records; choose a narrower scope');
    for (const row of result.value) records.push(row);
  }
  return records.sort((a, b) => a.id.localeCompare(b.id));
}

async function readDefinition(reader, subscription, id, effectiveVersion, requestedVersion) {
  const definition = parseDefinitionId(id);
  const foreignSubscription = typeof id === 'string' && /^\/subscriptions\/([^/]+)\//i.exec(id);
  if (!definition ||
      (foreignSubscription && foreignSubscription[1].toLowerCase() !== subscription)) {
    throw new Error('Azure Policy definition reference is outside supported scope or has an unsupported path');
  }
  const pinned = definition.version || [effectiveVersion, requestedVersion].find(value => typeof value === 'string' && version.test(value));
  const path = pinned && !definition.version ? `${definition.path}/versions/${pinned}` : definition.path;
  const document = await reader.request(`${path}?api-version=${apiVersion}`);
  if (!document?.properties || typeof document.properties !== 'object') throw new Error('Azure Policy returned an invalid definition');
  const builtIn = id.toLowerCase().startsWith('/providers/microsoft.authorization/');
  const versionStatus = pinned ? 'exact' : (requestedVersion || builtIn ? 'unresolved' : 'unversioned');
  return {
    id, version: pinned ?? null,
    versionStatus,
    initiative: definition.kind.toLowerCase() === 'policysetdefinitions', properties: document.properties,
  };
}

async function definitionEvidence(reader, subscription, scope, { assignmentId, referenceId, limit, offset }) {
  if (!assignmentId) throw new Error('Provide an assignment ID from the assignments view');
  const records = await listAtScope(reader, scope, 'assignments');
  const assigned = records.find(row => row.id.toLowerCase() === assignmentId.toLowerCase());
  if (!assigned) throw new Error('Azure Policy assignment was not returned for the requested scope');
  const assignment = assignmentEvidence(assigned, scope);
  const root = await readDefinition(reader, subscription, assignment.policyDefinitionId, assignment.effectiveDefinitionVersion, assignment.definitionVersion);
  const properties = root.properties;
  const definition = {
    id: root.id, version: root.version, versionStatus: root.versionStatus,
    ...project(properties, ['displayName', 'mode', 'parameters', 'policyRule']),
  };
  if (!root.initiative) {
    if (referenceId) throw new Error('Azure Policy assignment is a standalone definition');
    return { assignment, definition };
  }
  if (!Array.isArray(properties.policyDefinitions)) throw new Error('Azure Policy initiative returned an invalid member list');
  const members = properties.policyDefinitions.map(member => project(member, ['policyDefinitionReferenceId', 'policyDefinitionId', 'definitionVersion', 'effectiveDefinitionVersion', 'parameters', 'groupNames']));
  if (!referenceId) return { assignment, initiative: definition, members: page(members, limit, offset) };
  const member = members.find(candidate => candidate.policyDefinitionReferenceId === referenceId);
  if (!member) throw new Error('Azure Policy member reference was not found in the assigned initiative');
  const child = await readDefinition(reader, subscription, member.policyDefinitionId, member.effectiveDefinitionVersion, member.definitionVersion);
  return {
    assignment, initiative: definition, member,
    definition: { id: child.id, version: child.version, versionStatus: child.versionStatus, ...project(child.properties, ['displayName', 'mode', 'parameters', 'policyRule']) },
  };
}

export async function readPolicyScope(reader, { subscription, resourceGroup, view = 'assignments', limit = 10, offset = 0, assignmentId, referenceId }) {
  const [id] = allowedSubscriptions([subscription], reader.subscriptions);
  if (resourceGroup !== undefined && (!resourceGroupName.test(resourceGroup) || resourceGroup.endsWith('.'))) throw new Error('Invalid Azure resource group name');
  if (view !== 'definition' && (assignmentId || referenceId)) throw new Error('Provide assignmentId and referenceId only for the definition view');
  const scope = `/subscriptions/${id}${resourceGroup ? `/resourceGroups/${resourceGroup}` : ''}`;
  const collectedAt = new Date().toISOString();
  const limitations = [
    'Evidence is limited to the requested subscription or resource group and the server identity’s Azure visibility. Descendant assignments and resource-specific exemptions are outside this scope.',
    'A null excludedAtScope requires management group ancestry to resolve an exclusion.',
    'This is policy evidence, not an Azure Policy evaluator or a prediction of deployment success. Check selectors, exclusions, exemptions, effect overrides and definition versions before deriving a constraint.',
  ];
  let evidence;
  if (view === 'definition') {
    evidence = await definitionEvidence(reader, id, scope, { assignmentId, referenceId, limit, offset });
  } else {
    const records = await listAtScope(reader, scope, view);
    const result = page(records, limit, offset);
    const items = result.items.map(row => view === 'assignments'
      ? assignmentEvidence(row, scope)
      : { id: row.id, name: row.name, ...project(row.properties, ['displayName', 'policyAssignmentId', 'policyDefinitionReferenceIds', 'exemptionCategory', 'expiresOn', 'resourceSelectors', 'assignmentScopeValidation']) });
    evidence = { ...result, items };
  }
  const result = { scope, view, collectedAt, ...evidence, limitations };
  if (Buffer.byteLength(JSON.stringify(result)) > 256 * 1024) throw new Error('Azure Policy evidence exceeds 256 KiB; use a smaller page or review this definition in Azure');
  return result;
}

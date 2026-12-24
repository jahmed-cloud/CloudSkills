import { get, hash, normalize } from './model.js';
import { serviceName } from './names.js';
import { wording } from './wording.js';

// Each check links to the Microsoft Learn reference that defines the property it reads.
const reference = type => `https://learn.microsoft.com/azure/templates/${type}`;
const tagging = 'https://learn.microsoft.com/azure/cloud-adoption-framework/ready/azure-best-practices/resource-tagging';
const unattachedDisks = 'https://learn.microsoft.com/azure/virtual-machines/disks-find-unattached-portal';
const basicLoadBalancer = 'https://learn.microsoft.com/azure/load-balancer/load-balancer-basic-upgrade-guidance';
const basicPublicIp = 'https://learn.microsoft.com/azure/virtual-network/ip-services/public-ip-basic-upgrade-guidance';
const sharedKeyAccess = 'https://learn.microsoft.com/azure/storage/common/shared-key-authorization-prevent';
const appServiceTls = 'https://learn.microsoft.com/azure/app-service/tls-minimum-version';
const appServiceFtp = 'https://learn.microsoft.com/azure/app-service/deploy-ftp';
// Azure manages these subnets and does not support a network security group on them.
const subnetsWithoutNsgSupport = ['gatewaysubnet', 'azurefirewallsubnet', 'azurefirewallmanagementsubnet', 'routeserversubnet'];
const privateOnly = ['Disabled', 'SecuredByPerimeter'];
const tls12 = ['1.2', '1.3'];
const zoneHa = ['ZoneRedundant', 'SameZone'];

/**
 * Property checks per resource type, in the shape the Resource Graph inventory returns.
 * `expected` is the value to match; an array means any listed value passes. `operator: 'notEquals'`
 * fails on the listed value instead. `when` names a property that must be present for the check to apply, and
 * `unless` a [path, value] pair that makes it not apply.
 * String comparison ignores case. A missing property is unknown: service defaults are never assumed.
 */
const catalog = {
  'microsoft.keyvault/vaults': [
    ['AZ-KV-001', 'security', 'properties.enablePurgeProtection', true, 'high', 'Key Vault purge protection', 'Enable purge protection after reviewing the retention and recovery requirements.'],
    ['AZ-KV-002', 'identity', 'properties.enableRbacAuthorization', true, 'medium', 'Key Vault uses Azure RBAC', 'Plan migration from access policies to least-privilege Azure RBAC.'],
    ['AZ-KV-003', 'network', 'properties.publicNetworkAccess', 'Disabled', 'high', 'Key Vault public network access', 'Validate private endpoint and DNS connectivity before disabling public network access.'],
    ['AZ-KV-004', 'security', 'properties.enableSoftDelete', true, 'high', 'Key Vault soft delete', 'Turn on soft delete after agreeing the retention period; Azure does not allow it to be turned off again.'],
  ],
  'microsoft.storage/storageaccounts': [
    ['AZ-ST-001', 'security', 'properties.supportsHttpsTrafficOnly', true, 'high', 'Storage requires HTTPS', 'Require secure transfer and validate dependent clients.'],
    ['AZ-ST-002', 'security', 'properties.allowBlobPublicAccess', false, 'high', 'Storage disallows anonymous blob access', 'Disable anonymous blob access unless a reviewed workload exception requires it.'],
    ['AZ-ST-003', 'security', 'properties.minimumTlsVersion', ['TLS1_2', 'TLS1_3'], 'medium', 'Storage minimum TLS version', 'Require TLS 1.2 or a subsequently supported stronger minimum.'],
    ['AZ-ST-004', 'network', 'properties.publicNetworkAccess', 'Disabled', 'medium', 'Storage public network access', 'Review workload exposure requirements; prefer private endpoints where applicable.'],
    ['AZ-ST-005', 'security', 'properties.allowSharedKeyAccess', false, 'medium', 'Storage disallows shared key access', 'Move clients to Microsoft Entra ID, then turn off shared key access; this also blocks shared access signatures signed with an account key.', { source: sharedKeyAccess }],
    ['AZ-ST-006', 'security', 'properties.allowCrossTenantReplication', false, 'medium', 'Storage disallows cross-tenant replication', 'Turn off cross-tenant replication unless a reviewed replication policy needs it.'],
  ],
  'microsoft.web/sites': [
    ['AZ-WEB-001', 'security', 'properties.httpsOnly', true, 'high', 'Web application requires HTTPS', 'Enable HTTPS-only access after validating redirect behavior.'],
    ['AZ-WEB-002', 'security', 'properties.siteConfig.minTlsVersion', tls12, 'medium', 'Web application minimum TLS version', 'Set the minimum inbound TLS version to 1.2 after confirming client support.', { source: appServiceTls }],
    ['AZ-WEB-003', 'security', 'properties.siteConfig.ftpsState', ['Disabled', 'FtpsOnly'], 'high', 'Web application blocks plain FTP', 'Turn FTP off, or allow FTPS only if a team still deploys that way.', { source: appServiceFtp }],
    ['AZ-WEB-004', 'security', 'properties.siteConfig.scmMinTlsVersion', tls12, 'medium', 'Web application deployment site minimum TLS version', 'Set the minimum TLS version of the deployment (SCM) site to 1.2 after confirming that build agents support it.', { source: appServiceTls }],
    ['AZ-WEB-005', 'security', 'properties.siteConfig.remoteDebuggingEnabled', false, 'low', 'Web application remote debugging is off', 'Turn off remote debugging when nobody is debugging the app.'],
  ],
  'microsoft.sql/servers': [
    ['AZ-SQL-001', 'network', 'properties.publicNetworkAccess', privateOnly, 'high', 'SQL server public network access', 'Connect through private endpoints, then disable public network access.'],
    ['AZ-SQL-002', 'security', 'properties.minimalTlsVersion', tls12, 'medium', 'SQL server minimum TLS version', 'Set the minimum TLS version to 1.2 after confirming client driver support.'],
    ['AZ-SQL-003', 'identity', 'properties.administrators.azureADOnlyAuthentication', true, 'high', 'SQL server uses Microsoft Entra authentication only', 'Move applications to managed identities, then enable Microsoft Entra-only authentication.'],
  ],
  'microsoft.dbforpostgresql/flexibleservers': [
    ['AZ-PG-001', 'network', 'properties.network.publicNetworkAccess', 'Disabled', 'high', 'PostgreSQL public network access', 'Use virtual network integration or private endpoints, then disable public network access.'],
    ['AZ-PG-002', 'identity', 'properties.authConfig.passwordAuth', 'Disabled', 'medium', 'PostgreSQL uses Microsoft Entra authentication only', 'Move applications to Microsoft Entra authentication, then disable password authentication.'],
    ['AZ-PG-003', 'reliability', 'properties.highAvailability.mode', zoneHa, 'medium', 'PostgreSQL high availability', 'Enable zone-redundant high availability for production servers.'],
    ['AZ-PG-004', 'reliability', 'properties.backup.geoRedundantBackup', 'Enabled', 'low', 'PostgreSQL geo-redundant backup', 'Enable geo-redundant backup where the recovery objective needs a regional restore.'],
  ],
  'microsoft.dbformysql/flexibleservers': [
    ['AZ-MY-001', 'reliability', 'properties.highAvailability.mode', zoneHa, 'medium', 'MySQL high availability', 'Enable zone-redundant high availability for production servers.'],
    ['AZ-MY-002', 'reliability', 'properties.backup.geoRedundantBackup', 'Enabled', 'low', 'MySQL geo-redundant backup', 'Enable geo-redundant backup where the recovery objective needs a regional restore.'],
    ['AZ-MY-003', 'network', 'properties.network.publicNetworkAccess', 'Disabled', 'high', 'MySQL public network access', 'Use virtual network integration or private endpoints, then disable public network access.'],
  ],
  'microsoft.documentdb/databaseaccounts': [
    ['AZ-COS-001', 'network', 'properties.publicNetworkAccess', privateOnly, 'high', 'Cosmos DB public network access', 'Connect through private endpoints, then disable public network access.'],
    ['AZ-COS-002', 'identity', 'properties.disableLocalAuth', true, 'high', 'Cosmos DB disables key authentication', 'Move clients to Microsoft Entra ID with data-plane RBAC, then disable key authentication.'],
    ['AZ-COS-003', 'security', 'properties.minimalTlsVersion', 'Tls12', 'medium', 'Cosmos DB minimum TLS version', 'Set the minimum TLS version to 1.2 after confirming client SDK support.'],
  ],
  'microsoft.containerservice/managedclusters': [
    ['AZ-AKS-001', 'identity', 'properties.enableRBAC', true, 'high', 'AKS uses Kubernetes RBAC', 'Create clusters with Kubernetes RBAC; it cannot be enabled on an existing cluster.'],
    ['AZ-AKS-002', 'identity', 'properties.disableLocalAccounts', true, 'high', 'AKS disables local accounts', 'Use Microsoft Entra integration, then disable local accounts so access is audited.'],
    ['AZ-AKS-003', 'network', 'properties.apiServerAccessProfile.enablePrivateCluster', true, 'medium', 'AKS API server is private', 'Use a private cluster, or restrict the API server to authorized IP ranges.'],
    ['AZ-AKS-004', 'network', 'properties.networkProfile.networkPolicy', ['azure', 'calico', 'cilium'], 'medium', 'AKS enforces network policy', 'Enable a network policy engine and restrict pod-to-pod traffic.'],
  ],
  'microsoft.containerregistry/registries': [
    ['AZ-ACR-001', 'identity', 'properties.adminUserEnabled', false, 'high', 'Container Registry admin user disabled', 'Pull with managed identities, then disable the shared admin account.'],
    ['AZ-ACR-002', 'security', 'properties.anonymousPullEnabled', false, 'high', 'Container Registry disallows anonymous pull', 'Disable anonymous pull unless the registry hosts only public images.'],
    ['AZ-ACR-003', 'network', 'properties.publicNetworkAccess', 'Disabled', 'medium', 'Container Registry public network access', 'Use private endpoints for Premium registries, then disable public network access.'],
  ],
  'microsoft.app/containerapps': [
    ['AZ-CA-001', 'security', 'properties.configuration.ingress.allowInsecure', false, 'high', 'Container App redirects HTTP to HTTPS', 'Set allowInsecure to false so HTTP requests redirect to HTTPS.', { when: 'properties.configuration.ingress' }],
  ],
  'microsoft.app/managedenvironments': [
    ['AZ-CAE-001', 'reliability', 'properties.zoneRedundant', true, 'medium', 'Container Apps environment is zone-redundant', 'Create production environments as zone-redundant; the setting is fixed at creation.'],
  ],
  'microsoft.compute/virtualmachines': [
    ['AZ-VM-001', 'security', 'properties.securityProfile.encryptionAtHost', true, 'medium', 'VM encryption at host', 'Enable encryption at host so temporary disks and caches are encrypted.'],
  ],
  'microsoft.compute/disks': [
    ['AZ-DISK-001', 'network', 'properties.networkAccessPolicy', ['DenyAll', 'AllowPrivate'], 'medium', 'Managed disk export is restricted', 'Deny disk export, or allow it only through a disk access private endpoint.'],
    ['AZ-DISK-002', 'cost', 'properties.diskState', 'Unattached', 'low', 'Managed disk is attached', 'Snapshot or delete unattached disks you no longer need; they are still billed.', { operator: 'notEquals', source: unattachedDisks }],
  ],
  'microsoft.network/publicipaddresses': [
    ['AZ-PIP-001', 'reliability', 'sku.name', ['Standard', 'StandardV2'], 'high', 'Public IP uses the Standard SKU', 'Upgrade Basic public IP addresses to the Standard SKU; Basic was retired on 30 September 2025.', { source: basicPublicIp }],
  ],
  'microsoft.network/loadbalancers': [
    ['AZ-LB-001', 'reliability', 'sku.name', ['Standard', 'Gateway'], 'high', 'Load balancer uses a supported SKU', 'Upgrade Basic load balancers to Standard; Basic was retired on 30 September 2025.', { source: basicLoadBalancer }],
  ],
  'microsoft.network/firewallpolicies': [
    ['AZ-FWP-001', 'security', 'properties.threatIntelMode', 'Deny', 'medium', 'Firewall policy denies known malicious traffic', 'Set threat intelligence to alert and deny after reviewing its allowlist.', { unless: ['properties.sku.tier', 'Basic'] }],
  ],
  'microsoft.network/applicationgateways': [
    ['AZ-AGW-001', 'security', 'properties.sku.tier', 'WAF_v2', 'medium', 'Application Gateway uses the WAF_v2 tier', 'Use the WAF_v2 tier with a WAF policy, or record which upstream firewall protects this gateway.'],
  ],
  'microsoft.eventhub/namespaces': [
    ['AZ-EH-001', 'identity', 'properties.disableLocalAuth', true, 'medium', 'Event Hubs disables SAS authentication', 'Move clients to Microsoft Entra ID, then disable SAS key authentication.'],
    ['AZ-EH-002', 'security', 'properties.minimumTlsVersion', tls12, 'medium', 'Event Hubs minimum TLS version', 'Set the minimum TLS version to 1.2 after confirming client support.'],
    ['AZ-EH-003', 'network', 'properties.publicNetworkAccess', privateOnly, 'medium', 'Event Hubs public network access', 'Connect through private endpoints, then disable public network access.'],
  ],
  'microsoft.servicebus/namespaces': [
    ['AZ-SB-001', 'identity', 'properties.disableLocalAuth', true, 'medium', 'Service Bus disables SAS authentication', 'Move clients to Microsoft Entra ID, then disable SAS key authentication.'],
    ['AZ-SB-002', 'security', 'properties.minimumTlsVersion', tls12, 'medium', 'Service Bus minimum TLS version', 'Set the minimum TLS version to 1.2 after confirming client support.'],
    ['AZ-SB-003', 'network', 'properties.publicNetworkAccess', privateOnly, 'medium', 'Service Bus public network access', 'Connect through private endpoints, then disable public network access.'],
  ],
  'microsoft.cache/redis': [
    ['AZ-RED-001', 'security', 'properties.enableNonSslPort', false, 'high', 'Redis non-TLS port disabled', 'Disable the non-TLS port 6379 and connect on the TLS port.'],
    ['AZ-RED-002', 'security', 'properties.minimumTlsVersion', '1.2', 'medium', 'Redis minimum TLS version', 'Set the minimum TLS version to 1.2 after confirming client support.'],
    ['AZ-RED-003', 'network', 'properties.publicNetworkAccess', 'Disabled', 'medium', 'Redis public network access', 'Connect through private endpoints, then disable public network access.'],
    ['AZ-RED-004', 'identity', 'properties.disableAccessKeyAuthentication', true, 'medium', 'Redis disables access key authentication', 'Move clients to Microsoft Entra ID, then disable access key authentication.'],
  ],
  'microsoft.cognitiveservices/accounts': [
    ['AZ-AI-001', 'identity', 'properties.disableLocalAuth', true, 'high', 'Azure AI services disable key authentication', 'Move clients to Microsoft Entra ID, then disable key authentication.'],
    ['AZ-AI-002', 'network', 'properties.publicNetworkAccess', 'Disabled', 'medium', 'Azure AI services public network access', 'Connect through private endpoints, then disable public network access.'],
  ],
  'microsoft.operationalinsights/workspaces': [
    ['AZ-LAW-001', 'identity', 'properties.features.disableLocalAuth', true, 'medium', 'Log Analytics workspace requires Microsoft Entra authentication', 'Move agents and API clients to Microsoft Entra authentication, then disable local authentication.'],
  ],
  'microsoft.insights/components': [
    ['AZ-APPI-001', 'identity', 'properties.DisableLocalAuth', true, 'medium', 'Application Insights requires Microsoft Entra authentication', 'Send server telemetry with Microsoft Entra authentication, then disable local authentication; browser telemetry needs its own resource.'],
  ],
  'microsoft.automation/automationaccounts': [
    ['AZ-AA-001', 'identity', 'properties.disableLocalAuth', true, 'medium', 'Automation account requires Microsoft Entra authentication', 'Replace webhooks, State Configuration and agent-based hybrid workers, then disable local authentication.'],
    ['AZ-AA-002', 'network', 'properties.publicNetworkAccess', false, 'medium', 'Automation account public network access', 'Connect hybrid workers and webhooks through private endpoints, then disable public network access.'],
  ],
  'microsoft.recoveryservices/vaults': [
    ['AZ-RSV-001', 'reliability', 'properties.securitySettings.softDeleteSettings.softDeleteState', ['Enabled', 'AlwaysON'], 'high', 'Recovery Services vault soft delete', 'Keep soft delete enabled, and make it always on once retention is agreed.'],
    ['AZ-RSV-002', 'reliability', 'properties.securitySettings.immutabilitySettings.state', ['Unlocked', 'Locked'], 'medium', 'Recovery Services vault immutability', 'Enable immutability so recovery points cannot be deleted early; lock it once tested.'],
  ],
};
export const rules = Object.entries(catalog).flatMap(([type, checks]) => checks.map(([id, category, path, expected, severity, title, recommendation, options = {}]) => ({
  id, category, type, path, expected, ...(Array.isArray(expected) && { operator: 'in' }), severity, title, recommendation, source: reference(type), ...options,
})));

const same = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b);
/** @returns {'pass' | 'fail' | 'unknown'} */
export function evaluate(rule, actual) {
  if (actual === undefined || actual === null) return 'unknown';
  if (rule.operator === 'notEquals') return same(actual, rule.expected) ? 'fail' : 'pass';
  return (Array.isArray(rule.expected) ? rule.expected : [rule.expected]).some(value => same(actual, value)) ? 'pass' : 'fail';
}
export function finding(rule, resource, actual, status) {
  const { problem, impact, unset } = wording[rule.id] ?? {}; const service = serviceName(resource.type);
  return { id: hash([rule.id, resource.id]).slice(0, 20), control: rule.id, resourceId: resource.id, resourceName: resource.name,
    ...(service && { service }), category: rule.category, severity: rule.severity, status, title: rule.title,
    ...(status === 'fail' && problem && { problem, impact }), ...(status === 'unknown' && unset && { note: unset }),
    evidence: { path: rule.path, expected: rule.expected, actual: actual ?? null, ...(rule.operator && { operator: rule.operator }) },
    recommendation: rule.recommendation, source: rule.source ?? reference(resource.type) };
}
export function summarize(findings) {
  const counts = { pass: 0, fail: 0, unknown: 0 };
  for (const f of findings) counts[f.status]++;
  return { ...counts, evaluated: counts.pass + counts.fail, total: findings.length,
    observedPassPercentage: counts.pass + counts.fail ? Math.round(100 * counts.pass / (counts.pass + counts.fail)) : null };
}
function worldSource(rule) {
  const p = rule.properties || rule;
  return [p.sourceAddressPrefix, ...(p.sourceAddressPrefixes || [])].some(v => ['*', 'Internet', '0.0.0.0/0', '::/0'].includes(v));
}
function managementPort(rule) {
  const p = rule.properties || rule;
  return [p.destinationPortRange, ...(p.destinationPortRanges || [])].some(v => {
    if (v === '*') return true;
    if (['22', '3389'].includes(v)) return true;
    const match = /^(\d+)-(\d+)$/.exec(v || '');
    return match && [22, 3389].some(port => port >= Number(match[1]) && port <= Number(match[2]));
  });
}
/** @returns {import('../../core/interfaces/index.ts').ICloudReport} */
export function audit(input, category = 'architecture') {
  const snapshot = normalize(input); const findings = [];
  const include = cat => ['architecture', 'waf'].includes(category) || cat === category;
  for (const r of snapshot.resources) {
    for (const rule of rules.filter(rule => rule.type === r.type && include(rule.category))) {
      if (rule.when && (get(r, rule.when) ?? null) === null) continue;
      if (rule.unless && same(get(r, rule.unless[0]), rule.unless[1])) continue;
      const actual = get(r, rule.path);
      findings.push(finding(rule, r, actual, evaluate(rule, actual)));
    }
    if (include('governance')) {
      for (const tag of ['owner', 'environment', 'costCenter']) {
        const rule = { id: `AZ-TAG-${tag}`, category: 'governance', path: `tags.${tag}`, expected: 'a value', severity: 'low', title: `Resource has ${tag} tag`, recommendation: 'Apply the organization’s agreed ownership and cost allocation tags; validate exemptions.', source: tagging };
        findings.push(finding(rule, r, r.tags[tag], r.tags[tag]?.trim() ? 'pass' : 'fail'));
      }
    }
    if (include('network') && r.type === 'microsoft.network/networksecuritygroups') {
      const rule = { id: 'AZ-NSG-001', category: 'network', path: 'properties.securityRules', expected: 'no inbound SSH or RDP allow rule from any source', severity: 'high', title: 'Broad management access in NSG rule', recommendation: 'Review effective rule priorities and routing; restrict management sources or use Bastion/JIT.', source: reference(r.type) };
      const securityRules = r.properties.securityRules;
      if (!Array.isArray(securityRules)) findings.push(finding(rule, r, null, 'unknown'));
      else {
        const exposed = securityRules.filter(s => { const p = s.properties || s; return p.direction === 'Inbound' && p.access === 'Allow' && ['Tcp', '*'].includes(p.protocol) && worldSource(s) && managementPort(s); });
        findings.push(finding(rule, r, exposed.map(s => s.name), exposed.length ? 'fail' : 'pass'));
      }
    }
    if (include('network') && r.type === 'microsoft.network/virtualnetworks') {
      const rule = { id: 'AZ-VNET-001', category: 'network', path: 'properties.subnets', expected: 'no subnet without a network security group', severity: 'medium', title: 'Subnets have a network security group', recommendation: 'Associate a network security group with each workload subnet, then allow only the traffic it needs.', source: reference(r.type) };
      const subnets = r.properties.subnets;
      if (!Array.isArray(subnets)) findings.push(finding(rule, r, null, 'unknown'));
      else {
        const open = subnets.filter(s => !subnetsWithoutNsgSupport.includes(String(s.name).toLowerCase()) && !(s.properties || s).networkSecurityGroup?.id);
        findings.push(finding(rule, r, open.map(s => s.name), open.length ? 'fail' : 'pass'));
      }
    }
  }
  const limitations = [...snapshot.limitations, 'Checks read selected settings of common Azure services. They are not certification or a complete CAF/WAF assessment. Missing properties are unknown; service defaults are not assumed.', 'NSG checks identify broad rules, not effective reachability. Tag names are a sample baseline.'];
  const otherAreas = snapshot.resources.reduce((sum, r) => sum + rules.filter(rule => rule.type === r.type && !include(rule.category)).length, 0);
  if (otherAreas) limitations.push(`This ${category} audit ran only the ${category} checks. ${otherAreas} checks from other areas also apply to these resources; run the architecture review to include them.`);
  if (category === 'identity') limitations.push('Identity review covers resource configuration only; Entra users, MFA, Conditional Access and directory roles require separate evidence.');
  const resourceTypes = resourceCoverage(snapshot.resources, findings);
  if (resourceTypes.some(t => !t.checked)) limitations.push('Resource types without service checks are listed as not checked. Review them with Azure Policy, Defender for Cloud or Advisor.');
  const unreviewedSettings = settingsWithoutChecks(snapshot.resources);
  if (unreviewedSettings.length) limitations.push('Some settings that affect security were found but no check reads them. They are listed as not reviewed.');
  return { schemaVersion: '1.0', provider: 'azure', category, source: snapshot.source, collectedAt: snapshot.collectedAt ?? null, snapshotHash: snapshot.contentHash, resourceCount: snapshot.resources.length, summary: summarize(findings), findings, limitations, resourceTypes, unreviewedSettings };
}
// Setting names that usually decide who can connect, how data is protected or whether it can be recovered.
const securityName = /tls|ssl|https|ftp|publicnetwork|publicaccess|publicblob|anonymous|sharedkey|accesskey|localauth|localaccount|adminuser|passwordauth|basicauth|softdelete|purgeprotection|encrypt|defaultaction|debugging|crosstenant|insecure/i;
const readPaths = new Map();
for (const rule of rules) readPaths.set(rule.type, [...(readPaths.get(rule.type) ?? []), rule.path, rule.when, rule.unless?.[0]].filter(Boolean).map(path => path.toLowerCase()));

/**
 * Settings in the snapshot that look security-relevant but that no check reads, for types that do have checks.
 * Without this list a service counts as checked while such a setting goes unmentioned. Returns names, never values.
 */
function settingsWithoutChecks(resources) {
  const found = new Map();
  const walk = (value, path, visit, depth = 0) => {
    for (const [key, item] of Object.entries(value)) {
      if (item === null || item === undefined || Array.isArray(item)) continue;
      if (typeof item !== 'object') visit(`${path}.${key}`, key);
      else if (depth < 4) walk(item, `${path}.${key}`, visit, depth + 1);
    }
  };
  for (const r of resources) {
    const read = readPaths.get(r.type);
    if (!read) continue;
    walk(r.properties, 'properties', (path, key) => {
      if (!securityName.test(key) || read.includes(path.toLowerCase())) return;
      const service = serviceName(r.type); const id = `${r.type} ${path}`;
      const entry = found.get(id) ?? { type: r.type, ...(service && { service }), path, resources: 0 };
      entry.resources++; found.set(id, entry);
    });
  }
  return [...found.values()].sort((a, b) => a.type.localeCompare(b.type) || a.path.localeCompare(b.path));
}
/**
 * Every resource type in the snapshot, with its resource count and whether a service check ran on it.
 * Tag checks apply to every type, so they do not count as service coverage.
 */
function resourceCoverage(resources, findings) {
  const serviceChecked = new Set(findings.filter(f => !f.control.startsWith('AZ-TAG-')).map(f => f.resourceId));
  const types = new Map();
  for (const r of resources) {
    const service = serviceName(r.type);
    const entry = types.get(r.type) ?? { type: r.type, ...(service && { service }), resources: 0, checked: false };
    entry.resources++;
    entry.checked ||= serviceChecked.has(r.id);
    types.set(r.type, entry);
  }
  return [...types.values()].sort((a, b) => b.resources - a.resources || a.type.localeCompare(b.type));
}
export function rbacAudit(assignments) {
  const privileged = ['8e3af657-a8ff-443c-a75c-2fe8c4bcb635', 'b24988ac-6180-42a0-ab88-20f7382dd24c', '18d7d88d-d35e-4fb5-a5c3-7773c20a72d9'];
  const findings = assignments.filter(a => privileged.some(id => a.properties?.roleDefinitionId?.toLowerCase().endsWith(id))).map(a => ({
    assignmentId: a.id, principalId: a.properties.principalId, scope: a.properties.scope,
    roleDefinitionId: a.properties.roleDefinitionId, status: 'review',
    recommendation: 'Validate necessity, group-based assignment and time-bounded privileged access. This assignment alone does not prove excessive permissions.',
  }));
  return { assignmentCount: assignments.length, findings, limitations: ['Built-in Owner, Contributor and User Access Administrator only. Custom roles, group expansion and inherited management-group assignments are not evaluated.'] };
}
export function pimReview(active, eligible) {
  return { activeCount: active.length, eligibleCount: eligible.length,
    reviewCandidates: active.filter(a => !a.properties?.endDateTime).map(a => ({ id: a.id, principalId: a.properties?.principalId, assignmentType: a.properties?.assignmentType, reason: 'No endDateTime is present; verify whether a permanent assignment is justified.' })),
    limitations: ['Azure resource PIM only. Activation policy, approvals, MFA enforcement and Entra directory PIM are not assessed.'] };
}
/** @returns {Omit<import('../../core/interfaces/index.ts').ICloudCostResult, 'provider'>} */
export function costAnalysis(data) {
  const limitations = ['Month-to-date actual costs may arrive late; no savings estimate or utilization conclusion is inferred. Different currencies are not added together.'];
  if (data.noData) return { timeframe: 'MonthToDate', dataStatus: 'no-data', totalsByCurrency: {}, topResources: [], limitations: [...limitations, 'Azure returned no billing data for the selected period. Spend is unknown.'] };
  const columns = data.columns.map(c => c.name); const currency = columns.findIndex(c => c.toLowerCase() === 'currency');
  const cost = columns.findIndex(c => ['pretaxcost', 'cost', 'costinbillingcurrency'].includes(c.toLowerCase()));
  const resource = columns.findIndex(c => c.toLowerCase() === 'resourceid');
  if (cost < 0 || currency < 0) throw new Error('Cost response requires cost and currency columns');
  /** @type {Map<string, number>} */
  const totals = new Map();
  const byCurrency = new Map();
  for (const row of data.rows) {
    const raw = row[cost];
    const amount = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
    if (!Number.isFinite(amount)) throw new Error('Invalid cost amount');
    const code = typeof row[currency] === 'string' ? row[currency].trim().toUpperCase() : '';
    if (!/^[A-Z]{3}$/.test(code)) throw new Error('Invalid cost currency');
    const resourceId = typeof row[resource] === 'string' && row[resource].trim() ? row[resource].trim().toLowerCase() : null;
    totals.set(code, (totals.get(code) ?? 0) + amount);
    if (!byCurrency.has(code)) byCurrency.set(code, new Map());
    const amounts = byCurrency.get(code);
    amounts.set(resourceId, (amounts.get(resourceId) ?? 0) + amount);
  }
  const groups = [...byCurrency.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amounts]) => {
    return [...amounts].map(([resourceId, amount]) => ({ resourceId, amount, currency }))
      .sort((a, b) => b.amount - a.amount || (a.resourceId ?? '').localeCompare(b.resourceId ?? '')).slice(0, 20);
  });
  const topResources = [];
  for (let rank = 0; rank < 20 && topResources.length < 20; rank++) {
    for (const group of groups) {
      if (group[rank]) topResources.push(group[rank]);
      if (topResources.length === 20) break;
    }
  }
  if (totals.size > 1) limitations.push('Top resources are ranked within each currency and interleaved in the 20-entry summary.');
  if (!data.rows.length) limitations.push('Azure returned no billing rows for the selected period. Spend is unknown.');
  return { timeframe: 'MonthToDate', dataStatus: data.rows.length ? 'available' : 'no-data', totalsByCurrency: Object.fromEntries(totals), topResources, limitations };
}

export function policyStateCounts(rows) {
  const counts = new Map();
  for (const row of rows) {
    const state = row.complianceState || 'Unknown';
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

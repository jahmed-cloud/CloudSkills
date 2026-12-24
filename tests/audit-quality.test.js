// Marks the audit against a hand-written estate (tests/estate.js) instead of against its own rules, and
// checks properties that must hold for any input: nothing is dropped, nothing turns fine by accident.
import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, rules } from '../src/providers/azure/analyzers.js';
import { reportChecklist, settingsWithoutChecks } from '../src/providers/azure/coverage.js';
import { compare } from '../src/core/policy/engine.js';
import { htmlReport } from '../src/core/reporting/index.js';
import { assessmentBundle, assessmentMarkdown } from '../src/providers/azure/assessment.js';
import { exported, strongEstate, weakEstate } from './estate.js';

const listControls = ['AZ-NSG-001', 'AZ-NSG-002', 'AZ-VNET-001'];
// A public cluster has no such name, so the weak estate cannot fail this one. It has a test of its own.
const privateClusterOnly = 'AZ-AKS-007';
const tagControls = ['AZ-TAG-owner', 'AZ-TAG-environment', 'AZ-TAG-costCenter'];
const everyControl = [...rules.map(rule => rule.id), ...listControls].sort();
const withStatus = (report, status) => report.findings.filter(f => f.status === status && !tagControls.includes(f.control)).map(f => f.control);
/** control and resource to status, so two audits can be compared whatever their order. */
const verdicts = report => Object.fromEntries(report.findings.map(f => [`${f.control} ${f.resourceName}`, f.status]).sort(([a], [b]) => a.localeCompare(b)));
const status = (resource, control) => audit({ resources: [resource] }).findings.find(f => f.control === control)?.status;
/** Rewrites every property name and value below `properties`. */
const rewrite = (value, name, leaf) => (Array.isArray(value) ? value.map(v => rewrite(v, name, leaf))
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [name(k), rewrite(v, name, leaf)])) : leaf(value));
const rewriteEstate = (estate, name, leaf) => estate.map(r => ({ ...r, properties: rewrite(r.properties, name, leaf) }));
const same = value => value;

test('a badly configured estate fails every check', () => {
  const report = audit({ resources: weakEstate() });
  // A new rule must be added to the estate too, so every rule is proven to catch the real Azure value.
  assert.deepEqual([...new Set(withStatus(report, 'fail'))].sort(), everyControl.filter(id => id !== privateClusterOnly));
  assert.deepEqual(withStatus(report, 'pass'), []);
  assert.deepEqual(withStatus(report, 'unknown'), []);
});

test('every weak setting in the estate is reported, whatever rules exist', () => {
  // Compares the two estates with each other, not with the rules, so deleting a rule cannot go unnoticed.
  const leaves = (value, path) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).flatMap(([key, inner]) => leaves(inner, `${path}.${key}`)) : [[path, JSON.stringify(value)]]);
  const strong = new Map(strongEstate().map(r => [r.name, new Map(leaves(r.properties, 'properties'))]));
  const report = audit({ resources: weakEstate() });
  const reported = new Set(report.findings.filter(f => f.status === 'fail').map(f => `${f.resourceName} ${f.evidence.path.split('[]')[0]}`.toLowerCase()));
  const named = new Set(report.unreviewedSettings.map(s => `${s.type} ${s.path}`.toLowerCase()));
  const notReported = []; const silent = [];
  for (const { name, type, properties } of weakEstate()) {
    for (const [path, value] of leaves(properties, 'properties')) {
      if (strong.get(name).get(path) === value || reported.has(`${name} ${path}`.toLowerCase())) continue;
      notReported.push(`${name} ${path}`);
      if (!named.has(`${type} ${path}`.toLowerCase())) silent.push(`${name} ${path}`);
    }
  }
  // No check reads these yet. Take a line out when a check is added; add one only on purpose.
  assert.deepEqual(notReported.sort(), [
    'agw-shop properties.sku.name', // The check reads the tier beside it.
    'kv-shop properties.networkAcls.bypass',
    'log-shop properties.retentionInDays',
    'stshop properties.networkAcls.bypass',
  ]);
  // Without a check they are at least named as not reviewed, except the two that are not security settings.
  assert.deepEqual(silent.sort(), ['agw-shop properties.sku.name', 'log-shop properties.retentionInDays']);
});

test('a well configured estate raises no false alarm', () => {
  const report = audit({ resources: strongEstate() });
  assert.deepEqual(report.findings.filter(f => f.status !== 'pass').map(f => `${f.control} ${f.resourceName}: ${f.status}`), []);
  // The firewall checks apply only while public access is on; the next test covers them.
  const notApplicable = ['AZ-AI-003', 'AZ-KV-005', 'AZ-ST-007'];
  assert.deepEqual([...new Set(withStatus(report, 'pass'))].sort(), everyControl.filter(id => !notApplicable.includes(id)));
});

test('a public service passes the firewall check only when the firewall blocks unlisted networks', () => {
  for (const [type, control] of [['Microsoft.KeyVault/vaults', 'AZ-KV-005'], ['Microsoft.Storage/storageAccounts', 'AZ-ST-007'], ['Microsoft.CognitiveServices/accounts', 'AZ-AI-003']]) {
    const open = defaultAction => exported(type, 'public', { properties: { publicNetworkAccess: 'Enabled', networkAcls: { defaultAction } } });
    assert.equal(status(open('Deny'), control), 'pass', control);
    assert.equal(status(open('Allow'), control), 'fail', control);
  }
});

test('the public name of a private cluster is judged only when the cluster is private', () => {
  const cluster = apiServerAccessProfile => exported('Microsoft.ContainerService/managedClusters', 'aks', { properties: { apiServerAccessProfile } });
  assert.equal(status(cluster({ enablePrivateCluster: true, enablePrivateClusterPublicFQDN: true }), 'AZ-AKS-007'), 'fail');
  assert.equal(status(cluster({ enablePrivateCluster: true, enablePrivateClusterPublicFQDN: false }), 'AZ-AKS-007'), 'pass');
  assert.equal(status(cluster({ enablePrivateCluster: true }), 'AZ-AKS-007'), 'unknown');
  assert.equal(status(cluster({ enablePrivateCluster: false }), 'AZ-AKS-007'), undefined);
  for (const odd of ['', 'unexpected', 0, [], {}]) assert.equal(status(cluster({ enablePrivateCluster: true, enablePrivateClusterPublicFQDN: odd }), 'AZ-AKS-007'), 'fail', JSON.stringify(odd));
  const unread = settingsWithoutChecks([cluster({ enablePrivateClusterPublicFQDN: true })], () => []);
  assert.deepEqual(unread.map(s => s.path), ['properties.apiServerAccessProfile.enablePrivateClusterPublicFQDN']);
});

test('deployment passwords are judged on the app, however the export lists them', () => {
  const app = (properties = {}) => exported('Microsoft.Web/sites', 'web1', { kind: 'app', properties: { siteConfig: { ftpsState: 'FtpsOnly' }, ...properties } });
  const child = (name, allow, fields = {}) => ({ id: `${app().id}/basicPublishingCredentialsPolicies/${name}`, name, type: 'Microsoft.Web/sites/basicPublishingCredentialsPolicies', kind: null, tags: null, properties: { allow }, ...fields });
  const results = resources => { const report = audit({ resources }); return ['AZ-WEB-006', 'AZ-WEB-007'].map(id => report.findings.filter(f => f.control === id).map(f => `${f.resourceName}: ${f.status}`).join()); };
  assert.deepEqual(results([app(), child('ftp', true), child('scm', false)]), ['web1: fail', 'web1: pass']);
  // An ARM template names the setting after its app and has no resource ID of its own.
  assert.deepEqual(results([app(), child('web1/scm', true, { id: 'template-scm' })]), ['web1: unknown', 'web1: fail']);
  // A normal export leaves the setting out. That is said, with the place to look it up.
  const alone = audit({ resources: [app()] }).findings.find(f => f.control === 'AZ-WEB-007');
  assert.equal(alone.status, 'unknown'); assert.match(alone.note, /SCM Basic Auth Publishing Credentials/);
  // With FTP switched off, its password does not matter.
  assert.deepEqual(results([app({ siteConfig: { ftpsState: 'Disabled' } }), child('ftp', true), child('scm', false)]), ['', 'web1: pass']);
  // The settings count as resources that were received and checked, and Azure allows no tags on them.
  const report = audit({ resources: [app(), child('ftp', true), child('scm', true)] });
  assert.equal(report.resourceCount, 3); assert.ok(report.resourceTypes.every(t => t.checked));
  assert.deepEqual([...new Set(report.findings.filter(f => tagControls.includes(f.control)).map(f => f.resourceName))], ['web1']);
  // Without the app beside it, the setting is not dropped: it is listed as not checked.
  assert.equal(audit({ resources: [child('scm', true)] }).resourceTypes[0].checked, false);
});

test('the way an export spells names and values does not change any result', () => {
  const pascal = key => key[0].toUpperCase() + key.slice(1);
  for (const [label, estate] of [['weak', weakEstate], ['strong', strongEstate]]) {
    const expected = verdicts(audit({ resources: estate() }));
    const check = (variant, resources) => assert.deepEqual(verdicts(audit({ resources })), expected, `${label} estate, ${variant}`);
    check('PascalCase names', rewriteEstate(estate(), pascal, same));
    check('lowercase names', rewriteEstate(estate(), key => key.toLowerCase(), same));
    check('upper-case text values', rewriteEstate(estate(), same, v => (typeof v === 'string' ? v.toUpperCase() : v)));
    check('true and false as text', rewriteEstate(estate(), same, v => (typeof v === 'boolean' ? String(v) : v)));
    check('reverse order', estate().reverse());
    check('lowercase resource types', estate().map(r => ({ ...r, type: r.type.toLowerCase() })));
  }
});

test('one resource never changes the result of another', () => {
  const together = verdicts(audit({ resources: [...weakEstate(), exported('Microsoft.Contoso/widgets', 'widget', { properties: { odd: [null, { deep: [] }] } })] }));
  for (const resource of weakEstate()) {
    for (const [key, value] of Object.entries(verdicts(audit({ resources: [resource] })))) assert.equal(together[key], value, key);
  }
});

test('auditing does not change the input', () => {
  const resources = weakEstate(); const before = structuredClone(resources);
  audit({ resources });
  assert.deepEqual(resources, before);
});

test('a setting is named as not reviewed as soon as no check reads it', () => {
  // This is how four settings once went missing: there was no rule, and nothing said so.
  // Take away each rule in turn; the setting it read must then be reported as not reviewed.
  const tooGeneric = ['mode', 'state', 'enabledstate', 'tier', 'allow']; // Names that say nothing about security on their own.
  const silent = [];
  for (const rule of rules.filter(r => ['security', 'network', 'identity'].includes(r.category) && r.id !== privateClusterOnly)) {
    const resource = weakEstate().map(r => ({ ...r, type: r.type.toLowerCase() })).find(r => r.type === rule.type);
    const paths = settingsWithoutChecks([resource], () => []).map(s => s.path.toLowerCase());
    if (!paths.includes(rule.path.toLowerCase()) && !tooGeneric.includes(rule.path.split('.').at(-1).toLowerCase())) silent.push(`${rule.id} ${rule.path}`);
  }
  assert.deepEqual(silent, []);
});

test('malformed settings never stop the audit, hide other problems or count as fine', () => {
  const odd = [null, '', 'unexpected', 0, -1, [], [null], {}, { a: null }];
  const put = (resource, path, value) => {
    const keys = path.split('.'); const copy = structuredClone(resource); let target = copy;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    target[keys.at(-1)] = value;
    return copy;
  };
  for (const rule of rules.filter(r => r.operator !== 'notEquals' && !r.path.includes('[]') && r.id !== privateClusterOnly)) {
    const resource = weakEstate().find(r => r.type.toLowerCase() === rule.type);
    for (const value of odd) {
      const result = status(put(resource, rule.path, value), rule.id);
      assert.equal(result, value === null ? 'unknown' : 'fail', `${rule.id} with ${JSON.stringify(value)}`);
    }
  }
  const lists = [['Microsoft.Network/networkSecurityGroups', 'securityRules', ['AZ-NSG-001', 'AZ-NSG-002']], ['Microsoft.Network/virtualNetworks', 'subnets', ['AZ-VNET-001']], ['Microsoft.ContainerService/managedClusters', 'agentPoolProfiles', ['AZ-AKS-006']]];
  for (const [type, property, controls] of lists) {
    for (const value of [null, '', 'unexpected', 0, {}, [null], ['text'], [{}], [{ name: 'x', properties: null }]]) {
      for (const control of controls) assert.equal(status(exported(type, 'odd', { properties: { [property]: value } }), control), 'unknown', `${control} with ${JSON.stringify(value)}`);
    }
  }
  // An entry that cannot be read must not hide the open rule next to it.
  const [open] = weakEstate().filter(r => r.type.endsWith('networkSecurityGroups'));
  open.properties.securityRules.unshift(null, 'text', { name: 'empty', properties: {} });
  assert.equal(status(open, 'AZ-NSG-001'), 'fail');
});

test('open ports are found in every form Azure accepts', () => {
  const nsg = rule => exported('Microsoft.Network/networkSecurityGroups', 'nsg', { properties: { securityRules: [{ name: 'r', properties: { direction: 'Inbound', access: 'Allow', protocol: 'Tcp', ...rule } }] } });
  const any = { sourceAddressPrefix: '*' };
  const cases = [
    // [rule, SSH or RDP, database or remote control port]
    [{ ...any, destinationPortRange: '22' }, 'fail', 'pass'],
    [{ ...any, destinationPortRange: '20-25' }, 'fail', 'fail'],
    [{ ...any, destinationPortRange: '3390-3400' }, 'pass', 'pass'],
    [{ ...any, destinationPortRanges: ['80', '443', '5432'] }, 'pass', 'fail'],
    [{ ...any, destinationPortRange: '', destinationPortRanges: ['3389'] }, 'fail', 'pass'],
    [{ ...any, destinationPortRanges: '22' }, 'fail', 'pass'],
    [{ sourceAddressPrefix: '', sourceAddressPrefixes: ['10.0.0.0/8', '0.0.0.0/0'], destinationPortRange: '22' }, 'fail', 'pass'],
    [{ sourceAddressPrefixes: 'Internet', destinationPortRange: '22' }, 'fail', 'pass'],
    [{ ...any, protocol: '*', destinationPortRange: '*' }, 'fail', 'fail'],
    [{ ...any, protocol: 'Udp', destinationPortRange: '*' }, 'pass', 'pass'],
    [{ ...any, access: 'Deny', destinationPortRange: '*' }, 'pass', 'pass'],
    [{ ...any, direction: 'Outbound', destinationPortRange: '*' }, 'pass', 'pass'],
    [{ sourceAddressPrefix: 'VirtualNetwork', destinationPortRange: '*' }, 'pass', 'pass'],
    [{ sourceApplicationSecurityGroups: [{ id: '/x' }], destinationPortRange: '22' }, 'pass', 'pass'],
  ];
  for (const [rule, management, service] of cases) {
    assert.deepEqual([status(nsg(rule), 'AZ-NSG-001'), status(nsg(rule), 'AZ-NSG-002')], [management, service], JSON.stringify(rule));
  }
});

test('raw Azure exports are accepted as they are', () => {
  // `az resource show` and the portal's JSON view return nulls and native kinds such as StorageV2.
  const raw = fields => exported('Microsoft.Storage/storageAccounts', 'st', { properties: { allowSharedKeyAccess: true }, ...fields });
  for (const fields of [{ tags: null }, { kind: 'StorageV2' }, { kind: null }, { kind: 'app,linux,container' }, { identity: null, sku: null, location: null, resourceGroup: null }]) {
    assert.equal(status(raw(fields), 'AZ-ST-005'), 'fail', JSON.stringify(fields));
  }
  assert.equal(status(raw({ properties: null }), 'AZ-ST-005'), 'unknown');
});

test('tag names match in any case, and an empty tag still counts as missing', () => {
  const tagged = tags => exported('Microsoft.Storage/storageAccounts', 'st', { tags });
  for (const tags of [{ Owner: 'team' }, { OWNER: 'team' }, { owner: 'team' }]) assert.equal(status(tagged(tags), 'AZ-TAG-owner'), 'pass', JSON.stringify(tags));
  for (const tags of [{ CostCenter: '1' }, { costcenter: '1' }]) assert.equal(status(tagged(tags), 'AZ-TAG-costCenter'), 'pass', JSON.stringify(tags));
  for (const tags of [null, {}, { Owner: '' }, { Owner: '  ' }, { CoOwner: 'team' }]) assert.equal(status(tagged(tags), 'AZ-TAG-owner'), 'fail', JSON.stringify(tags));
});

test('organization controls read Azure evidence like the built-in checks do', () => {
  const control = fields => ({ id: 'ORG-1', title: 'Organization control', resourceType: 'Microsoft.Storage/storageAccounts', source: 'test', ...fields });
  const verdict = (fields, organization, provider = 'azure') => compare({ provider, resources: [exported('Microsoft.Storage/storageAccounts', 'st', { kind: undefined, tags: {}, ...fields })] }, [control(organization)]).results[0].status;
  // Text and booleans compare equal, so "must not be true" cannot pass on the text "true".
  for (const value of [true, 'true', 'True']) {
    assert.equal(verdict({ properties: { allowBlobPublicAccess: value } }, { path: 'properties.allowBlobPublicAccess', operator: 'notEquals', expected: true }), 'fail', String(value));
    assert.equal(verdict({ properties: { allowBlobPublicAccess: value } }, { path: 'properties.allowBlobPublicAccess', operator: 'notIn', expected: [true] }), 'fail', String(value));
  }
  assert.equal(verdict({ properties: { retention: 7 } }, { path: 'properties.retention', operator: 'equals', expected: '7' }), 'pass');
  assert.equal(verdict({ tags: { Owner: 'team' } }, { path: 'tags.owner', operator: 'exists', expected: true }), 'pass');
  assert.equal(verdict({ properties: { AllowBlobPublicAccess: true } }, { path: 'properties.allowBlobPublicAccess', operator: 'equals', expected: false }), 'fail');
  // AWS and Google Cloud treat Owner and owner as two different names.
  assert.equal(verdict({ tags: { Owner: 'team' } }, { path: 'tags.owner', operator: 'exists', expected: true }, 'aws'), 'fail');
});

test('every problem reaches the checklist, the HTML report and the assessment', () => {
  const report = audit({ resources: weakEstate() });
  const { problems } = reportChecklist(report.findings);
  const html = htmlReport(report);
  const markdown = assessmentMarkdown(assessmentBundle(report, undefined, []), report.findings);
  const escaped = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  for (const { control, problem, count, resources } of problems) {
    assert.equal(resources.length, Math.min(count, 10), control);
    assert.ok(html.includes(control), `${control} in the HTML report`);
    if (tagControls.includes(control)) continue;
    assert.ok(html.includes(escaped(problem)), `"${problem}" in the HTML report`);
    for (const name of resources) assert.ok(html.includes(name), `${name} in the HTML report`);
  }
  // The Markdown lists the first 50 and says how many more there are; nothing disappears without a word.
  const settings = report.findings.filter(f => f.status === 'fail' && !tagControls.includes(f.control)).length;
  assert.ok(settings > 50, 'the estate is large enough to reach the limit');
  assert.ok(markdown.includes(`${settings - 50} more settings to fix are listed in [report.html](report.html).`));
});

test('a large estate stays quick and its checklist stays short', { timeout: 60000 }, () => {
  const resources = Array.from({ length: 200 }, (_, i) => weakEstate().map(r => ({ ...r, id: `${r.id}-${i}`, name: `${r.name}-${i}` }))).flat();
  const started = performance.now();
  const report = audit({ resources });
  const { problems } = reportChecklist(report.findings);
  // Normally well under two seconds. The limit only catches work that grows with the square of the estate.
  assert.ok(performance.now() - started < 20000, `${Math.round(performance.now() - started)} ms`);
  assert.equal(report.resourceCount, resources.length);
  assert.equal(problems.length, everyControl.length - 1 + tagControls.length); // All but privateClusterOnly.
  assert.ok(problems.every(p => p.count >= 200 && p.resources.length === 10));
});

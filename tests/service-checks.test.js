import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { audit, evaluate, rules } from '../src/providers/azure/analyzers.js';
import { serviceName } from '../src/providers/azure/names.js';
import { wording } from '../src/providers/azure/wording.js';
import { htmlReport } from '../src/core/reporting/index.js';
import { assessmentBundle, assessmentMarkdown } from '../src/providers/azure/assessment.js';
import { terraformKindsFor } from '../src/providers/azure/terraform.js';
import { checksDocument } from '../scripts/checks-doc.js';

const fixture = JSON.parse(await readFile(new URL('../examples/subscription.json', import.meta.url), 'utf8'));
const resource = (type, name, fields) => ({ id: `/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg/providers/${type}/${name}`, name, type, tags: {}, properties: {}, ...fields });
const nsg = { id: '/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg/providers/Microsoft.Network/networkSecurityGroups/apps-nsg' };
const services = [
  resource('Microsoft.Network/publicIPAddresses', 'pip-basic', { sku: { name: 'Basic' } }),
  resource('Microsoft.Compute/disks', 'disk-spare', { properties: { diskState: 'Unattached', networkAccessPolicy: 'DenyAll' } }),
  resource('Microsoft.Compute/disks', 'disk-os', { properties: { diskState: 'Attached', networkAccessPolicy: 'AllowAll' } }),
  resource('Microsoft.Sql/servers', 'sql-main', { properties: { publicNetworkAccess: 'SecuredByPerimeter', minimalTlsVersion: '1.3' } }),
  resource('Microsoft.App/containerApps', 'nightly-job', { properties: { configuration: {} } }),
  resource('Microsoft.Contoso/widgets', 'widget', {}),
];
const network = [
  resource('Microsoft.Network/virtualNetworks', 'hub', { properties: { subnets: [
    { name: 'GatewaySubnet', properties: {} }, { name: 'AzureFirewallSubnet', properties: {} }, { name: 'RouteServerSubnet', properties: {} },
    { name: 'apps', properties: { networkSecurityGroup: nsg } }, { name: 'data', properties: {} }, { name: 'jobs', properties: {} },
  ] } }),
  resource('Microsoft.Network/virtualNetworks', 'spoke', { properties: { subnets: [{ name: 'apps', properties: { networkSecurityGroup: nsg } }] } }),
  resource('Microsoft.Network/loadBalancers', 'lb-basic', { sku: { name: 'Basic' } }),
  resource('Microsoft.Network/firewallPolicies', 'fw-basic', { properties: { sku: { tier: 'Basic' }, threatIntelMode: 'Alert' } }),
  resource('Microsoft.Network/firewallPolicies', 'fw-standard', { properties: { sku: { tier: 'Standard' }, threatIntelMode: 'Alert' } }),
  resource('Microsoft.Insights/components', 'appi', { properties: { DisableLocalAuth: true } }),
  resource('Microsoft.Automation/automationAccounts', 'runbooks', { properties: { disableLocalAuth: false, publicNetworkAccess: true } }),
];
const service = report => Object.fromEntries(report.findings.filter(f => !f.control.startsWith('AZ-TAG-')).map(f => [`${f.control} ${f.resourceName}`, f.status]));

test('service checks have unique IDs, lowercase types, a name and a Microsoft Learn source', async () => {
  assert.equal(new Set(rules.map(rule => rule.id)).size, rules.length);
  assert.ok(new Set(rules.map(rule => rule.type)).size >= 25, 'checks cover the common Azure services');
  for (const rule of rules) {
    assert.equal(rule.type, rule.type.toLowerCase(), rule.id);
    assert.ok(serviceName(rule.type), `${rule.type} has a display name`);
    assert.ok(wording[rule.id]?.problem && wording[rule.id].impact, `${rule.id} says what is wrong and why it matters`);
    assert.match(rule.source, /^https:\/\/learn\.microsoft\.com\/azure\//, rule.id);
    assert.ok(['security', 'network', 'identity', 'reliability', 'cost'].includes(rule.category), rule.id);
    assert.equal(rule.operator === 'in', Array.isArray(rule.expected), `${rule.id} uses 'in' exactly when it lists several values`);
  }
  // docs/CHECKS.md is generated from the checks. Rerun `npm run docs:checks` when this fails.
  const doc = await readFile(new URL('../docs/CHECKS.md', import.meta.url), 'utf8');
  assert.equal(doc.replace(/\r\n/g, '\n'), checksDocument(), 'docs/CHECKS.md matches the checks');
});

test('service checks pass on any listed value, fail on a forbidden value and skip apps without ingress', () => {
  assert.equal(evaluate({ expected: 'Disabled' }, 'disabled'), 'pass', 'Azure enum values compare without case');
  assert.equal(evaluate({ expected: ['1.2', '1.3'], operator: 'in' }, '1.0'), 'fail');
  assert.equal(evaluate({ expected: 'Unattached', operator: 'notEquals' }, 'Reserved'), 'pass');
  assert.equal(evaluate({ expected: true }, undefined), 'unknown', 'a missing property is unknown, not a default');
  const report = audit({ resources: services });
  assert.deepEqual(service(report), {
    'AZ-PIP-001 pip-basic': 'fail',
    'AZ-DISK-001 disk-spare': 'pass', 'AZ-DISK-002 disk-spare': 'fail',
    'AZ-DISK-001 disk-os': 'fail', 'AZ-DISK-002 disk-os': 'pass',
    'AZ-SQL-001 sql-main': 'pass', 'AZ-SQL-002 sql-main': 'pass', 'AZ-SQL-003 sql-main': 'unknown',
  });
  assert.equal(report.findings.find(f => f.control === 'AZ-DISK-002').source, 'https://learn.microsoft.com/azure/virtual-machines/disks-find-unattached-portal');
  assert.equal(report.findings.find(f => f.control === 'AZ-SQL-001').source, 'https://learn.microsoft.com/azure/templates/microsoft.sql/servers');
  assert.deepEqual(report.resourceTypes, [
    { type: 'microsoft.compute/disks', service: 'Managed disk', resources: 2, checked: true },
    { type: 'microsoft.app/containerapps', service: 'Container App', resources: 1, checked: false },
    { type: 'microsoft.contoso/widgets', resources: 1, checked: false },
    { type: 'microsoft.network/publicipaddresses', service: 'Public IP address', resources: 1, checked: true },
    { type: 'microsoft.sql/servers', service: 'Azure SQL server', resources: 1, checked: true },
  ]);
  // Evidence reads as one line whatever the operator.
  const html = htmlReport(report);
  assert.match(html, /<code>sku\.name<\/code> is <code>Basic<\/code>, should be <code>Standard<\/code> or <code>StandardV2<\/code>/);
  assert.match(html, /<code>properties\.diskState<\/code> is <code>Unattached<\/code>, should not be <code>Unattached<\/code>/);
  assert.match(html, /<tr><td><\/td><td><code>microsoft\.contoso\/widgets<\/code><\/td><td class="num">1<\/td><\/tr>/, 'a type without a name shows the type alone');
  const brief = assessmentMarkdown(assessmentBundle(report, undefined, []), report.findings);
  assert.match(brief, /`properties.networkAccessPolicy` is `AllowAll`, should be `DenyAll` or `AllowPrivate`/);
  assert.match(brief, /`properties.diskState` is `Unattached`, should not be `Unattached`/);
});

test('network checks skip subnets Azure manages, retired SKUs fail and Basic firewall policies are skipped', () => {
  const report = audit({ resources: network });
  assert.deepEqual(service(report), {
    'AZ-VNET-001 hub': 'fail', 'AZ-VNET-001 spoke': 'pass',
    'AZ-LB-001 lb-basic': 'fail',
    'AZ-FWP-001 fw-standard': 'fail',
    'AZ-APPI-001 appi': 'pass',
    'AZ-AA-001 runbooks': 'fail', 'AZ-AA-002 runbooks': 'fail',
  });
  assert.deepEqual(report.findings.find(f => f.control === 'AZ-VNET-001' && f.status === 'fail').evidence.actual, ['data', 'jobs'], 'only workload subnets without an NSG are listed');
  assert.equal(report.findings.find(f => f.control === 'AZ-LB-001').source, 'https://learn.microsoft.com/azure/load-balancer/load-balancer-basic-upgrade-guidance');
  assert.ok(report.resourceTypes.find(t => t.type === 'microsoft.network/firewallpolicies').checked, 'the Standard policy was checked');
  // A list of items at fault reads as names, not JSON.
  const html = htmlReport(report);
  assert.match(html, /<code>properties\.subnets<\/code> includes <code>data<\/code> and <code>jobs<\/code>, should have no subnet without a network security group/);
  const brief = assessmentMarkdown(assessmentBundle(report, undefined, []), report.findings);
  assert.match(brief, /`properties.subnets` includes `data` and `jobs`, should have no subnet without a network security group \|/);
  // An unreturned subnet list is unknown, not a pass.
  assert.equal(service(audit({ resources: [resource('Microsoft.Network/virtualNetworks', 'bare', {})] }))['AZ-VNET-001 bare'], 'unknown');
});

test('reports chart and list the resource types that no service check covers', () => {
  const report = audit(fixture);
  assert.deepEqual(report.resourceTypes.filter(t => !t.checked).map(t => t.type), ['microsoft.managedidentity/userassignedidentities']);
  assert.ok(report.limitations.some(l => /listed as not checked/.test(l)));
  const html = htmlReport(report);
  assert.match(html, /<span class="tile-note">5 with service checks<\/span>/);
  assert.match(html, /aria-label="Resources with service checks: Checked 5, Not checked 1"/);
  assert.match(html, /Not checked<span class="count">1 resource type, 1 resource<\/span>/);
  assert.match(html, /<tr><td>Managed identity<\/td><td><code>microsoft\.managedidentity\/userassignedidentities<\/code><\/td><td class="num">1<\/td><\/tr>/);
  assert.match(html, /<code>properties\.securityRules<\/code> includes <code>allow-ssh<\/code>, should have no inbound SSH or RDP allow rule from any source/);
  assert.ok(html.indexOf('id="fix"') < html.indexOf('id="not-checked"'), 'failed checks come before the not-checked list');
  const brief = assessmentMarkdown(assessmentBundle(report, undefined, []), report.findings);
  assert.match(brief, /## Not checked\n\nNo service check in this review covers these resource types, so their settings were not reviewed\.\n\n\| Service \| Resource type \| Resources \|\n\| --- \| --- \| ---: \|\n\| Managed identity \| `microsoft.managedidentity\/userassignedidentities` \| 1 \|/);
  assert.ok(brief.indexOf('## Not checked') < brief.indexOf('## Organization baseline'));
  // Without coverage data, such as a report from before this field, nothing is added.
  const { resourceTypes, ...older } = report;
  assert.doesNotMatch(htmlReport(older), /Not checked|with service checks/);
});

test('shared keys, soft delete, old TLS and plain FTP are reported in plain words', () => {
  const weak = [
    resource('Microsoft.Storage/storageAccounts', 'st1', { properties: { allowSharedKeyAccess: true, networkAcls: { defaultAction: 'Allow' } } }),
    resource('Microsoft.Storage/storageAccounts', 'st2', {}),
    resource('Microsoft.KeyVault/vaults', 'kv1', { properties: { enableSoftDelete: false } }),
    resource('Microsoft.Web/sites', 'web1', { properties: { siteConfig: { minTlsVersion: '1.0', ftpsState: 'AllAllowed' } } }),
  ];
  // The security audit alone must find all four, not only the full architecture review.
  const report = audit({ resources: weak }, 'security');
  const problems = report.findings.filter(f => f.status === 'fail').map(f => `${f.service} ${f.resourceName}: ${f.problem}`).sort();
  assert.deepEqual(problems, ['App Service or Functions app web1: Old TLS versions are allowed', 'App Service or Functions app web1: Plain FTP is allowed', 'Key Vault kv1: Soft delete is turned off', 'Storage account st1: Shared key access is allowed']);
  assert.match(report.findings.find(f => f.control === 'AZ-ST-005' && f.resourceName === 'st2').note, /stays allowed until then/);
  // A security-related setting without a check is named, never silently skipped, and its value is not repeated.
  assert.deepEqual(report.unreviewedSettings, [{ type: 'microsoft.storage/storageaccounts', service: 'Storage account', path: 'properties.networkAcls.defaultAction', resources: 1 }]);
  assert.match(htmlReport(report), /Settings not reviewed<span class="count">1 setting<\/span>/);
  assert.match(assessmentMarkdown(assessmentBundle(report, undefined, []), report.findings), /## Settings not reviewed[^#]+properties\.networkAcls\.defaultAction/);
  assert.ok(report.limitations.some(l => /ran only the security checks/.test(l)));
});

test('Terraform examples follow the service kinds found in the inventory', () => {
  assert.deepEqual(terraformKindsFor(fixture.resources), ['storage', 'keyvault', 'virtual-network', 'app-service']);
  assert.deepEqual(terraformKindsFor(services), ['sql-database', 'container-app']);
  assert.deepEqual(terraformKindsFor([]), []);
});

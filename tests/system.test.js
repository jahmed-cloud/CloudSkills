// Uses CloudSkills the way a client does: through the MCP server, the HTTP process and the command line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer as createTcpServer } from 'node:net';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createServer } from '../src/core/mcp/create.js';
import { createDependencies } from '../src/bootstrap.js';
import { openStore } from '../src/core/policy/store.js';
import { AzureReader } from '../src/providers/azure/collector.js';
import { audit } from '../src/providers/azure/analyzers.js';
import { terraformGenerate } from '../src/providers/azure/terraform.js';
import { exported, strongEstate, weakEstate } from './estate.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const auditTools = ['azure_architecture_review', 'azure_security_audit', 'azure_network_audit', 'azure_identity_audit', 'azure_waf_review'];

/** Runs `use` with a client connected to a real server whose Azure access is replaced by counters. */
async function withServer(use) {
  const calls = { token: 0, network: 0 };
  const azure = new AzureReader({
    subscriptions: '00000000-0000-0000-0000-000000000001',
    credential: { getToken: async () => { calls.token++; return { token: 'test' }; } },
    fetcher: async () => { calls.network++; throw new Error('No network in tests'); },
  });
  const store = await openStore(':memory:');
  const server = createServer(createDependencies({ azure, store }));
  const client = new Client({ name: 'system-test', version: '1.0.0' });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport); await client.connect(clientTransport);
    const call = async (name, args) => {
      const response = await client.callTool({ name, arguments: args });
      return { ...response, text: response.content.map(c => c.text).join('\n') };
    };
    await use({ client, call, calls, tools: (await client.listTools()).tools });
  } finally { await client.close(); await server.close(); await store.close(); }
}
const accepts = (tool, name) => Object.hasOwn(tool.inputSchema.properties ?? {}, name);

function cli(args, env = {}) {
  return spawnSync(process.execPath, ['src/cli/index.js', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, AZURE_SUBSCRIPTIONS: '', POLICY_DATABASE: ':memory:', ...env } });
}
async function inFolder(use) {
  const folder = await mkdtemp(join(tmpdir(), 'cloudskills-system-'));
  try { await use(folder); } finally { await rm(folder, { recursive: true, force: true }); }
}

test('every audit tool returns complete results however small the page is', async () => {
  await withServer(async ({ call }) => {
    // Two resources without settings, so there are unconfirmed settings to list as well.
    const snapshot = { resources: [...weakEstate(), exported('Microsoft.Cache/Redis', 'empty'), exported('Microsoft.Network/networkSecurityGroups', 'empty')] };
    const found = {};
    for (const name of auditTools) {
      const items = []; let first; let offset = 0;
      while (offset !== null) {
        const result = (await call(name, { snapshot, limit: 7, offset, includePassed: true })).structuredContent;
        first ??= result;
        assert.ok(result.evidence.items.length <= 7);
        // The checklist is whole on every page, so a reader of page one already knows every problem.
        assert.deepEqual(result.checklist, first.checklist);
        items.push(...result.evidence.items); offset = result.evidence.nextOffset;
      }
      assert.equal(first.resourceCount, snapshot.resources.length, name);
      assert.equal(items.length, first.summary.total, name);
      assert.equal(new Set(items.map(f => f.id)).size, items.length, `${name} repeats a finding`);
      const sum = lines => lines.reduce((total, line) => total + line.count, 0);
      assert.equal(sum(first.checklist.problems), first.summary.fail, name);
      assert.equal(sum(first.checklist.couldNotConfirm), first.summary.unknown, name);
      const order = items.map(f => ['fail', 'unknown', 'pass'].indexOf(f.status));
      assert.deepEqual(order, [...order].sort((a, b) => a - b), `${name} lists problems first`);
      found[name] = new Set(items.map(f => f.id));
    }
    // The security audit may never know less than the narrower audits.
    for (const name of ['azure_network_audit', 'azure_identity_audit']) assert.ok(found[name].isSubsetOf(found.azure_security_audit), name);
    assert.ok(found.azure_security_audit.isSubsetOf(found.azure_architecture_review));
  });
});

test('passwords and keys in the input never come back out of any tool', async () => {
  const secret = 'S3cret-canary-9f27';
  const resources = weakEstate().map(r => ({ ...r, listKeys: { key1: secret }, properties: {
    ...r.properties, administratorLoginPassword: secret, primaryKey: secret, sslCertificatePassword: secret, sharedAccessKeys: [secret, { value: secret }],
    appSettings: [{ name: 'DB_PASSWORD', value: secret }], nested: { ftpPassword: secret, connectionStrings: { main: `Password=${secret}` } } } }));
  const snapshot = { resources };
  const controls = [{ id: 'ORG-1', title: 'Public access', resourceType: 'Microsoft.KeyVault/vaults', path: 'properties.publicNetworkAccess', operator: 'equals', expected: 'Disabled', source: 'test' }];
  await withServer(async ({ call, tools }) => {
    await call('learn_organization_policy', { controls });
    // Found from the schemas, so a new tool that takes a snapshot is covered on the day it is added.
    const readers = tools.filter(tool => accepts(tool, 'snapshot')).map(tool => tool.name);
    assert.ok(readers.length >= 11, readers.join(', '));
    for (const name of readers) {
      const result = await call(name, { snapshot });
      assert.ok(!result.isError, `${name}: ${result.text}`);
      assert.ok(!result.text.includes(secret), `${name} repeats a secret`);
    }
    const changed = structuredClone(snapshot); changed.resources[0].properties.primaryKey = 'another';
    assert.ok(!(await call('compare_architecture_drift', { baseline: snapshot, current: changed })).text.includes(secret));
    assert.ok(!(await call('terraform_analyze', { document: { resource: { azurerm_storage_account: { main: { primary_access_key: secret, custom: [secret] } } } } })).text.includes(secret));
    // Neither may an error message quote the value it could not use.
    for (const bad of [{ resources: secret }, { resources: [secret] }, { resources: [{ id: secret }] }, { resources: [{ ...resources[0], tags: { a: { value: secret } } }] }]) {
      const result = await call('azure_security_audit', { snapshot: bad });
      assert.ok(result.isError); assert.ok(!result.text.includes(secret), result.text);
    }
  });
});

test('a subscription outside the allowlist is refused by every live tool before Azure is contacted', async () => {
  const other = '00000000-0000-0000-0000-0000000000ff';
  await withServer(async ({ call, calls, tools }) => {
    const live = tools.filter(tool => accepts(tool, 'subscription') || accepts(tool, 'subscriptions'));
    assert.ok(live.length >= 15, live.map(tool => tool.name).join(', '));
    await call('learn_organization_policy', { controls: [{ id: 'ORG-1', title: 'Owner', resourceType: '*', path: 'tags.owner', operator: 'exists', expected: true, source: 'test' }] });
    for (const tool of live) {
      const args = { ...(accepts(tool, 'subscription') ? { subscription: other } : { subscriptions: [other] }), ...(tool.inputSchema.required?.includes('query') && { query: 'Resources' }) };
      const result = await call(tool.name, args);
      assert.ok(result.isError, tool.name); assert.match(result.text, /allowlist/, tool.name);
      if (accepts(tool, 'subscriptions')) {
        // One allowed subscription does not let another one through.
        const mixed = await call(tool.name, { ...args, subscriptions: ['00000000-0000-0000-0000-000000000001', other] });
        assert.ok(mixed.isError, tool.name); assert.match(mixed.text, /allowlist/, tool.name);
      }
    }
    assert.deepEqual(calls, { token: 0, network: 0 });
  });
});

test('only the two learning tools may write, and no tool is destructive', async () => {
  await withServer(async ({ tools }) => {
    assert.deepEqual(tools.filter(tool => !tool.annotations.readOnlyHint).map(tool => tool.name).sort(), ['import_organization_knowledge', 'learn_organization_policy']);
    assert.deepEqual(tools.filter(tool => tool.annotations.destructiveHint !== false).map(tool => tool.name), []);
  });
});

test('the Terraform examples pass the audit, and every safe setting they make is one the audit knows', () => {
  const onOff = value => (value === undefined ? undefined : value ? 'Enabled' : 'Disabled');
  // How Azure shows each Terraform argument afterwards. Written by hand from the AzureRM and ARM references.
  const inAzure = {
    azurerm_storage_account: v => ['Microsoft.Storage/storageAccounts', { supportsHttpsTrafficOnly: v.https_traffic_only_enabled, minimumTlsVersion: v.min_tls_version, allowBlobPublicAccess: v.allow_nested_items_to_be_public, publicNetworkAccess: onOff(v.public_network_access_enabled), allowSharedKeyAccess: v.shared_access_key_enabled, allowCrossTenantReplication: v.cross_tenant_replication_enabled }],
    azurerm_key_vault: v => ['Microsoft.KeyVault/vaults', { enablePurgeProtection: v.purge_protection_enabled, enableSoftDelete: v.soft_delete_retention_days > 0, publicNetworkAccess: onOff(v.public_network_access_enabled), enableRbacAuthorization: v.rbac_authorization_enabled }],
    azurerm_linux_web_app: v => ['Microsoft.Web/sites', { httpsOnly: v.https_only, publicNetworkAccess: onOff(v.public_network_access_enabled), siteConfig: { minTlsVersion: v.site_config.minimum_tls_version, scmMinTlsVersion: v.site_config.scm_minimum_tls_version, ftpsState: v.site_config.ftps_state, remoteDebuggingEnabled: v.site_config.remote_debugging_enabled }, basicPublishingCredentialsPolicies: { ftp: { allow: v.ftp_publish_basic_authentication_enabled }, scm: { allow: v.webdeploy_publish_basic_authentication_enabled } } }],
    azurerm_linux_virtual_machine: v => ['Microsoft.Compute/virtualMachines', { securityProfile: { encryptionAtHost: v.encryption_at_host_enabled }, osProfile: { linuxConfiguration: { disablePasswordAuthentication: v.disable_password_authentication } } }],
    azurerm_mssql_server: v => ['Microsoft.Sql/servers', { minimalTlsVersion: v.minimum_tls_version, publicNetworkAccess: onOff(v.public_network_access_enabled), restrictOutboundNetworkAccess: onOff(v.outbound_network_restriction_enabled), administrators: { azureADOnlyAuthentication: v.azuread_administrator.azuread_authentication_only } }],
    azurerm_postgresql_flexible_server: v => ['Microsoft.DBforPostgreSQL/flexibleServers', { network: { publicNetworkAccess: onOff(v.public_network_access_enabled) }, authConfig: { passwordAuth: onOff(v.authentication.password_auth_enabled) } }],
    azurerm_kubernetes_cluster: v => ['Microsoft.ContainerService/managedClusters', { enableRBAC: v.role_based_access_control_enabled, disableLocalAccounts: v.local_account_disabled, aadProfile: { enableAzureRBAC: v.azure_active_directory_role_based_access_control.azure_rbac_enabled },
      apiServerAccessProfile: { enablePrivateCluster: v.private_cluster_enabled, enablePrivateClusterPublicFQDN: v.private_cluster_public_fqdn_enabled }, networkProfile: { networkPolicy: v.network_profile.network_policy }, agentPoolProfiles: [{ name: v.default_node_pool.name, enableNodePublicIP: v.default_node_pool.node_public_ip_enabled }] }],
    azurerm_container_app: v => ['Microsoft.App/containerApps', { configuration: { ingress: { allowInsecure: v.ingress.allow_insecure_connections } } }],
  };
  const securityArgument = /tls|https|ftp|public_(?:network|ip|fqdn)|be_public|shared_access|local_account|password|purge|rbac|role_based|insecure|private_cluster|network_restriction|basic_auth|authentication_only/;
  const open = new Set(); const unread = new Set();
  for (const kind of ['storage', 'keyvault', 'app-service', 'virtual-machine', 'sql-database', 'postgresql', 'aks', 'container-app']) {
    const { resource } = JSON.parse(terraformGenerate({ name: 'shopdemo', kind }).content);
    const types = Object.keys(resource).filter(type => inAzure[type]);
    assert.ok(types.length, `${kind} has no resource that the audit can mark`);
    for (const type of types) {
      const used = new Set();
      const watch = object => new Proxy(object, { get: (target, key) => { used.add(key); const value = target[key]; return value && typeof value === 'object' ? watch(value) : value; } });
      const [azureType, properties] = inAzure[type](watch(resource[type].main));
      const names = object => Object.entries(object).flatMap(([key, value]) => (value && typeof value === 'object' && !Array.isArray(value) ? names(value) : [key]));
      for (const name of names(resource[type].main)) if (securityArgument.test(name) && !used.has(name)) unread.add(name);
      for (const f of audit({ resources: [exported(azureType, kind, { properties })] }, 'security').findings) {
        assert.notEqual(f.status, 'fail', `${kind}: ${f.problem} (${f.control})`);
        if (f.status === 'unknown') open.add(f.control);
      }
    }
  }
  // Both lists stay empty: an example sets every setting that a check reads, and a check reads every safe setting it makes.
  assert.deepEqual([...open].sort(), []);
  assert.deepEqual([...unread].sort(), []);
});

test('skills describe results by the field names that the server returns', async () => {
  const keys = new Set();
  const collect = value => { if (Array.isArray(value)) value.forEach(collect); else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) { keys.add(key); collect(inner); } };
  await withServer(async ({ call, tools }) => {
    const partly = [...weakEstate(), exported('Microsoft.Storage/storageAccounts', 'empty')];
    collect((await call('azure_security_audit', { snapshot: { resources: partly } })).structuredContent);
    collect(tools.find(tool => tool.name === 'azure_security_audit').inputSchema.properties);
  });
  const skills = join(root, '.agents', 'skills');
  const files = [...(await readdir(skills)).map(name => join(skills, name, 'SKILL.md')), join(skills, 'cloudskills', 'references', 'assess.md')];
  const unknown = []; const unchecked = [];
  const onlyMentions = ['governance-review']; // Names the review to explain its sample tags; it does not run it.
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    // Any skill that runs an audit must also tell the reader what the audit did not cover.
    if (auditTools.some(name => text.includes(name)) && !onlyMentions.some(name => file.includes(name)) && !(text.includes('`checklist') && text.includes('`unreviewedSettings`'))) unchecked.push(file.slice(skills.length + 1));
    for (const paragraph of text.split(/\r?\n/).filter(line => /`(?:checklist|unreviewedSettings)/.test(line))) {
      for (const [, token] of paragraph.matchAll(/`([a-z][A-Za-z.]+)`/g)) {
        if (!['false', 'true', 'null'].includes(token)) for (const key of token.split('.')) if (!keys.has(key)) unknown.push(`${file.slice(skills.length + 1)}: ${token}`);
      }
    }
  }
  assert.deepEqual(unknown, []);
  assert.deepEqual(unchecked, []);
});

test('the HTTP server refuses to start without a strong token and serves audits with one', { timeout: 60000 }, async () => {
  const port = await new Promise((resolve, reject) => { const probe = createTcpServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  const start = env => spawn(process.execPath, ['src/server.js', '--transport', 'http'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, AZURE_SUBSCRIPTIONS: '', POLICY_DATABASE: ':memory:', MCP_HOST: '', MCP_ALLOWED_HOSTS: '', MCP_PORT: String(port), ...env } });
  const ended = child => new Promise(resolve => { let output = ''; child.stderr.on('data', data => { output += data; }); child.once('exit', code => resolve({ code, output })); });
  const weak = 'only-31-characters-long-token-x';
  for (const env of [{ MCP_AUTH_TOKEN: '' }, { MCP_AUTH_TOKEN: weak }, { MCP_AUTH_TOKEN: 'x'.repeat(40), MCP_PORT: '70000' }]) {
    const { code, output } = await ended(start(env));
    assert.notEqual(code, 0); assert.ok(!output.includes(weak), 'the token is not printed');
  }
  const token = 'test-only-token-with-more-than-32-characters';
  const server = start({ MCP_AUTH_TOKEN: token }); const done = ended(server);
  const client = new Client({ name: 'http-system-test', version: '1.0.0' });
  try {
    await new Promise((resolve, reject) => { server.stderr.on('data', data => { if (String(data).includes('listening')) resolve(); }); server.once('exit', code => reject(new Error(`Server ended with ${code}`))); });
    const url = `http://127.0.0.1:${port}/mcp`;
    for (const headers of [{}, { Authorization: `Bearer ${weak}` }]) assert.equal((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' })).status, 401);
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const { structuredContent } = await client.callTool({ name: 'azure_security_audit', arguments: { snapshot: { resources: weakEstate() }, limit: 1 } });
    assert.equal(structuredContent.resourceCount, weakEstate().length);
  } finally { await client.close(); server.kill(); await done; }
});

test('the command line audits a raw Azure export and signals the result to a pipeline', async () => {
  await inFolder(async folder => {
    const run = async (name, content, ...more) => {
      const input = join(folder, `${name}.json`); await writeFile(input, content);
      return cli(['audit', '--input', input, '--output', join(folder, name), '--fail-on-findings', ...more]);
    };
    const weak = await run('weak', JSON.stringify({ resources: weakEstate() }), '--assessment');
    assert.equal(weak.status, 2, weak.stderr);
    const printed = JSON.parse(weak.stdout); const report = JSON.parse(await readFile(join(folder, 'weak', 'report.json'), 'utf8'));
    assert.deepEqual([printed.fail, printed.unknown], [report.summary.fail, report.summary.unknown]);
    const tags = report.findings.filter(f => f.status === 'fail' && f.control.startsWith('AZ-TAG-')).length;
    // All three reports open with the same number.
    for (const file of ['report.html', 'assessment.md']) assert.ok((await readFile(join(folder, 'weak', file), 'utf8')).includes(`${report.summary.fail - tags} settings need fixing`), file);
    // PowerShell writes a byte order mark in front of JSON.
    const strong = await run('strong', `\uFEFF${JSON.stringify({ resources: strongEstate() })}`);
    assert.equal(strong.status, 0, strong.stderr);
  });
});

test('command line mistakes end with one clear line and no stack trace', async () => {
  await inFolder(async folder => {
    const broken = join(folder, 'broken.json'); await writeFile(broken, '{ "resources": [');
    const cases = [['audit'], ['audit', '--input', broken], ['audit', '--input', join(folder, 'missing.json')], ['drift', '--input', broken], ['estimate'], ['nonsense'], ['audit', '--subscription', 'not-a-uuid'], ['audit', '--unknown-option']];
    for (const args of cases) {
      const { status, stdout, stderr } = cli(args);
      assert.equal(status, 1, args.join(' ')); assert.equal(stdout, '', args.join(' '));
      assert.ok(stderr.trim(), args.join(' ')); assert.doesNotMatch(stderr, /\n\s+at /, args.join(' '));
    }
    assert.deepEqual(await readdir(folder), ['broken.json'], 'nothing is written after a mistake');
  });
});

test('drift, estimate and knowledge work from the command line', async () => {
  await inFolder(async folder => {
    const before = join(folder, 'before.json'); const after = join(folder, 'after.json');
    await writeFile(before, JSON.stringify({ resources: strongEstate() }));
    const changed = strongEstate(); changed[0].properties.publicNetworkAccess = 'Enabled'; changed.pop();
    await writeFile(after, JSON.stringify({ resources: changed }));
    const drift = cli(['drift', '--baseline', before, '--input', after, '--fail-on-findings']);
    assert.equal(drift.status, 2, drift.stderr);
    assert.deepEqual(JSON.parse(drift.stdout).changes.map(c => [c.status, c.paths]), [['changed', ['properties']], ['missing', undefined]]);
    assert.equal(cli(['drift', '--baseline', before, '--input', before, '--fail-on-findings']).status, 0);
    const estimate = cli(['estimate', '--input', 'examples/estimate.json']);
    assert.equal(JSON.parse(estimate.stdout).monthlyEstimate, 73, estimate.stderr);
    // Knowledge stays available to the next run.
    const env = { POLICY_DATABASE: join(folder, 'policies.db') };
    assert.equal(cli(['knowledge', '--input', 'examples/knowledge.json'], env).status, 0);
    assert.equal(JSON.parse(cli(['knowledge', '--query', 'terraform'], env).stdout).total, 1);
  });
});

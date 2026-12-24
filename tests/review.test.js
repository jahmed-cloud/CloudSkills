import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewPlan } from '../src/providers/azure/plan.js';
import { estimate } from '../src/providers/azure/pricing.js';
import { drift } from '../src/core/drift.js';
import { createDependencies } from '../src/bootstrap.js';

const example = async name => JSON.parse(await readFile('examples/' + name + '.json', 'utf8'));
function cli(...args) {
  return spawnSync(process.execPath, ['src/cli/index.js', ...args], { encoding: 'utf8' });
}

test('AzureRM plan checks mask sensitive and unknown fields, flag gaps and gate CI', async () => {
  const plan = await example('plan');
  const controls = await example('organization-controls');
  assert.deepEqual(reviewPlan(plan, controls).counts, { pass: 1, fail: 1, unknown: 0 });
  const change = plan.resource_changes[0].change;
  change.after.public_network_access_enabled = 'private-string';
  change.after_sensitive = { public_network_access_enabled: true };
  change.after_unknown = { rbac_authorization_enabled: true };
  plan.resource_changes.push({ address: 'other.a', type: 'other', change });
  const result = reviewPlan(plan, controls);
  assert.equal(result.counts.unknown, 2);
  assert.deepEqual(result.skipped, ['other.a']);
  assert.ok(!JSON.stringify(result).includes('private-string'));
  assert.throws(() => reviewPlan(plan, []));
  assert.equal(cli('plan', '--input', 'examples/plan.json', '--policy', 'examples/organization-controls.json', '--fail-on-findings').status, 2);
});

test('pricing requires a single matching retail meter or a sourced price', async () => {
  const input = await example('estimate');
  assert.equal((await estimate(input)).monthlyEstimate, 73);
  const item = input.items[0];
  delete item.source;
  await assert.rejects(estimate(input), /source/);
  delete item.unitPrice;
  const rate = { type: 'Consumption', armRegionName: item.region, serviceName: item.service, meterName: item.meter,
    armSkuName: item.sku, currencyCode: input.currency, productName: item.product, unitOfMeasure: item.unit,
    tierMinimumUnits: 0, retailPrice: 0.096, meterId: 'sample', effectiveStartDate: '2026-01-01' };
  const mock = (...Items) => async url => {
    assert.equal(url.origin, 'https://prices.azure.com');
    return { ok: true, json: async () => ({ Items }) };
  };
  assert.equal((await estimate(input, mock(rate))).monthlyEstimate, 70.08);
  await assert.rejects(estimate(input, mock(rate, rate)), /exact/);
  await assert.rejects(estimate(input, mock({ ...rate, tierMinimumUnits: 5 })), /exact/);
});

test('native inventory exports support ownership and drift without credentials', async () => {
  const { registry } = createDependencies();
  const aws = registry.get('aws'), gcp = registry.get('gcp');
  const first = aws.normalize(await example('aws'));
  const second = gcp.normalize(await example('gcp'));
  assert.equal(aws.review(first).summary.pass, 1);
  assert.equal(gcp.review(second).summary.unknown, 1);
  assert.throws(() => drift(first, second), /mismatch/);
  const after = structuredClone(first);
  after.resources[0].tags.Owner = 'private-name';
  after.resources.push({ ...after.resources[0], id: 'new' });
  const result = drift(first, after);
  assert.deepEqual(result.changes.map(c => c.status), ['changed', 'added']);
  assert.ok(!JSON.stringify(result).includes('private-name'));
  assert.ok(drift(after, first).changes.some(x => x.status === 'missing'));
  await assert.rejects(gcp.getInventory({ accountIds: [] }), /allowlisted/);
  await assert.rejects(aws.getInventory({ accountIds: [] }), /allowlisted/);
});

test('board CLI exports both binary formats and doctor verifies server startup', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'board-'));
  try {
    const run = cli('board', '--input', 'examples/board-proposal.json', '--export', 'all', '--output', folder);
    assert.equal(run.status, 0, run.stderr);
    assert.equal((await readdir(folder)).length, 4);
    for (const [ext, magic] of [['pdf', '%PDF'], ['pptx', 'PK']]) {
      const bytes = await readFile(join(folder, 'board-brief.' + ext));
      assert.equal(bytes.subarray(0, magic.length).toString(), magic);
    }
    const check = cli('doctor');
    assert.equal(check.status, 0, check.stderr);
    assert.equal(JSON.parse(check.stdout).mcpTools, 29);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('incomplete AWS and Google Cloud exports are refused instead of reviewed in part', async () => {
  const { registry } = createDependencies();
  const aws = registry.get('aws'), gcp = registry.get('gcp');
  const complete = await example('aws');
  for (const more of [{ PaginationToken: 'next' }, { NextToken: 'next' }]) assert.throws(() => aws.normalize({ ...complete, ...more }), /complete/);
  for (const input of [{}, null, { ResourceTagMappingList: {} }]) assert.throws(() => aws.normalize(input), /complete/);
  assert.throws(() => aws.normalize({ ResourceTagMappingList: [{ ResourceARN: 'not-an-arn' }] }), /Invalid AWS ARN/);
  for (const input of [{}, null, 'text']) assert.throws(() => gcp.normalize(input), /asset list/);
});

test('account and project names that are not valid never reach a cloud command line', async () => {
  const { registry } = createDependencies();
  const saved = { AWS_ACCOUNTS: process.env.AWS_ACCOUNTS, GCP_ACCOUNTS: process.env.GCP_ACCOUNTS };
  try {
    // Even an administrator's allowlist entry must have the right form before it is used in a command.
    for (const id of ['shop; calc', 'shop&calc', '$(calc)', 'shop`calc', '--help', "shop'calc", 'Shop-Prod', 'shop calc']) {
      process.env.GCP_ACCOUNTS = id; process.env.AWS_ACCOUNTS = id;
      await assert.rejects(registry.get('gcp').getInventory({ accountIds: [id] }), /Provide a GCP project ID/, id);
      await assert.rejects(registry.get('aws').getInventory({ accountIds: [id] }), /12-digit/, id);
    }
  } finally { for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; }
});

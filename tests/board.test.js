import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boardBrief, boardProposal } from '../src/core/reporting/board.js';
import { htmlReport } from '../src/core/reporting/index.js';
import { createDependencies } from '../src/bootstrap.js';

const example = JSON.parse(await readFile(new URL('../examples/board-proposal.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(await readFile(new URL('../examples/subscription.json', import.meta.url), 'utf8'));
// Reports state status in words. Badge, pill, chip and label markup is the "tag" styling they avoid.
const tagMarkup = /class="[^"]*\b(?:badge|pill|chip|tag|eyebrow|provider|severity)\b|<b>|\[(?:HIGH|MEDIUM|LOW|OPEN|FAIL|PASS)\]/i;

test('board brief summarizes the recorded design in plain text and lists unresolved items', () => {
  const html = boardBrief(example);
  assert.ok(html.startsWith('<!doctype html>') && html.includes('Content-Security-Policy') && !/<script/i.test(html));
  assert.doesNotMatch(html, tagMarkup);
  assert.match(html, /<h1>Partner order tracking<\/h1>/);
  assert.match(html, /Requested outcome:<\/strong> Approve with conditions\./);
  assert.match(html, /6 design decisions: 3 confirmed, 1 assumed from recommendations, 1 decided by evidence and 1 open\./);
  assert.match(html, /4 policy constraints: 3 satisfied by design and 1 unknown\./);
  assert.match(html, /Estimated monthly cost EUR 325, within the EUR 350 budget\./);
  assert.match(html, /<td>Open<\/td>/);
  assert.match(html, /It is not an approval/);
  const { readiness, contentHash } = boardProposal(example);
  assert.equal(readiness.unresolved.length, 2);
  assert.match(readiness.unresolved[0], /^Decision D-09/);
  assert.match(contentHash, /^[a-f0-9]{64}$/);
});

test('board brief flags approval requests with open items, budget overruns and hides superseded decisions', () => {
  const proposal = structuredClone(example);
  proposal.requestedOutcome = 'approve';
  proposal.cost.monthlyBudget = 300;
  proposal.policy.push({ constraint: 'Public IP addresses denied', source: 'Azure Policy assignment deny-pip', effect: 'Deny', status: 'conflict' });
  proposal.decisions.push({ id: 'D-03', topic: 'Old hosting', decision: 'Virtual machines', status: 'superseded' });
  proposal.openQuestions[0].blocking = true;
  const html = boardBrief(proposal);
  const { readiness } = boardProposal(proposal);
  assert.equal(readiness.unresolved.length, 5);
  assert.match(html, /The team asks for approval, but 5 items are unresolved\./);
  assert.match(html, /exceeds the EUR 300 budget/);
  assert.match(html, /The design conflicts with policy constraint &quot;Public IP addresses denied&quot;/);
  assert.match(html, /1 superseded decision is omitted\./);
  assert.ok(!html.includes('Virtual machines'));
  assert.ok(html.indexOf('Public IP addresses denied') < html.indexOf('Allowed locations'), 'conflicts are listed before satisfied constraints');
});

test('board brief escapes hostile values and rejects unknown statuses', () => {
  const proposal = structuredClone(example);
  proposal.workload = '<script>alert(1)</script>';
  proposal.risks[0].mitigation = '<img src=x onerror=alert(1)>';
  const html = boardBrief(proposal);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !html.includes('<img src=x'));
  assert.throws(() => boardProposal({ ...example, decisions: [{ ...example.decisions[0], status: 'approved' }] }));
  assert.throws(() => boardProposal({ ...example, cost: { ...example.cost, currency: 'euro' } }));
  const minimal = boardBrief({ schemaVersion: '1.0', workload: 'Exports', summary: 'Nightly exports.', decisionRequested: 'Guidance on storage choice.', requestedOutcome: 'guidance', architecture: { description: 'Storage account.' } });
  assert.match(minimal, /No cost estimate was recorded/);
  assert.match(minimal, /No policy constraints were recorded\. Policy coverage is unknown\./);
});

test('architecture review HTML states status, severity and provider without tag styling', () => {
  const { registry } = createDependencies();
  const provider = registry.forSnapshot(fixture);
  const html = htmlReport(provider.review(provider.normalize(fixture)));
  assert.doesNotMatch(html, tagMarkup);
  assert.match(html, /Failed check, high severity\. Resource prod-kv-001\./);
  assert.match(html, /<dt>Provider<\/dt><dd>Azure<\/dd>/);
  assert.match(html, /Findings \(4\)/);
});

test('board-report CLI writes the brief and proposal once and explains invalid proposals', async () => {
  const output = await mkdtemp(join(tmpdir(), 'cloudskills-board-'));
  const run = (...args) => spawnSync(process.execPath, ['src/cli/index.js', 'board', ...args], { encoding: 'utf8' });
  try {
    const first = run('--input', 'examples/board-proposal.json', '--output', join(output, 'brief'));
    assert.equal(first.status, 0, first.stderr);
    assert.equal(JSON.parse(first.stdout).unresolved, 2);
    assert.deepEqual((await readdir(join(output, 'brief'))).sort(), ['board-brief.html', 'board-proposal.json']);
    const saved = JSON.parse(await readFile(join(output, 'brief', 'board-proposal.json'), 'utf8'));
    assert.equal(saved.readiness.decisions.open, 1);
    const repeated = run('--input', 'examples/board-proposal.json', '--output', join(output, 'brief'));
    assert.equal(repeated.status, 1); assert.match(repeated.stderr, /EEXIST/);
    const invalid = join(output, 'invalid.json');
    await writeFile(invalid, JSON.stringify({ ...example, requestedOutcome: 'yes' }));
    const rejected = run('--input', invalid, '--output', join(output, 'invalid'));
    assert.equal(rejected.status, 1); assert.match(rejected.stderr, /requestedOutcome/);
    const missing = run('--output', join(output, 'missing'));
    assert.equal(missing.status, 1); assert.match(missing.stderr, /--input/);
  } finally { await rm(output, { recursive: true, force: true }); }
});

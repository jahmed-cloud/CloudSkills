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
// The stylesheet is left out: a selector such as details[open] is not a bracketed status marker.
const tagMarkup = /class="[^"]*\b(?:badge|pill|chip|tag|eyebrow|provider|severity)\b|<b>|\[(?:HIGH|MEDIUM|LOW|OPEN|FAIL|PASS)\]/i;
const markup = html => html.replace(/<style>[\s\S]*?<\/style>/, '');

test('board brief charts the recorded design in plain words and lists unresolved items', () => {
  const html = boardBrief(example);
  assert.ok(html.startsWith('<!doctype html>') && html.includes('Content-Security-Policy') && !/<script/i.test(html));
  assert.doesNotMatch(markup(html), tagMarkup);
  assert.match(html, /<h1>Partner order tracking<\/h1>/);
  assert.match(html, /Requested outcome: <strong>Approve with conditions<\/strong>/);
  assert.match(html, /aria-label="Design decisions: Confirmed 3, From evidence 1, Assumed 1, Open 1"/);
  assert.match(html, /aria-label="Policy constraints: Satisfied by design 3, Exception needed 0, Conflict 0, Unknown 1"/);
  assert.match(html, /EUR 325 a month, EUR 25 under the EUR 350 budget/);
  assert.match(html, /<td class="cell-1" title="Impact high, likelihood low: 1">1<\/td>/);
  assert.match(html, /<td>Open<\/td>/);
  assert.match(html, /Mitigation: Network team reviews the change/);
  assert.match(html, /It is not an approval/);
  assert.match(html, /<footer class="page-footer">Prepared with CloudSkills from the recorded design: <a href="https:\/\/github\.com\/jahmed-cloud\/CloudSkills" rel="noreferrer noopener">github\.com\/jahmed-cloud\/CloudSkills<\/a>\./);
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
  assert.match(html, /EUR 325 a month, EUR 25 over the EUR 300 budget/);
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

test('architecture review HTML charts the results and says what is wrong, why it matters and what to do', () => {
  const { registry } = createDependencies();
  const provider = registry.forSnapshot(fixture);
  const html = htmlReport(provider.review(provider.normalize(fixture)));
  assert.doesNotMatch(markup(html), tagMarkup);
  assert.match(html, /<dt>Provider<\/dt><dd>Azure<\/dd>/);
  assert.match(html, /aria-label="Results: Already fine 33, Needs fixing 4, Could not confirm 1"/);
  assert.match(html, /aria-label="Needs fixing, by severity: Critical 0, High 2, Medium 1, Low 1"/);
  assert.match(html, /Fix first<span class="count">4 settings<\/span>/);
  assert.match(html, /<span class="line-label">Setting<\/span><span><code>properties\.publicNetworkAccess<\/code> is <code>Enabled<\/code>, should be <code>Disabled<\/code><\/span>/);
  assert.match(html, /<span class="line-label">What to do<\/span><span>Validate private endpoint and DNS connectivity before disabling public network access\.<\/span>/);
  assert.match(html, /<code>properties\.httpsOnly<\/code> was not returned, should be <code>true<\/code>/);
  assert.match(html, /<p class="lede">CloudSkills reviewed 6 resources\. 3 settings need fixing: 2 high and 1 medium severity\. 1 setting could not be confirmed, because the collected data does not include its value\. 1 tag is missing\. 33 others are already fine\.<\/p>/);
  assert.match(html, /<span class="line-label">Why it matters<\/span><span>Attackers scan for these ports/);
  assert.ok(html.indexOf('<h3>Public network access is on') < html.indexOf('<h3>Access is managed with old access policies'), 'high severity is listed before medium');
  assert.match(html, /<footer class="page-footer">Generated by CloudSkills: <a href="https:\/\/github\.com\/jahmed-cloud\/CloudSkills" rel="noreferrer noopener">github\.com\/jahmed-cloud\/CloudSkills<\/a>\./);
});

test('architecture review groups one control across resources into a single row', () => {
  const finding = (resourceName, actual) => ({ id: resourceName, control: 'TAG-01', resourceId: `/r/${resourceName}`, resourceName, category: 'governance', severity: 'low', status: 'fail', title: 'Owner tag', evidence: { path: 'tags.owner', expected: 'non-empty', actual }, recommendation: 'Add the owner tag from the team register. Then confirm the owner with the platform team.', source: 'Organization baseline' });
  const report = { schemaVersion: '1.0', provider: 'azure', category: 'governance', source: 'test', collectedAt: null, snapshotHash: 'x', resourceCount: 3, summary: { pass: 0, fail: 0, unknown: 0, evaluated: 0, total: 0, observedPassPercentage: null }, limitations: [] };
  const same = htmlReport({ ...report, findings: [finding('app-1', null), finding('app-2', null), finding('app-3', null)] });
  assert.equal(same.match(/class="item"/g).length, 1);
  assert.match(same, /<code>tags\.owner<\/code> is not set on 3 resources, should be <code>non-empty<\/code>/);
  assert.match(same, />app-1, app-2 and 1 more</);
  assert.match(same, /<span class="line-label">What to do<\/span><span>Add the owner tag from the team register\.<\/span>/);
  assert.match(same, /<span title="Organization baseline">TAG-01<\/span>/);
  const mixed = htmlReport({ ...report, findings: [finding('app-1', ''), finding('app-2', null)] });
  assert.match(mixed, /<code>tags\.owner<\/code> differs on 2 resources, should be <code>non-empty<\/code>/);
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
    const intake = join(output, 'intake');
    const draft = run('--describe', 'Track <orders> for partners.', '--team', 'Orders', '--output', intake);
    assert.equal(draft.status, 0, draft.stderr);
    const html = await readFile(join(intake, 'board-brief.html'), 'utf8');
    assert.match(html, /Track &lt;orders&gt; for partners/);
    assert.match(html, /Guidance only/);
    assert.match(html, /Questions for review/);
    const rerun = run('--input', join(intake, 'board-proposal.json'), '--output', join(output, 'revised'));
    assert.equal(rerun.status, 0, rerun.stderr);
    assert.equal(JSON.parse(rerun.stdout).contentHash, JSON.parse(draft.stdout).contentHash);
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

#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile, mkdir, open, lstat, unlink } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';

// Keep help and argument errors fast: provider, report and SDK modules load only for a run.
const usage = [
  'Usage: cloudskills audit (--input snapshot.json | --subscription UUID[,UUID] | --account ID[,ID]) [--provider azure|aws|gcp] [--save-snapshot] [--output reports/audit] [--policy controls.json] [--assessment] [--refresh] [--fail-on-findings]',
  '       cloudskills doctor',
  '       cloudskills plan --input plan.json [--policy controls.json] [--fail-on-findings]',
  '       cloudskills estimate --input estimate.json',
  '       cloudskills knowledge [--input entries.json | --query term]',
  '       cloudskills drift --baseline before.json --input after.json [--paths region,tags] [--fail-on-findings]',
  '       cloudskills board --input proposal.json [--export all|pdf|pptx] [--output reports/board-review]',
  '       cloudskills board --describe "What the team is building" [--team "Team"] [--workload "Name"] [--approach "Proposed design"] [--decision "Board question"] [--output folder]',
  'From a clone, use npm run audit -- and npm run board-report -- instead of cloudskills audit and cloudskills board.',
].join('\n');

async function writeBundle(output, artifacts) {
  await mkdir(output, { recursive: true });
  // Serialize writers targeting one evidence directory, including concurrent CLI runs.
  const lock = resolve(output, '.cloudskills-write.lock');
  const handle = await open(lock, 'wx');
  const written = [];
  try {
    // Discover every collision before writing any evidence. Never overwrite a prior run.
    for (const filename of Object.keys(artifacts)) {
      const target = resolve(output, filename);
      try { await lstat(target); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      throw new Error(`EEXIST: audit artifact already exists: ${target}; choose a fresh output directory`);
    }
    for (const [filename, content] of Object.entries(artifacts)) {
      const target = resolve(output, filename);
      await mkdir(dirname(target), { recursive: true });
      const file = await open(target, 'wx');
      written.push(target);
      try { await file.writeFile(content); } finally { await file.close(); }
    }
  } catch (error) {
    await Promise.allSettled(written.map(target => unlink(target)));
    throw error;
  } finally {
    await handle.close(); await unlink(lock);
  }
}

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    baseline: { type: 'string' }, query: { type: 'string' }, paths: { type: 'string' },
    export: { type: 'string' }, 'save-snapshot': { type: 'boolean' },
    input: { type: 'string' }, subscription: { type: 'string' }, account: { type: 'string' },
    provider: { type: 'string' }, output: { type: 'string' },
    describe: { type: 'string' }, team: { type: 'string' }, workload: { type: 'string' }, decision: { type: 'string' }, approach: { type: 'string' },
    policy: { type: 'string' }, assessment: { type: 'boolean', default: false }, refresh: { type: 'boolean', default: false },
    'fail-on-findings': { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
  } });
  if (values.help) {
    console.log(usage);
  } else if (positionals.length === 1 && ['plan','knowledge','drift','estimate','doctor'].includes(positionals[0])) {
    const { review } = await import('./review.js');
    const result = await review(positionals[0], values);
    console.log(JSON.stringify(result, null, 2));
    if (values['fail-on-findings'] && (result.counts?.fail || result.counts?.unknown || result.skipped?.length || result.incomplete || result.changes?.length)) process.exitCode = 2;
  } else if (positionals.length === 1 && positionals[0] === 'board') {
    if (Boolean(values.input) === Boolean(values.describe) || values.subscription || values.account) {
      throw new Error('Choose --input proposal.json or --describe "What the team is building". See --help.');
    }
    const { boardBrief, boardProposal, onboardingProposal } = await import('../core/reporting/board.js');
    let input;
    if (values.describe) {
      input = onboardingProposal(values);
    } else {
      if (values.team || values.workload || values.decision || values.approach) throw new Error('Use --team, --workload, --approach and --decision with --describe. For --input, edit the proposal file.');
      try { input = JSON.parse((await readFile(values.input, 'utf8')).replace(/^\uFEFF/, '')); }
      catch (error) { throw new Error(error.code === 'ENOENT' ? `Proposal not found: ${values.input}` : `Proposal is not valid JSON: ${values.input}`); }
    }
    let brief;
    try { brief = boardProposal(input); }
    catch (error) { throw new Error(`Proposal does not match the board proposal format: ${(error.issues ?? []).map(issue => issue.path.join('.') || 'proposal').join(', ') || error.message}`); }
    const output = resolve(values.output ?? 'reports/board-review');
    const files = { 'board-brief.html': boardBrief(input), 'board-proposal.json': JSON.stringify({ ...brief.proposal, readiness: brief.readiness, contentHash: brief.contentHash }, null, 2) };
    if (values.export) {
      if (!['all', 'pptx', 'pdf'].includes(values.export)) throw new Error('Choose --export all, pptx or pdf');
      const { exportBoard } = await import('../core/reporting/exports.js');
      for (const format of values.export === 'all' ? ['pdf', 'pptx'] : [values.export]) files['board-brief.' + format] = await exportBoard(input, format);
    }
    await writeBundle(output, files);
    console.log(JSON.stringify({ output, brief: 'board-brief.html', openQuestions: brief.readiness.openQuestions.total, unresolved: brief.readiness.unresolved.length, contentHash: brief.contentHash }, null, 2));
  } else {
    if (values.describe || values.team || values.workload || values.decision || values.approach) throw new Error('Use the board command for a workload description.');
    if (positionals.length !== 1 || positionals[0] !== 'audit' || [values.input, values.subscription, values.account].filter(Boolean).length !== 1) {
      throw new Error('Use audit with exactly one of --input, --subscription or --account, or board with --input; see --help');
    }
    const { createDependencies } = await import('../bootstrap.js');
    const { registry } = createDependencies();
    const input = values.input ? JSON.parse((await readFile(values.input, 'utf8')).replace(/^\uFEFF/, '')) : undefined;
    const provider = values.input ? registry.forSnapshot(input ?? {}, values.provider) : registry.get(values.provider);
    if (values.assessment && provider.id !== 'azure') throw new Error('Assessment requires Azure');
    const scope = values.input ? null : { accountIds: (values.subscription || values.account).split(',').map(id => id.trim()) };
    const snapshot = values.input ? provider.normalize(input) : await provider.getInventory(scope, { refresh: values.refresh });
    const [{ htmlReport, jsonReport }, { diagram }, { compare }] = await Promise.all([
      import('../core/reporting/index.js'), import('../core/diagrams/index.js'), import('../core/policy/engine.js'),
    ]);
    const report = provider.review(snapshot); const output = resolve(values.output ?? 'reports/audit');
    const artifacts = { 'report.json': jsonReport(report), 'report.html': htmlReport(report) };
    for (const kind of ['architecture', 'network', 'identity']) artifacts[`${kind}.mmd`] = diagram(snapshot, kind).mermaid;
    if (values['save-snapshot']) artifacts['inventory.json'] = JSON.stringify(snapshot, null, 2);
    let policyResult;
    if (values.policy) { policyResult = compare(snapshot, JSON.parse(await readFile(values.policy, 'utf8'))); artifacts['organization-policy.json'] = JSON.stringify(policyResult, null, 2); }
    let assessment;
    if (values.assessment) {
      const { collectAssessmentEvidence, assessmentBundle, assessmentMarkdown } = await import('../providers/azure/assessment.js');
      const evidence = scope ? await collectAssessmentEvidence(provider, scope.accountIds) : [];
      assessment = assessmentBundle(report, policyResult, evidence);
      artifacts['assessment.json'] = JSON.stringify(assessment, null, 2);
      artifacts['assessment.md'] = assessmentMarkdown(assessment, report.findings);
    }
    // Terraform examples remain an Azure capability, outside the generic report pipeline. One example per
    // supported service kind found in the inventory, so the bundle matches what the subscription runs.
    const limitations = provider.id === 'azure' ? [] : [...report.limitations];
    if (provider.id === 'azure') {
      const { terraformGenerate, terraformKindsFor } = await import('../providers/azure/terraform.js');
      const kinds = terraformKindsFor(snapshot.resources);
      for (const kind of kinds) artifacts[`terraform/${kind}/main.tf.json`] = terraformGenerate({ name: 'cloudskillsexample', kind }).content;
      limitations.push(kinds.length ? 'Terraform examples cover the supported service kinds found in the inventory. They need workload-specific configuration and validation before use.' : 'No Terraform examples were written: no resource in the inventory matches a supported example kind.');
    }
    artifacts['manifest.json'] = JSON.stringify({ provider: provider.id, snapshotHash: snapshot.contentHash, generatedAt: new Date().toISOString(), files: Object.keys(artifacts), limitations: [...limitations, provider.id !== 'azure' ? 'Ownership inventory only.' : assessment ? 'The HTML report contains inventory checks. Open assessment.md for supplemental coverage and findings.' : 'The HTML report covers inventory configuration. Use --assessment to collect supplemental Azure evidence.'] }, null, 2);
    await writeBundle(output, artifacts);
    console.log(JSON.stringify({ output, provider: provider.id, ...report.summary, snapshotHash: snapshot.contentHash, ...(assessment && { assessment: assessment.liveEvidenceStatus }) }, null, 2));
    if (values['fail-on-findings'] && (report.summary.fail || policyResult?.results.some(r => r.status === 'fail'))) process.exitCode = 2;
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }

import { allowedSubscriptions } from './auth.js';
import { projectLabel, projectUrl } from '../../core/project.js';
import { isTag, overview, plural, series, shown, wanted } from '../../core/reporting/words.js';
import { pimReview, policyStateCounts, rbacAudit } from './analyzers.js';

const sources = {
  policy: 'Azure Policy Insights',
  rbac: 'Azure RBAC',
  pim: 'Azure resource PIM',
  cost: 'Azure Cost Management',
  advisor: 'Azure Advisor',
};

function advisorReview(rows) {
  return {
    count: rows.length,
    recommendations: rows.map(({ id, properties = {} }) => ({
      id,
      resourceId: properties.resourceMetadata?.resourceId ?? null,
      category: properties.category ?? null,
      impact: properties.impact ?? null,
      lastUpdated: properties.lastUpdated ?? null,
      title: properties.shortDescription?.problem ?? null,
      recommendation: properties.shortDescription?.solution ?? null,
      suppressionIds: properties.suppressionIds ?? [],
    })),
    limitations: ['Advisor recommendations are cached. Check freshness and suppressions in Azure before acting. No savings are calculated from these recommendations.'],
  };
}

async function collect(source, read) {
  try {
    const evidence = await read();
    return {
      source,
      collectedAt: new Date().toISOString(),
      status: evidence.dataStatus === 'no-data' ? 'no-data' : 'collected',
      evidence,
    };
  } catch (error) {
    // Avoid publishing SDK errors, request URLs, or credential details in report artifacts.
    const httpStatus = /^Azure read failed \(HTTP (\d{3})\);/.exec(error?.message)?.[1];
    return {
      source,
      status: 'unavailable',
      reason: httpStatus ? `Azure returned HTTP ${httpStatus}.` : 'Read failed or returned incomplete evidence. Check local authentication, connectivity, and collection limits.',
    };
  }
}

export async function collectAssessmentEvidence(provider, subscriptions) {
  const ids = allowedSubscriptions(subscriptions, provider.reader.subscriptions);
  const read = (id, kind) => provider.reader.list(id, kind);
  const results = [];
  // Limit fan-out to one subscription's sources at a time. Each API stream paginates independently.
  for (const subscription of ids) {
    const [policy, rbac, pim, cost, advisor] = await Promise.all([
      collect(sources.policy, async () => {
        const rows = await read(subscription, 'policyStates');
        return {
          counts: policyStateCounts(rows),
          records: rows.filter(row => row.complianceState !== 'Compliant').map(row => ({
            state: row.complianceState || 'Unknown',
            resourceId: row.resourceId ?? null,
            timestamp: row.timestamp ?? null,
            assignmentId: row.policyAssignmentId ?? null,
            definitionId: row.policyDefinitionId ?? null,
            definitionReferenceId: row.policyDefinitionReferenceId ?? null,
          })),
          limitations: ['Counts are policy evaluation records, not unique resources. Freshness and assignment coverage depend on Azure Policy Insights.'],
        };
      }),
      collect(sources.rbac, async () => rbacAudit(await read(subscription, 'rbac'))),
      collect(sources.pim, async () => {
        const [active, eligible] = await Promise.all([read(subscription, 'pimActive'), read(subscription, 'pimEligible')]);
        return pimReview(active, eligible);
      }),
      collect(sources.cost, () => provider.getCost({ accountIds: [subscription] })),
      collect(sources.advisor, async () => advisorReview(await read(subscription, 'advisor'))),
    ]);
    results.push({ subscription, policy, rbac, pim, cost, advisor });
  }
  return results;
}

export function assessmentBundle(report, baseline, subscriptions) {
  const sections = subscriptions.flatMap(({ subscription, ...evidence }) => Object.values(evidence));
  return {
    schemaVersion: '1.0',
    provider: report.provider,
    snapshotHash: report.snapshotHash,
    inventory: { source: report.source, collectedAt: report.collectedAt, resourceCount: report.resourceCount, summary: report.summary, resourceTypes: report.resourceTypes ?? [], unreviewedSettings: report.unreviewedSettings ?? [], artifact: 'report.json' },
    organizationBaseline: baseline ? { status: 'compared', artifact: 'organization-policy.json', observedFailures: baseline.results.filter(result => result.status === 'fail').length, unknown: baseline.results.filter(result => result.status === 'unknown').length } : { status: 'not-provided' },
    liveEvidenceStatus: sections.length === 0 ? 'offline' : sections.every(section => section.status === 'collected') ? 'collected' : 'incomplete',
    subscriptions,
  };
}

const markdown = value => String(value).replace(/[\r\n]+/g, ' ')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/[\\`*_{}\[\]()#!|]/g, '\\$&');

function describe({ status, reason, evidence }, kind) {
  if (status === 'unavailable') return `Unavailable. ${markdown(reason)}`;
  if (status === 'no-data') return 'No billing data returned. Spend is unknown.';
  switch (kind) {
    case 'policy': {
      const counts = Object.entries(evidence.counts).map(([state, count]) => `${markdown(state)} ${count}`);
      return counts.length ? `${counts.join(', ')} evaluation records.` : 'No evaluation records returned. Compliance coverage is unknown.';
    }
    case 'rbac': return `${evidence.findings.length} privileged role assignments to review across ${evidence.assignmentCount} returned assignments.`;
    case 'pim': return `${evidence.reviewCandidates.length} active assignments without an end time to review. ${evidence.activeCount} active and ${evidence.eligibleCount} eligible assignments returned.`;
    case 'cost': return `Month-to-date actual cost. ${Object.entries(evidence.totalsByCurrency).map(([currency, amount]) => `${currency} ${amount.toLocaleString('en-US', { maximumFractionDigits: 4 })}`).join(', ')}. Billing data may arrive late.`;
    case 'advisor': return `${evidence.count} cached recommendations returned. Check freshness and suppressions before acting.`;
  }
}

// Inline code for a table cell: no line breaks, no backticks, and escaped pipes.
const code = value => `\`${String(value).replace(/[\r\n]+/g, ' ').replace(/`/g, "'").replace(/\|/g, '\\|')}\``;
const capital = value => { const text = String(value ?? ''); return text.charAt(0).toUpperCase() + text.slice(1); };
const firstSentence = value => { const text = String(value ?? '').trim(); const match = /^.{24,}?[.!?](?=\s+[A-Z(])/s.exec(text); return match ? match[0] : text; };

/** One line of proof: the property, the value seen and what it should be. */
function evidenceLine({ evidence, status }) {
  const list = evidence.actual; const want = wanted(evidence, code, markdown);
  if (Array.isArray(list) && list.length) return `${code(evidence.path)} includes ${series(list.map(item => code(shown(item))), 'and')}, ${want}`;
  const seen = shown(evidence.actual);
  return `${code(evidence.path)} ${seen !== null ? `is ${code(seen)}` : status === 'unknown' ? 'was not returned' : 'is not set'}, ${want}`;
}
const where = finding => markdown(finding.service ? `${finding.service} ${finding.resourceName}` : finding.resourceName);

export function assessmentMarkdown(bundle, findings) {
  const { inventory, organizationBaseline, subscriptions } = bundle;
  const lines = [
    '# Azure subscription assessment', '',
    overview({ resourceCount: inventory.resourceCount, findings }), '',
    'Charts and every finding: [report.html](report.html). Source evidence: [assessment.json](assessment.json).', '',
  ];
  const severity = ['critical', 'high', 'medium', 'low'];
  const failed = findings.filter(finding => finding.status === 'fail' && !isTag(finding))
    .sort((a, b) => severity.indexOf(a.severity) - severity.indexOf(b.severity));
  if (failed.length) {
    lines.push('## Fix first', '', '| Severity | What is wrong | Where | Why it matters | What to do | Setting |', '| --- | --- | --- | --- | --- | --- |');
    for (const finding of failed.slice(0, 50)) {
      lines.push(`| ${capital(markdown(finding.severity))} | ${markdown(finding.problem ?? finding.title)} | ${where(finding)} | ${markdown(finding.impact ?? '')} | ${markdown(firstSentence(finding.recommendation))} | ${evidenceLine(finding)} |`);
    }
    lines.push('');
    if (failed.length > 50) lines.push(`${failed.length - 50} more settings to fix are listed in [report.html](report.html).`, '');
  }
  const unclear = findings.filter(finding => finding.status === 'unknown')
    .sort((a, b) => severity.indexOf(a.severity) - severity.indexOf(b.severity));
  if (unclear.length) {
    lines.push('## Could not confirm', '', 'The collected data does not include these values. Look them up in Azure before you treat them as right or wrong.', '', '| Severity if wrong | What to look up | Where | Setting | Good to know |', '| --- | --- | --- | --- | --- |');
    for (const finding of unclear.slice(0, 50)) {
      lines.push(`| ${capital(markdown(finding.severity))} | ${markdown(finding.title)} | ${where(finding)} | ${evidenceLine(finding)} | ${markdown(finding.note ?? '')} |`);
    }
    lines.push('');
    if (unclear.length > 50) lines.push(`${unclear.length - 50} more are listed in [report.html](report.html).`, '');
  }
  const untagged = new Map();
  for (const finding of findings.filter(finding => finding.status === 'fail' && isTag(finding))) {
    const tag = finding.evidence.path.slice('tags.'.length);
    untagged.set(tag, [...(untagged.get(tag) ?? []), finding.resourceName]);
  }
  if (untagged.size) {
    lines.push('## Missing tags', '');
    for (const [tag, names] of untagged) lines.push(`- ${code(tag)} is missing on ${names.length > 3 ? plural(names.length, 'resource') : series(names.map(markdown), 'and')}.`);
    lines.push('');
  }
  const unread = inventory.unreviewedSettings ?? [];
  if (unread.length) {
    lines.push('## Settings not reviewed', '', 'These settings affect security, but no check reads them yet. Look at them yourself: this report does not say whether they are right.', '', '| Service | Setting | Value seen | Resources |', '| --- | --- | --- | ---: |');
    for (const { type, service, path, resources, values } of unread) lines.push(`| ${markdown(service ?? type)} | ${code(path)} | ${values ? series(values.map(code), 'and') : 'Not shown'} | ${resources} |`);
    lines.push('');
  }
  const unchecked = (inventory.resourceTypes ?? []).filter(type => !type.checked);
  if (unchecked.length) {
    lines.push('## Not checked', '', 'No service check in this review covers these resource types, so their settings were not reviewed.', '', '| Service | Resource type | Resources |', '| --- | --- | ---: |');
    for (const { type, service, resources } of unchecked) lines.push(`| ${service ? markdown(service) : ''} | ${code(type)} | ${resources} |`);
    lines.push('');
  }
  lines.push('## Organization baseline', '');
  lines.push(organizationBaseline.status === 'compared'
    ? `${organizationBaseline.observedFailures} failed and ${organizationBaseline.unknown} unknown against the [provided controls](organization-policy.json).`
    : 'Not compared. Add `--policy controls.json` to compare an approved baseline.');
  lines.push('', '## Live Azure evidence', '');
  if (!subscriptions.length) lines.push('Not collected: this run used a local snapshot. Add an allowlisted subscription UUID to collect live evidence.', '');
  for (const { subscription, ...evidence } of subscriptions) {
    lines.push(`### ${subscription}`, '', '| Source | Result |', '| --- | --- |');
    for (const [kind, section] of Object.entries(evidence)) lines.push(`| ${section.source} | ${describe(section, kind)} |`);
    lines.push('');
    if (evidence.cost.status === 'collected') {
      const totals = Object.keys(evidence.cost.evidence.totalsByCurrency).sort();
      for (const currency of totals) {
        const top = evidence.cost.evidence.topResources.filter(resource => resource.currency === currency).slice(0, 3);
        if (!top.length) continue;
        lines.push(`**Top billed resources or unallocated charges (${currency})**`, '');
        for (const { resourceId, amount } of top) {
          lines.push(`- ${amount.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${currency} · ${markdown(resourceId ?? 'Unallocated charges')}`);
        }
        lines.push('');
      }
    }
  }
  // A blank line before the rule, or Markdown reads "---" as a heading underline.
  if (lines.at(-1) !== '') lines.push('');
  lines.push('---', '', `Generated by CloudSkills: [${projectLabel}](${projectUrl})`);
  return lines.join('\n');
}

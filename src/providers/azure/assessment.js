import { allowedSubscriptions } from './auth.js';
import { projectLabel, projectUrl } from '../../core/project.js';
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
    inventory: { source: report.source, collectedAt: report.collectedAt, resourceCount: report.resourceCount, summary: report.summary, resourceTypes: report.resourceTypes ?? [], artifact: 'report.json' },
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
const shown = value => (value === undefined || value === null ? null : typeof value === 'string' ? value : JSON.stringify(value));
const capital = value => { const text = String(value ?? ''); return text.charAt(0).toUpperCase() + text.slice(1); };
const firstSentence = value => { const text = String(value ?? '').trim(); const match = /^.{24,}?[.!?](?=\s+[A-Z(])/s.exec(text); return match ? match[0] : text; };

const series = (values, word) => (values.length < 2 ? values.join('') : `${values.slice(0, -1).join(', ')} ${word} ${values.at(-1)}`);
const either = values => series(values, 'or');

/** What the control expects, in words: one value, any of several, or anything but one value. */
function wanted({ expected, operator }) {
  if (operator === 'notEquals') return `anything but ${code(shown(expected))}`;
  if (Array.isArray(expected)) return either(expected.map(value => code(shown(value))));
  if (expected === undefined || expected === null) return 'a value';
  // A description such as "no subnet without a network security group" reads as text, not as a value.
  const text = shown(expected);
  return /\s/.test(text) ? markdown(text) : code(text);
}

/** One line of evidence: the property, what was observed and what the control expects. */
function evidenceLine({ evidence }) {
  const list = evidence.actual;
  if (Array.isArray(list) && list.length) return `${code(evidence.path)} includes ${series(list.map(item => code(shown(item))), 'and')}, expected ${wanted(evidence)}`;
  const seen = shown(evidence.actual);
  return `${code(evidence.path)} ${seen === null ? 'is not set' : `is ${code(seen)}`}, expected ${wanted(evidence)}`;
}

export function assessmentMarkdown(bundle, findings) {
  const { inventory, organizationBaseline, subscriptions } = bundle;
  const s = inventory.summary;
  const rate = s.observedPassPercentage === null || s.observedPassPercentage === undefined ? 'N/A' : `${s.observedPassPercentage}% of ${s.evaluated}`;
  const lines = [
    '# Azure subscription assessment', '',
    '| Resources | Failed checks | Need evidence | Pass rate of evaluated checks |', '| ---: | ---: | ---: | ---: |',
    `| ${inventory.resourceCount} | ${s.fail} | ${s.unknown} | ${rate} |`, '',
    'Charts and every finding: [report.html](report.html). Source evidence: [assessment.json](assessment.json).', '',
  ];
  const severity = ['critical', 'high', 'medium', 'low'];
  const failed = findings.filter(finding => finding.status === 'fail')
    .sort((a, b) => severity.indexOf(a.severity) - severity.indexOf(b.severity));
  if (failed.length) {
    lines.push('## Fix first', '', '| Severity | Finding | Resource | Evidence | Suggestion |', '| --- | --- | --- | --- | --- |');
    for (const finding of failed.slice(0, 10)) {
      lines.push(`| ${capital(markdown(finding.severity))} | ${markdown(finding.title)} | ${markdown(finding.resourceName)} | ${evidenceLine(finding)} | ${markdown(firstSentence(finding.recommendation))} |`);
    }
    lines.push('');
    if (failed.length > 10) lines.push(`${failed.length - 10} more failed checks are listed in [report.html](report.html).`, '');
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

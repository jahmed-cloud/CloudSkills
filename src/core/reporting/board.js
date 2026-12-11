import { createHash } from 'node:crypto';
import { z } from 'zod';
import { budgetBar, escape, firstSentence, page, riskGrid, segmentedBar, sourceLink, statTiles } from './charts.js';

const text = (max = 2000) => z.string().trim().min(1).max(max);
const optional = (max = 2000) => z.string().trim().max(max).optional();
const level = z.enum(['high', 'medium', 'low']);

// A short intake is a request for guidance. Only the team can supply the eventual design and evidence.
export function onboardingProposal({ describe, team, workload, decision, approach }) {
  return {
    schemaVersion: '1.0',
    workload: workload ?? 'Azure onboarding proposal',
    preparedBy: team,
    summary: describe,
    decisionRequested: decision ?? 'Which Azure landing zone and design constraints should guide this workload?',
    requestedOutcome: 'guidance',
    architecture: { description: approach ?? 'The team needs guidance on service selection, data flows and shared infrastructure.' },
    openQuestions: [
      { question: 'Who will use the service, and what data will it store or process?' },
      { question: 'Which subscription, region and network paths can the team use?' },
      { question: 'Which policies and organization controls apply to the proposed services?' },
      { question: 'What availability, recovery targets and monthly budget should guide sizing?' },
    ],
    sources: ['Team workload description'],
    limitations: ['Azure inventory has yet to be verified.'],
  };
}

/** A workload proposal assembled from the recorded design (requirements, decisions, policy review, design and cost notes). */
export const boardProposalSchema = z.object({
  schemaVersion: z.literal('1.0'),
  workload: text(200),
  summary: text(4000),
  decisionRequested: text(2000),
  requestedOutcome: z.enum(['approve', 'approve-with-conditions', 'guidance', 'defer']),
  preparedBy: optional(200), preparedAt: optional(40), environment: optional(100), scope: optional(300), region: optional(100),
  conditions: z.array(text(1000)).max(50).default([]),
  requirements: z.array(z.object({ topic: text(200), requirement: text(1000), source: optional(500) })).max(100).default([]),
  architecture: z.object({
    description: text(4000),
    components: z.array(z.object({ name: text(200), purpose: text(1000), provisioning: z.enum(['new', 'reused', 'changed']), reference: optional(500) })).max(100).default([]),
  }),
  decisions: z.array(z.object({
    id: text(40), topic: text(200), decision: text(1000),
    status: z.enum(['confirmed', 'assumed', 'from-evidence', 'open', 'superseded']),
    rationale: optional(2000), alternatives: optional(2000),
  })).max(200).default([]),
  policy: z.array(z.object({
    constraint: text(500), source: text(500), effect: optional(50),
    status: z.enum(['satisfied by design', 'conflict', 'exception needed', 'unknown']), notes: optional(1000),
  })).max(200).default([]),
  risks: z.array(z.object({ id: text(40), risk: text(1000), impact: level, likelihood: level.optional(), mitigation: text(1000), owner: optional(200) })).max(100).default([]),
  cost: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/), basis: text(1000), monthlyBudget: z.number().finite().nonnegative().optional(),
    items: z.array(z.object({ item: text(300), monthly: z.number().finite().nonnegative(), notes: optional(500) })).min(1).max(100),
  }).optional(),
  openQuestions: z.array(z.object({ question: text(1000), owner: optional(200), blocking: z.boolean().default(false) })).max(100).default([]),
  sources: z.array(text(500)).max(100).default([]),
  limitations: z.array(text(1000)).max(50).default([]),
});

const outcomes = { approve: 'Approve', 'approve-with-conditions': 'Approve with conditions', guidance: 'Guidance only, no approval requested', defer: 'Defer until the open items are resolved' };
const decisionStatus = { confirmed: 'Confirmed', 'from-evidence': 'From evidence', assumed: 'Assumed', open: 'Open' };
const decisionTones = { confirmed: 'blue-3', 'from-evidence': 'blue-2', assumed: 'blue-1', open: 'warning' };
const policyStatus = { conflict: 'Conflict', 'exception needed': 'Exception needed', unknown: 'Unknown', 'satisfied by design': 'Satisfied by design' };
const policyTones = { 'satisfied by design': 'good', 'exception needed': 'serious', conflict: 'critical', unknown: 'unknown' };
const provisioning = { new: 'New', reused: 'Reuses existing', changed: 'Changes existing' };
const policyOrder = Object.keys(policyStatus);
const levels = ['high', 'medium', 'low'];
const capital = value => value.charAt(0).toUpperCase() + value.slice(1);
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const money = (currency, amount) => `${currency} ${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const id = value => `<span class="id">${escape(value)}</span>`;
// A main value with at most one short supporting line under it, so each row stays one or two lines.
const cell = (main, sub) => `${main}${sub ? `<span class="sub">${sub}</span>` : ''}`;

/** Validates a proposal and derives the counts and unresolved items the brief reports. */
export function boardProposal(input) {
  const proposal = boardProposalSchema.parse(input);
  const current = proposal.decisions.filter(d => d.status !== 'superseded');
  const count = (items, key, value) => items.filter(item => item[key] === value).length;
  const total = proposal.cost && Math.round(proposal.cost.items.reduce((sum, item) => sum + item.monthly, 0) * 100) / 100;
  const unresolved = [
    ...current.filter(d => d.status === 'open').map(d => `Decision ${d.id} (${d.topic}) is open: ${d.decision}`),
    ...proposal.policy.filter(p => p.status !== 'satisfied by design').sort((a, b) => policyOrder.indexOf(a.status) - policyOrder.indexOf(b.status))
      .map(p => ({
        conflict: `The design conflicts with policy constraint "${p.constraint}" (${p.source}).`,
        'exception needed': `Policy constraint "${p.constraint}" (${p.source}) needs an exception.`,
        unknown: `It is unknown whether the design meets policy constraint "${p.constraint}" (${p.source}).`,
      })[p.status]),
    ...proposal.openQuestions.filter(q => q.blocking).map(q => `Blocking question${q.owner ? ` for ${q.owner}` : ''}: ${q.question}`),
    ...(proposal.cost?.monthlyBudget !== undefined && total > proposal.cost.monthlyBudget
      ? [`The estimated monthly cost of ${money(proposal.cost.currency, total)} exceeds the ${money(proposal.cost.currency, proposal.cost.monthlyBudget)} budget.`] : []),
  ];
  const readiness = {
    decisions: { total: current.length, confirmed: count(current, 'status', 'confirmed'), assumed: count(current, 'status', 'assumed'), fromEvidence: count(current, 'status', 'from-evidence'), open: count(current, 'status', 'open'), superseded: proposal.decisions.length - current.length },
    policy: { total: proposal.policy.length, ...Object.fromEntries(policyOrder.map(status => [status, count(proposal.policy, 'status', status)])) },
    risks: { total: proposal.risks.length, highImpact: count(proposal.risks, 'impact', 'high') },
    openQuestions: { total: proposal.openQuestions.length, blocking: proposal.openQuestions.filter(q => q.blocking).length },
    cost: proposal.cost ? { currency: proposal.cost.currency, monthlyEstimate: total, monthlyBudget: proposal.cost.monthlyBudget ?? null } : null,
    unresolved,
  };
  const contentHash = createHash('sha256').update(JSON.stringify(proposal)).digest('hex');
  return { proposal, readiness, contentHash };
}

const table = (caption, headings, rows, empty) => rows.length
  ? `<div class="panel"><table><caption>${caption}</caption><thead><tr>${headings.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  : `<p class="empty">${empty}</p>`;
const section = (id, title, body, count = '') => `<section id="${id}" aria-labelledby="${id}-heading"><h2 id="${id}-heading">${title}${count ? `<span class="count">${count}</span>` : ''}</h2>${body}</section>`;

/**
 * Standalone, script-free HTML brief for an Architecture Board: the ask, headline numbers and charts,
 * then compact tables with one supporting line per row. Status, impact and outcome are plain words.
 */
export function boardBrief(input) {
  const { proposal: p, readiness: r, contentHash } = boardProposal(input);
  const d = r.decisions; const pol = r.policy;
  const unmet = pol.total - pol['satisfied by design'];
  const format = amount => money(p.cost?.currency ?? '', amount);
  const decisions = p.decisions.filter(x => x.status !== 'superseded');
  const policy = [...p.policy].sort((a, b) => policyOrder.indexOf(a.status) - policyOrder.indexOf(b.status));
  const risks = [...p.risks].sort((a, b) => levels.indexOf(a.impact) - levels.indexOf(b.impact));
  const metadata = [['Prepared by', p.preparedBy], ['Date', p.preparedAt], ['Environment', p.environment], ['Scope', p.scope], ['Region', p.region]].filter(([, v]) => v);

  const attention = p.requestedOutcome === 'approve' && r.unresolved.length
    ? `<p class="attention">The team asks for approval, but ${plural(r.unresolved.length, 'item is', 'items are')} unresolved. Consider approval with conditions or a deferral.</p>` : '';
  const ask = `<section class="ask" aria-labelledby="ask-heading"><p class="kind" id="ask-heading">Decision requested</p><p>${escape(p.decisionRequested)}</p><p class="outcome">Requested outcome: <strong>${outcomes[p.requestedOutcome]}</strong></p>${attention}</section>`;

  const intake = p.requestedOutcome === 'guidance' && !p.cost && !p.policy.length && !p.risks.length &&
    !p.decisions.length && !p.conditions.length && !p.requirements.length && !p.architecture.components.length;
  if (intake) {
    const questions = p.openQuestions.map(q => {
      const owner = q.owner ? ` · ${escape(q.owner)}` : '';
      return `<li>${escape(q.question)}${owner}${q.blocking ? ' · Blocks approval' : ''}</li>`;
    }).join('');
    return page(`Azure onboarding · ${p.workload}`, `<header><div><p class="kind">Architecture Board / Azure onboarding</p>
      <h1>${escape(p.workload)}</h1></div><dl class="meta">${metadata.map(([k, v]) => `<div><dt>${k}</dt><dd>${escape(v)}</dd></div>`).join('')}</dl></header>
      <p class="lede">${escape(p.summary)}</p>${ask}
      ${section('design', 'Proposed approach', `<p>${escape(p.architecture.description)}</p>`)}
      ${questions ? section('questions', 'Questions for review', `<div class="panel"><ol class="plain">${questions}</ol></div>`) : ''}
      ${section('evidence', 'Evidence and gaps', `<p>No policy constraints were recorded. Policy coverage is unknown. No cost estimate was recorded. Risks still need review.</p>
        ${p.limitations.map(item => `<p>${escape(item)}</p>`).join('')}
        ${p.sources.length ? `<p class="note">Based on ${p.sources.map(escape).join(' · ')}</p>` : ''}`)}
      <footer class="page-footer">Prepared with CloudSkills · ${sourceLink}</footer>`);
  }

  const tiles = statTiles([
    ['Decisions', d.total, d.open ? `${d.open} open` : 'None open'],
    ['Policy constraints', pol.total, pol.total ? (unmet ? `${unmet} not satisfied` : 'All satisfied by design') : 'Coverage unknown'],
    ['Risks', r.risks.total, `${r.risks.highImpact} high impact`],
    ['Monthly cost', r.cost ? format(r.cost.monthlyEstimate) : 'None', r.cost ? (r.cost.monthlyBudget === null ? 'No budget recorded' : `Budget ${format(r.cost.monthlyBudget)}`) : 'No estimate recorded'],
    ['Open questions', r.openQuestions.total, `${r.openQuestions.blocking} blocking`],
  ]);
  const cost = p.cost
    ? budgetBar('Monthly cost estimate', p.cost.items.map(i => ({ label: i.item, value: i.monthly, note: i.notes })), p.cost.monthlyBudget, format, { wide: true, note: p.cost.basis })
    : '<figure class="chart wide"><figcaption>Monthly cost estimate</figcaption><p class="chart-empty">No cost estimate was recorded. Ask for a monthly estimate and its pricing basis before approval.</p></figure>';
  const charts = `<div class="charts">${[
    segmentedBar('Design decisions', Object.entries(decisionStatus).map(([status, label]) => ({ label, value: decisions.filter(x => x.status === status).length, tone: decisionTones[status] }))),
    segmentedBar('Policy constraints', ['satisfied by design', 'exception needed', 'conflict', 'unknown'].map(status => ({ label: policyStatus[status], value: pol[status], tone: policyTones[status] }))),
    riskGrid('Risks', p.risks),
    cost,
  ].join('')}</div>`;
  const costItems = p.cost && p.cost.items.length > 6
    ? `<details><summary>Cost items (${p.cost.items.length})</summary><table><caption>Estimated monthly cost by item</caption><thead><tr><th scope="col">Item</th><th scope="col" class="num">Monthly</th></tr></thead><tbody>${p.cost.items.map(i => `<tr><td>${cell(escape(i.item), escape(i.notes ?? ''))}</td><td class="num">${escape(format(i.monthly))}</td></tr>`).join('')}</tbody></table></details>` : '';

  const body = [
    r.unresolved.length ? section('resolve', 'For the board to resolve', `<div class="panel"><ol class="plain">${r.unresolved.map(u => `<li>${escape(u)}</li>`).join('')}</ol></div>`, plural(r.unresolved.length, 'item')) : '',
    p.conditions.length ? section('conditions', 'Proposed conditions', `<div class="panel"><ol class="plain">${p.conditions.map(c => `<li>${escape(c)}</li>`).join('')}</ol></div>`) : '',
    section('requirements', 'Requirements', table('Requirements', ['Topic', 'Requirement', 'Source'], p.requirements.map(q => [escape(q.topic), escape(q.requirement), escape(q.source ?? 'Not recorded')]), 'No requirements were recorded.')),
    section('architecture', 'Architecture', `<p class="section-text">${escape(p.architecture.description)}</p>${table('Components', ['Component', 'Purpose', 'Provisioning'], p.architecture.components.map(c => [cell(escape(c.name), c.reference ? `<code>${escape(c.reference)}</code>` : ''), escape(firstSentence(c.purpose)), provisioning[c.provisioning]]), 'No components were listed.')}`),
    section('decisions', 'Decisions', `${table('Current decisions', ['ID', 'Topic', 'Decision', 'Status'], decisions.map(x => [id(x.id), escape(x.topic), cell(escape(x.decision), escape([x.rationale && firstSentence(x.rationale), x.alternatives && `Not chosen: ${firstSentence(x.alternatives)}`].filter(Boolean).join(' '))), decisionStatus[x.status]]), 'No design decisions were recorded.')}${d.superseded ? `<p class="note">${plural(d.superseded, 'superseded decision is', 'superseded decisions are')} omitted. See the decision log for history.</p>` : ''}`, plural(d.total, 'decision')),
    section('policy', 'Policy', `${table('Policy constraints', ['Constraint', 'Source', 'Effect', 'Status'], policy.map(x => [cell(escape(x.constraint), escape(x.notes ?? '')), escape(x.source), escape(x.effect ?? ''), policyStatus[x.status]]), 'No policy constraints were recorded. Policy coverage is unknown.')}<p class="note">Satisfied by design means the recorded design meets the constraint. Azure Policy has not evaluated it yet.</p>`, plural(pol.total, 'constraint')),
    section('risks', 'Risks', table('Risks by impact', ['ID', 'Risk', 'Impact', 'Likelihood', 'Owner'], risks.map(x => [id(x.id), cell(escape(x.risk), `Mitigation: ${escape(firstSentence(x.mitigation))}`), capital(x.impact), x.likelihood ? capital(x.likelihood) : 'Not assessed', escape(x.owner ?? 'Not assigned')]), 'No risks were recorded.'), plural(r.risks.total, 'risk')),
    section('questions', 'Open questions', table('Open questions', ['Question', 'Owner', 'Blocks approval'], p.openQuestions.map(q => [escape(q.question), escape(q.owner ?? 'Not assigned'), q.blocking ? 'Yes' : 'No']), 'No open questions were recorded.'), plural(r.openQuestions.total, 'question')),
    `<section id="sources" aria-label="Sources and limitations">${costItems}<details><summary>Sources and limitations</summary><ul>${[...p.sources.map(s => `Source <code>${escape(s)}</code>`), ...(p.sources.length ? [] : ['No source documents were listed.']), ...p.limitations.map(escape), 'This brief summarizes the team’s proposal and recorded evidence. It is not an approval. The board records its decision separately.'].map(l => `<li>${l}</li>`).join('')}</ul><p>Proposal SHA-256 <code>${contentHash}</code>.</p></details></section>`,
  ].join('');

  return page(`Architecture Board brief: ${p.workload}`, `<header><div><p class="kind">Architecture Board brief</p><h1>${escape(p.workload)}</h1></div>${metadata.length ? `<dl class="meta">${metadata.map(([k, v]) => `<div><dt>${k}</dt><dd>${escape(v)}</dd></div>`).join('')}</dl>` : ''}</header>
<p class="lede">${escape(p.summary)}</p>${ask}${tiles}${charts}${body}<footer class="page-footer">Prepared with CloudSkills from the recorded design: ${sourceLink}. Not an approval.</footer>`);
}

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const css = readFileSync(new URL('./board.css', import.meta.url), 'utf8');
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const text = (max = 2000) => z.string().trim().min(1).max(max);
const optional = (max = 2000) => z.string().trim().max(max).optional();
const level = z.enum(['high', 'medium', 'low']);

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
const decisionStatus = { confirmed: 'Confirmed by the team', assumed: 'Assumed (recommendation accepted)', 'from-evidence': 'Decided by evidence', open: 'Open' };
const policyStatus = { conflict: 'Conflict', 'exception needed': 'Exception needed', unknown: 'Unknown', 'satisfied by design': 'Satisfied by design' };
const provisioning = { new: 'New', reused: 'Reuses existing', changed: 'Changes existing' };
const policyOrder = Object.keys(policyStatus);
const levels = ['high', 'medium', 'low'];
const capital = value => value.charAt(0).toUpperCase() + value.slice(1);
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const money = (currency, amount) => `${currency} ${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const list = parts => parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
// Name only the non-zero parts of a breakdown, so "3 satisfied by design and 1 unknown" rather than a run of zeros.
const breakdown = parts => list(parts.filter(([count]) => count).map(([count, label]) => `${count} ${label}`));
const id = value => `<span class="id">${escape(value)}</span>`;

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
  ? `<table><caption>${caption}</caption><thead><tr>${headings.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  : `<p class="empty">${empty}</p>`;
const section = (id, title, body) => `<section id="${id}" aria-labelledby="${id}-heading"><h2 id="${id}-heading">${title}</h2>${body}</section>`;

/**
 * Standalone, script-free HTML brief for an Architecture Board.
 * Status, impact and outcome are written as plain words. Do not add badges, pills or chips.
 */
export function boardBrief(input) {
  const { proposal: p, readiness: r, contentHash } = boardProposal(input);
  const d = r.decisions; const pol = r.policy;
  const glance = [
    d.total ? `${plural(d.total, 'design decision')}: ${breakdown([[d.confirmed, 'confirmed'], [d.assumed, 'assumed from recommendations'], [d.fromEvidence, 'decided by evidence'], [d.open, 'open']])}.` : 'No design decisions were recorded.',
    pol.total ? `${plural(pol.total, 'policy constraint')}: ${breakdown([[pol['satisfied by design'], 'satisfied by design'], [pol['exception needed'], 'needing an exception'], [pol.conflict, 'in conflict'], [pol.unknown, 'unknown']])}.` : 'No policy constraints were recorded.',
    `${plural(r.risks.total, 'risk')} recorded, ${r.risks.highImpact} with high impact.`,
    r.cost ? `Estimated monthly cost ${money(r.cost.currency, r.cost.monthlyEstimate)}${r.cost.monthlyBudget === null ? '. No budget was recorded.' : r.cost.monthlyEstimate > r.cost.monthlyBudget ? `, which exceeds the ${money(r.cost.currency, r.cost.monthlyBudget)} budget.` : `, within the ${money(r.cost.currency, r.cost.monthlyBudget)} budget.`}` : 'No cost estimate was recorded.',
    `${plural(r.openQuestions.total, 'open question')}, ${r.openQuestions.blocking} blocking approval.`,
  ];
  const attention = p.requestedOutcome === 'approve' && r.unresolved.length
    ? `<p class="attention">The team asks for approval, but ${plural(r.unresolved.length, 'item is', 'items are')} unresolved. The board may prefer approval with conditions or a deferral.</p>` : '';
  const metadata = [['Prepared by', p.preparedBy], ['Date', p.preparedAt], ['Environment', p.environment], ['Scope', p.scope], ['Region', p.region]].filter(([, v]) => v);
  const decisions = p.decisions.filter(x => x.status !== 'superseded');
  const policy = [...p.policy].sort((a, b) => policyOrder.indexOf(a.status) - policyOrder.indexOf(b.status));
  const risks = [...p.risks].sort((a, b) => levels.indexOf(a.impact) - levels.indexOf(b.impact));
  const cost = p.cost ? `<p>${escape(p.cost.basis)}</p>${table('Estimated monthly cost by item', ['Item', 'Monthly cost', 'Notes'], [
    ...p.cost.items.map(i => [escape(i.item), escape(money(p.cost.currency, i.monthly)), escape(i.notes ?? '')]),
    ['Total', escape(money(p.cost.currency, r.cost.monthlyEstimate)), escape(r.cost.monthlyBudget === null ? 'No budget recorded' : `Budget ${money(p.cost.currency, r.cost.monthlyBudget)}`)],
  ], '')}` : '<p class="empty">No cost estimate was recorded. Ask the team for a monthly estimate and its pricing basis before approval.</p>';
  const body = [
    section('decision', 'Decision requested', `<p>${escape(p.decisionRequested)}</p><p><strong>Requested outcome:</strong> ${outcomes[p.requestedOutcome]}.</p>${attention}${p.conditions.length ? `<h3>Proposed conditions</h3><ol>${p.conditions.map(c => `<li>${escape(c)}</li>`).join('')}</ol>` : ''}`),
    section('summary', 'Summary', `<p>${escape(p.summary)}</p><ul>${glance.map(g => `<li>${escape(g)}</li>`).join('')}</ul>`),
    r.unresolved.length ? section('resolve', 'Items for the board to resolve', `<ul>${r.unresolved.map(u => `<li>${escape(u)}</li>`).join('')}</ul>`) : '',
    section('requirements', 'Workload requirements', table('Requirements', ['Topic', 'Requirement', 'Source'], p.requirements.map(q => [escape(q.topic), escape(q.requirement), escape(q.source ?? 'Not recorded')]), 'No requirements were recorded.')),
    section('architecture', 'Proposed architecture', `<p>${escape(p.architecture.description)}</p>${table('Components', ['Component', 'Purpose', 'Provisioning', 'Reference'], p.architecture.components.map(c => [escape(c.name), escape(c.purpose), provisioning[c.provisioning], c.reference ? `<code>${escape(c.reference)}</code>` : '']), 'No components were listed.')}`),
    section('decisions', 'Design decisions', `${table('Current decisions', ['ID', 'Topic', 'Decision', 'Status', 'Rationale and alternatives'], decisions.map(x => [id(x.id), escape(x.topic), escape(x.decision), decisionStatus[x.status], escape([x.rationale, x.alternatives && `Alternatives considered: ${x.alternatives}`].filter(Boolean).join(' '))]), 'No design decisions were recorded.')}${d.superseded ? `<p class="note">${plural(d.superseded, 'superseded decision is', 'superseded decisions are')} omitted. See the decision log for history.</p>` : ''}`),
    section('policy', 'Policy and compliance', `${table('Policy constraints', ['Constraint', 'Source', 'Effect', 'Status', 'Notes'], policy.map(x => [escape(x.constraint), escape(x.source), escape(x.effect ?? ''), policyStatus[x.status], escape(x.notes ?? '')]), 'No policy constraints were recorded. Policy coverage is unknown.')}<p class="note">A design that satisfies recorded constraints has not been evaluated by Azure Policy. Confirm with a reviewed deployment plan.</p>`),
    section('risks', 'Risks', table('Risks by impact', ['ID', 'Risk', 'Impact', 'Likelihood', 'Mitigation', 'Owner'], risks.map(x => [id(x.id), escape(x.risk), capital(x.impact), x.likelihood ? capital(x.likelihood) : 'Not assessed', escape(x.mitigation), escape(x.owner ?? 'Not assigned')]), 'No risks were recorded.')),
    section('cost', 'Cost estimate', cost),
    section('questions', 'Open questions', table('Open questions', ['Question', 'Owner', 'Blocks approval'], p.openQuestions.map(q => [escape(q.question), escape(q.owner ?? 'Not assigned'), q.blocking ? 'Yes' : 'No']), 'No open questions were recorded.')),
    section('sources', 'Sources and limitations', `${p.sources.length ? `<h3>Sources</h3><ul>${p.sources.map(s => `<li><code>${escape(s)}</code></li>`).join('')}</ul>` : '<p class="empty">No source documents were listed.</p>'}<h3>Limitations</h3><ul>${[...p.limitations, 'This brief summarizes the team’s proposal and recorded evidence. It is not an approval. The board records its decision separately.'].map(l => `<li>${escape(l)}</li>`).join('')}</ul>`),
  ].join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><title>Architecture Board brief: ${escape(p.workload)}</title><style>${css}</style></head><body><main>
<header><p class="kind">Architecture Board brief</p><h1>${escape(p.workload)}</h1>${metadata.length ? `<dl class="metadata">${metadata.map(([k, v]) => `<div><dt>${k}</dt><dd>${escape(v)}</dd></div>`).join('')}</dl>` : ''}</header>
${body}<footer class="page-footer">Prepared with CloudSkills from the recorded design. Proposal SHA-256 <code>${contentHash}</code>.</footer></main></body></html>`;
}

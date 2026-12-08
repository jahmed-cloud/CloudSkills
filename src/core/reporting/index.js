import { readFileSync } from 'node:fs';
import { z } from 'zod';

const css = readFileSync(new URL('./report.css', import.meta.url), 'utf8');
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const reportSchema = z.object({
  schemaVersion: z.literal('1.0'), provider: z.string().optional(), category: z.string(), source: z.string(), collectedAt: z.string().nullable(),
  snapshotHash: z.string(), resourceCount: z.number().int().nonnegative(),
  summary: z.object({ pass: z.number(), fail: z.number(), unknown: z.number(), evaluated: z.number(), total: z.number(), observedPassPercentage: z.number().nullable() }),
  findings: z.array(z.object({ id: z.string(), control: z.string(), resourceId: z.string(), resourceName: z.string(), category: z.string(), severity: z.string(), status: z.enum(['pass', 'fail', 'unknown']), title: z.string(), evidence: z.object({ path: z.string(), expected: z.unknown(), actual: z.unknown() }), recommendation: z.string(), source: z.string() })),
  limitations: z.array(z.string()),
});

/** @param {import('../interfaces/index.ts').ICloudReport} input */
function validated(input) {
  const report = reportSchema.parse(input);
  const counts = { pass: 0, fail: 0, unknown: 0 };
  for (const f of report.findings) counts[f.status]++;
  const evaluated = counts.pass + counts.fail;
  return { ...report, summary: { ...counts, total: report.findings.length, evaluated, observedPassPercentage: evaluated ? Math.round(100 * counts.pass / evaluated) : null } };
}
/** @param {import('../interfaces/index.ts').ICloudReport} input */
export function jsonReport(input) { return JSON.stringify(validated(input), null, 2); }
const value = input => escape(input === undefined || input === null ? 'Not observed' : typeof input === 'string' ? input : JSON.stringify(input));
const sourceLink = source => {
  try { const url = new URL(source); if (url.protocol === 'https:' || url.protocol === 'http:') return `<a href="${escape(url.href)}" rel="noreferrer noopener">Control reference ↗</a>`; } catch {}
  return escape(source);
};
const statusText = { fail: 'Failed check', unknown: 'Needs more evidence', pass: 'Passed check' };
const providerNames = { azure: 'Azure', aws: 'AWS', gcp: 'Google Cloud' };
const sentence = value => { const text = String(value ?? ''); return text.charAt(0).toUpperCase() + text.slice(1); };
// Reports state status, severity and identifiers in plain text. Do not add badges, pills or chips.
function findingCard(f, index) {
  return `<article class="finding ${f.status}" id="finding-${index}"><h3>${escape(f.title)}</h3><p class="finding-meta">${statusText[f.status]}, ${escape(f.severity)} severity. Resource ${escape(f.resourceName)}.</p><details class="resource-id"><summary>Resource identifier</summary><code>${escape(f.resourceId)}</code></details>
<dl class="evidence"><div><dt>Property</dt><dd><code>${escape(f.evidence.path)}</code></dd></div><div><dt>Expected</dt><dd><code>${value(f.evidence.expected)}</code></dd></div><div><dt>Observed</dt><dd><code>${value(f.evidence.actual)}</code></dd></div></dl>
<div class="recommendation"><h4>Recommended action</h4><p>${escape(f.recommendation)}</p></div><footer>Control ${escape(f.control)}. ${sourceLink(f.source)}</footer></article>`;
}
/** Standalone, script-free HTML. No SDK types, network assets or provider-specific rules. */
/** @param {import('../interfaces/index.ts').ICloudReport} input */
export function htmlReport(input) {
  const report = validated(input); const s = report.summary;
  const priorities = { critical: 0, high: 1, medium: 2, low: 3 };
  const sections = [['fail', 'Findings to address', 'Observed settings that differ from the selected controls.'], ['unknown', 'Evidence to collect', 'These checks need more information before a conclusion can be reached.'], ['pass', 'Passing checks', 'Observed settings that meet the selected controls.']];
  const groups = sections.map(([status, title, description]) => {
    const items = report.findings.filter(f => f.status === status).sort((a, b) => (priorities[a.severity] ?? 4) - (priorities[b.severity] ?? 4) || a.resourceName.localeCompare(b.resourceName));
    const count = `${items.length} ${items.length === 1 ? 'check' : 'checks'}`;
    return `<section id="${status}" aria-labelledby="${status}-heading"><h2 id="${status}-heading">${title}</h2><p class="section-intro">${description} ${count}.</p>${items.length ? `<details class="findings-group" ${status === 'pass' ? '' : 'open'}><summary>Show ${count}</summary><div class="findings-grid">${items.map((f, i) => findingCard(f, `${status}-${i}`)).join('')}</div></details>` : '<p class="empty">No checks in this category.</p>'}</section>`;
  }).join('');
  const rate = s.observedPassPercentage === null ? 'N/A' : `${s.observedPassPercentage}%`;
  const provider = report.provider ? providerNames[report.provider] ?? report.provider : 'Not specified';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><title>CloudSkills — Architecture Review</title><style>${css}</style></head><body>
<a class="skip-link" href="#main">Skip to report</a><div class="layout"><aside class="sidebar"><a class="brand" href="#overview"><span class="brand-mark" aria-hidden="true">C</span>CloudSkills</a><p class="sidebar-caption">Architecture review</p><nav aria-label="Report sections"><a href="#overview">Overview</a><a href="#fail">Findings (${s.fail})</a><a href="#unknown">Evidence gaps (${s.unknown})</a><a href="#pass">Passing checks (${s.pass})</a><a href="#coverage">Scope and provenance</a></nav><p class="sidebar-note">Read-only assessment. Conclusions are based on collected evidence.</p></aside>
<main id="main"><header id="overview"><h1>Architecture review</h1><p class="lede">Configuration findings, the evidence behind them and practical next steps.</p><dl class="metadata"><div><dt>Provider</dt><dd>${escape(provider)}</dd></div><div><dt>Scope</dt><dd>${escape(sentence(report.category))}</dd></div><div><dt>Source</dt><dd>${escape(sentence(report.source))}</dd></div><div><dt>Collected</dt><dd>${escape(report.collectedAt || 'Not supplied')}</dd></div></dl></header>
<section class="metrics" aria-label="Assessment summary">${[['Resources reviewed', report.resourceCount, 'neutral'], ['Failed checks', s.fail, 'fail'], ['Checks needing evidence', s.unknown, 'unknown'], ['Pass rate of evaluated checks', rate, 'pass']].map(([title, count, status]) => `<div class="metric ${status}"><span>${title}</span><strong>${escape(count)}</strong></div>`).join('')}</section>
<p class="coverage-strip">${s.evaluated} of ${s.total} checks had enough evidence to evaluate: ${s.pass} passed and ${s.fail} failed. ${s.unknown} ${s.unknown === 1 ? 'needs' : 'need'} more evidence.</p><p class="method-note">The pass rate covers evaluated checks only. It is not an overall security or compliance score.${s.total === 0 ? ' No applicable checks were found. This does not establish compliance.' : ''}</p>
${groups}<section id="coverage" aria-labelledby="coverage-heading"><h2 id="coverage-heading">Scope and provenance</h2><ul class="limitations">${report.limitations.map(v => `<li>${escape(v)}</li>`).join('')}</ul><p class="provenance">Snapshot SHA-256 <code>${escape(report.snapshotHash)}</code>. Report schema ${escape(report.schemaVersion)}.</p></section><footer class="page-footer">CloudSkills read-only cloud architecture evidence</footer></main></div></body></html>`;
}

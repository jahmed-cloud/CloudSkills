import { z } from 'zod';
import { barList, escape, firstSentence, page, segmentedBar, severityGlyph, sourceLink, splitList, statTiles } from './charts.js';

export const reportSchema = z.object({
  schemaVersion: z.literal('1.0'), provider: z.string().optional(), category: z.string(), source: z.string(), collectedAt: z.string().nullable(),
  snapshotHash: z.string(), resourceCount: z.number().int().nonnegative(),
  summary: z.object({ pass: z.number(), fail: z.number(), unknown: z.number(), evaluated: z.number(), total: z.number(), observedPassPercentage: z.number().nullable() }),
  findings: z.array(z.object({ id: z.string(), control: z.string(), resourceId: z.string(), resourceName: z.string(), category: z.string(), severity: z.string(), status: z.enum(['pass', 'fail', 'unknown']), title: z.string(), evidence: z.object({ path: z.string(), expected: z.unknown(), actual: z.unknown(), operator: z.enum(['in', 'notEquals']).optional() }), recommendation: z.string(), source: z.string() })),
  limitations: z.array(z.string()),
  resourceTypes: z.array(z.object({ type: z.string(), service: z.string().optional(), resources: z.number().int().nonnegative(), checked: z.boolean() })).optional(),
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

const providerNames = { azure: 'Azure', aws: 'AWS', gcp: 'Google Cloud' };
const severities = ['critical', 'high', 'medium', 'low'];
const statusParts = [['pass', 'Passed', 'good'], ['fail', 'Failed', 'critical'], ['unknown', 'Needs evidence', 'unknown']];
const capital = value => { const text = String(value ?? ''); return text.charAt(0).toUpperCase() + text.slice(1); };
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const shown = value => (value === undefined || value === null ? null : typeof value === 'string' ? value : JSON.stringify(value));
// Values print as code; a description such as "no inbound SSH or RDP allow rule from any source" prints as text.
const val = text => (/\s/.test(text) ? escape(text) : `<code>${escape(text)}</code>`);
// "a, b or c" for the accepted values of a check; "a, b and c" for the items a resource lists.
const series = (values, word) => (values.length < 2 ? values.join('') : `${values.slice(0, -1).join(', ')} ${word} ${values.at(-1)}`);
const either = values => series(values, 'or');
const date = value => (value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : value);

/** Findings for the same control and status, so one row covers every resource it applies to. */
function grouped(findings) {
  const groups = new Map();
  for (const f of findings) {
    const key = JSON.stringify([f.status, f.control, f.title, f.evidence.path]);
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const rank = severity => (severities.includes(severity) ? severities.indexOf(severity) : severities.length);
  return [...groups.values()].sort((a, b) => rank(a[0].severity) - rank(b[0].severity) || b.length - a.length || a[0].title.localeCompare(b[0].title));
}

const controlLink = f => {
  try { const url = new URL(f.source); if (url.protocol === 'https:' || url.protocol === 'http:') return `<a href="${escape(url.href)}" rel="noreferrer noopener">${escape(f.control)}</a>`; } catch {}
  return `<span title="${escape(f.source)}">${escape(f.control)}</span>`;
};

function resources(group) {
  const names = [...new Set(group.map(f => f.resourceName))].sort((a, b) => a.localeCompare(b));
  const text = names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  return `<span title="${escape(group.map(f => f.resourceId).join(', '))}">${escape(text)}</span>`;
}

/** What the control expects, in words: one value, any of several, or anything but one value. */
function wanted({ expected, operator }) {
  if (operator === 'notEquals') return `expected anything but ${val(shown(expected) ?? 'null')}`;
  if (Array.isArray(expected)) return `expected ${either(expected.map(value => val(shown(value) ?? 'null')))}`;
  return `expected ${val(shown(expected) ?? 'a value')}`;
}

/** One line: the property, what was observed and what the control expects. */
function evidence(group) {
  const { status, evidence: { path } } = group[0];
  const where = group.length > 1 ? ` on ${group.length} resources` : '';
  const want = wanted(group[0].evidence);
  const actuals = [...new Set(group.map(f => shown(f.evidence.actual)))];
  const list = group[0].evidence.actual;
  // A list, such as the rules or subnets at fault, names its items rather than printing JSON.
  if (actuals.length === 1 && Array.isArray(list) && list.length) return `<code>${escape(path)}</code> includes ${series(list.map(item => val(shown(item) ?? 'null')), 'and')}${where}, ${want}`;
  if (actuals.length > 1) return `<code>${escape(path)}</code> differs${where}, ${want}`;
  if (actuals[0] === null) return `<code>${escape(path)}</code> ${status === 'unknown' ? 'was not returned' : 'is not set'}${where}, ${want}`;
  return `<code>${escape(path)}</code> is ${val(actuals[0])}${where}, ${want}`;
}

function row(group) {
  const f = group[0];
  return `<article class="item"><div class="item-sev">${severityGlyph(f.severity)}${escape(capital(f.severity))}</div><div><div class="item-head"><h3>${escape(f.title)}</h3><span class="item-where">${resources(group)} · ${controlLink(f)}</span></div>
<p class="line"><span class="line-label">Evidence</span><span>${evidence(group)}</span></p><p class="line"><span class="line-label">Suggestion</span><span>${escape(firstSentence(f.recommendation))}</span></p></div></article>`;
}

function section(id, title, count, groups, empty) {
  return `<section id="${id}" aria-labelledby="${id}-heading"><h2 id="${id}-heading">${title}<span class="count">${count}</span></h2>${groups.length ? `<div class="panel">${groups.map(row).join('')}</div>` : `<p class="empty">${empty}</p>`}</section>`;
}

/**
 * Standalone, script-free HTML: headline numbers, charts, then one row per failed control with
 * one line of evidence and one line of suggestion. Status and severity are words beside each mark.
 * @param {import('../interfaces/index.ts').ICloudReport} input
 */
export function htmlReport(input) {
  const report = validated(input); const s = report.summary;
  const of = status => report.findings.filter(f => f.status === status);
  const failed = grouped(of('fail')); const unknown = grouped(of('unknown')); const passed = grouped(of('pass'));
  const provider = report.provider ? providerNames[report.provider] ?? report.provider : 'Not specified';
  const meta = [['Provider', provider], ['Scope', capital(report.category)], ['Source', capital(report.source)], ['Collected', date(report.collectedAt) || 'Not supplied']];

  const types = report.resourceTypes ?? [];
  const unchecked = types.filter(t => !t.checked);
  const count = list => list.reduce((sum, t) => sum + t.resources, 0);
  const tiles = statTiles([
    ['Resources', report.resourceCount, types.length ? `${count(types) - count(unchecked)} with service checks` : ''],
    ['Failed checks', s.fail, `${plural(failed.length, 'control')}`],
    ['Need evidence', s.unknown],
    ['Pass rate', s.observedPassPercentage === null ? 'N/A' : `${s.observedPassPercentage}%`, `Of ${plural(s.evaluated, 'evaluated check')}`],
  ]);
  const areas = [...new Set(report.findings.map(f => f.category))].map(category => {
    const items = report.findings.filter(f => f.category === category);
    const n = status => items.filter(f => f.status === status).length;
    return { label: capital(category), fail: n('fail'), parts: statusParts.map(([status, label, tone]) => ({ label, value: n(status), tone })), figure: `${n('fail')} of ${items.length} failed` };
  }).sort((a, b) => b.fail - a.fail || a.label.localeCompare(b.label));
  const charts = report.findings.length ? `<div class="charts charts-2">${[
    segmentedBar('Check results', statusParts.map(([status, label, tone]) => ({ label, value: s[status], tone })), { wide: true }),
    barList('Failed checks by severity', severities.map((severity, i) => ({ label: capital(severity), value: of('fail').filter(f => f.severity === severity).length, tone: ['critical', 'serious', 'warning', 'other'][i] }))),
    splitList('Checks by area', areas, statusParts.map(([, label, tone]) => [label, tone])),
    types.length ? segmentedBar('Resources with service checks', [{ label: 'Checked', value: count(types) - count(unchecked), tone: 'blue-2' }, { label: 'Not checked', value: count(unchecked), tone: 'other' }], { wide: true }) : '',
  ].join('')}</div>` : '<p class="empty">No applicable checks were found. This does not establish compliance.</p>';

  const notChecked = unchecked.length ? `<section id="not-checked" aria-labelledby="not-checked-heading"><h2 id="not-checked-heading">Not checked<span class="count">${plural(unchecked.length, 'resource type')}, ${plural(count(unchecked), 'resource')}</span></h2><p class="section-text">No service check in this review covers these types, so their settings were not reviewed.</p><div class="panel"><table><caption>Resource types without service checks</caption><thead><tr><th scope="col">Service</th><th scope="col">Resource type</th><th scope="col" class="num">Resources</th></tr></thead><tbody>${unchecked.map(t => `<tr><td>${escape(t.service ?? '')}</td><td><code>${escape(t.type)}</code></td><td class="num">${t.resources}</td></tr>`).join('')}</tbody></table></div></section>` : '';
  const passedTable = passed.length ? `<details><summary>Passed checks (${s.pass})</summary><table><caption>Passed checks by control</caption><thead><tr><th scope="col">Check</th><th scope="col">Control</th><th scope="col" class="num">Resources</th></tr></thead><tbody>${passed.map(g => `<tr><td>${escape(g[0].title)}</td><td>${controlLink(g[0])}</td><td class="num">${g.length}</td></tr>`).join('')}</tbody></table></details>` : '';
  const limits = `<details><summary>Scope and limits</summary><ul>${['The pass rate covers evaluated checks only. It is not a security or compliance score.', ...report.limitations].map(l => `<li>${escape(l)}</li>`).join('')}</ul><p>Snapshot SHA-256 <code>${escape(report.snapshotHash)}</code>. Report schema ${escape(report.schemaVersion)}.</p></details>`;

  return page('CloudSkills architecture review', `<header><div><p class="kind">CloudSkills</p><h1>Architecture review</h1></div><dl class="meta">${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${escape(v)}</dd></div>`).join('')}</dl></header>
${tiles}${charts}
${section('fix', 'Fix first', plural(s.fail, 'failed check'), failed, 'No failed checks.')}
${unknown.length ? section('evidence', 'Collect evidence', plural(s.unknown, 'check'), unknown, '') : ''}
${notChecked}
<section id="more" aria-label="Passed checks, scope and limits">${passedTable}${limits}</section>
<footer class="page-footer">Generated by CloudSkills: ${sourceLink}. Read-only review. Conclusions rest on the collected evidence only.</footer>`);
}

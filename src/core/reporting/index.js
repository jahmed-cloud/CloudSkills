import { z } from 'zod';
import { barList, escape, firstSentence, page, segmentedBar, severityGlyph, sourceLink, splitList, statTiles } from './charts.js';
import { isTag, overview, plural, series, shown, wanted } from './words.js';

export const reportSchema = z.object({
  schemaVersion: z.literal('1.0'), provider: z.string().optional(), category: z.string(), source: z.string(), collectedAt: z.string().nullable(),
  snapshotHash: z.string(), resourceCount: z.number().int().nonnegative(),
  summary: z.object({ pass: z.number(), fail: z.number(), unknown: z.number(), evaluated: z.number(), total: z.number(), observedPassPercentage: z.number().nullable() }),
  findings: z.array(z.object({ id: z.string(), control: z.string(), resourceId: z.string(), resourceName: z.string(), category: z.string(), severity: z.string(), status: z.enum(['pass', 'fail', 'unknown']), title: z.string(), evidence: z.object({ path: z.string(), expected: z.unknown(), actual: z.unknown(), operator: z.enum(['in', 'notEquals']).optional() }), recommendation: z.string(), source: z.string(),
    problem: z.string().optional(), impact: z.string().optional(), note: z.string().optional(), service: z.string().optional() })),
  limitations: z.array(z.string()),
  resourceTypes: z.array(z.object({ type: z.string(), service: z.string().optional(), resources: z.number().int().nonnegative(), checked: z.boolean() })).optional(),
  unreviewedSettings: z.array(z.object({ type: z.string(), service: z.string().optional(), path: z.string(), resources: z.number().int().nonnegative(), values: z.array(z.union([z.string(), z.boolean()])).optional() })).optional(),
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
const statusParts = [['pass', 'Already fine', 'good'], ['fail', 'Needs fixing', 'critical'], ['unknown', 'Could not confirm', 'unknown']];
const capital = value => { const text = String(value ?? ''); return text.charAt(0).toUpperCase() + text.slice(1); };
// Values print as code; a description such as "no inbound SSH or RDP allow rule from any source" prints as text.
const val = text => (/\s/.test(text) ? escape(text) : `<code>${escape(text)}</code>`);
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
  const services = new Set(group.map(f => f.service));
  const service = services.size === 1 && group[0].service ? `${group[0].service} ` : '';
  return `<span title="${escape(group.map(f => f.resourceId).join(', '))}">${escape(service + text)}</span>`;
}

/** One line of proof: the property, the value seen and what it should be. */
function evidence(group) {
  const { status, evidence: { path } } = group[0];
  const where = group.length > 1 ? ` on ${group.length} resources` : '';
  const want = wanted(group[0].evidence, val, escape);
  const actuals = [...new Set(group.map(f => shown(f.evidence.actual)))];
  const list = group[0].evidence.actual;
  // A list, such as the rules or subnets at fault, names its items rather than printing JSON.
  if (actuals.length === 1 && Array.isArray(list) && list.length) return `<code>${escape(path)}</code> includes ${series(list.map(item => val(shown(item) ?? 'null')), 'and')}${where}, ${want}`;
  if (actuals.length > 1) return `<code>${escape(path)}</code> differs${where}, ${want}`;
  if (actuals[0] === null) return `<code>${escape(path)}</code> ${status === 'unknown' ? 'was not returned' : 'is not set'}${where}, ${want}`;
  return `<code>${escape(path)}</code> is ${val(actuals[0])}${where}, ${want}`;
}

const line = (label, html) => `<p class="line"><span class="line-label">${label}</span><span>${html}</span></p>`;

/** One problem in words: what is wrong, why it matters and what to do, with the setting as proof. */
function row(group) {
  const f = group[0]; const action = firstSentence(f.recommendation);
  const lines = [
    f.impact && line('Why it matters', escape(f.impact)),
    f.note && line('Good to know', escape(f.note)),
    line('What to do', escape(f.status === 'unknown' ? `Look up the current value first. If it is not right: ${action}` : action)),
    line('Setting', evidence(group)),
  ];
  return `<article class="item"><div class="item-sev">${severityGlyph(f.severity)}${escape(capital(f.severity))}</div><div><div class="item-head"><h3>${escape(f.problem ?? f.title)}</h3><span class="item-where">${resources(group)} · ${controlLink(f)}</span></div>
${lines.filter(Boolean).join('')}</div></article>`;
}

function section(id, title, count, groups, empty) {
  return `<section id="${id}" aria-labelledby="${id}-heading"><h2 id="${id}-heading">${title}<span class="count">${count}</span></h2>${groups.length ? `<div class="panel">${groups.map(row).join('')}</div>` : `<p class="empty">${empty}</p>`}</section>`;
}

/**
 * Standalone, script-free HTML: the result in plain sentences, headline numbers and charts, then one row
 * per problem saying what is wrong, why it matters and what to do. Severity is a word beside each mark.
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
  const tags = of('fail').filter(isTag).length;
  const tiles = statTiles([
    ['Resources', report.resourceCount, types.length ? `${count(types) - count(unchecked)} with service checks` : ''],
    ['Needs fixing', s.fail, tags ? `${plural(s.fail - tags, 'setting')}, ${plural(tags, 'missing tag')}` : s.fail ? plural(failed.length, 'different problem') : ''],
    ['Could not confirm', s.unknown],
    ['Already fine', s.pass, s.observedPassPercentage === null ? '' : `${s.observedPassPercentage}% of the settings read`],
  ]);
  const areas = [...new Set(report.findings.map(f => f.category))].map(category => {
    const items = report.findings.filter(f => f.category === category);
    const n = status => items.filter(f => f.status === status).length;
    return { label: capital(category), fail: n('fail'), parts: statusParts.map(([status, label, tone]) => ({ label, value: n(status), tone })), figure: `${n('fail')} of ${items.length} to fix` };
  }).sort((a, b) => b.fail - a.fail || a.label.localeCompare(b.label));
  const charts = report.findings.length ? `<div class="charts charts-2">${[
    segmentedBar('Results', statusParts.map(([status, label, tone]) => ({ label, value: s[status], tone })), { wide: true }),
    barList('Needs fixing, by severity', severities.map((severity, i) => ({ label: capital(severity), value: of('fail').filter(f => f.severity === severity).length, tone: ['critical', 'serious', 'warning', 'other'][i] }))),
    splitList('Results by area', areas, statusParts.map(([, label, tone]) => [label, tone])),
    types.length ? segmentedBar('Resources with service checks', [{ label: 'Checked', value: count(types) - count(unchecked), tone: 'blue-2' }, { label: 'Not checked', value: count(unchecked), tone: 'other' }], { wide: true }) : '',
  ].join('')}</div>` : '<p class="empty">No applicable checks were found. This does not establish compliance.</p>';

  const notChecked = unchecked.length ? `<section id="not-checked" aria-labelledby="not-checked-heading"><h2 id="not-checked-heading">Not checked<span class="count">${plural(unchecked.length, 'resource type')}, ${plural(count(unchecked), 'resource')}</span></h2><p class="section-text">No service check in this review covers these types, so their settings were not reviewed.</p><div class="panel"><table><caption>Resource types without service checks</caption><thead><tr><th scope="col">Service</th><th scope="col">Resource type</th><th scope="col" class="num">Resources</th></tr></thead><tbody>${unchecked.map(t => `<tr><td>${escape(t.service ?? '')}</td><td><code>${escape(t.type)}</code></td><td class="num">${t.resources}</td></tr>`).join('')}</tbody></table></div></section>` : '';
  const unread = report.unreviewedSettings ?? [];
  const notReviewed = unread.length ? `<section id="not-reviewed" aria-labelledby="not-reviewed-heading"><h2 id="not-reviewed-heading">Settings not reviewed<span class="count">${plural(unread.length, 'setting')}</span></h2><p class="section-text">These settings affect security, but no check reads them yet. Look at them yourself: this report does not say whether they are right.</p><div class="panel"><table><caption>Settings that no check reads</caption><thead><tr><th scope="col">Service</th><th scope="col">Setting</th><th scope="col">Value seen</th><th scope="col" class="num">Resources</th></tr></thead><tbody>${unread.map(u => `<tr><td>${escape(u.service ?? u.type)}</td><td><code>${escape(u.path)}</code></td><td>${u.values ? series(u.values.map(v => val(String(v))), 'and') : 'Not shown'}</td><td class="num">${u.resources}</td></tr>`).join('')}</tbody></table></div></section>` : '';
  const passedTable = passed.length ? `<details><summary>Already fine (${s.pass})</summary><table><caption>Settings that are already fine</caption><thead><tr><th scope="col">Check</th><th scope="col">Control</th><th scope="col" class="num">Resources</th></tr></thead><tbody>${passed.map(g => `<tr><td>${escape(g[0].title)}</td><td>${controlLink(g[0])}</td><td class="num">${g.length}</td></tr>`).join('')}</tbody></table></details>` : '';
  const limits = `<details><summary>Scope and limits</summary><ul>${['The percentage covers only the settings that could be read. It is not a security or compliance score.', ...report.limitations].map(l => `<li>${escape(l)}</li>`).join('')}</ul><p>Snapshot SHA-256 <code>${escape(report.snapshotHash)}</code>. Report schema ${escape(report.schemaVersion)}.</p></details>`;

  return page('CloudSkills architecture review', `<header><div><p class="kind">CloudSkills</p><h1>Architecture review</h1></div><dl class="meta">${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${escape(v)}</dd></div>`).join('')}</dl></header>
<p class="lede">${escape(overview(report))}</p>
${tiles}${charts}
${section('fix', 'Fix first', plural(s.fail, 'setting'), failed, 'Nothing to fix in the settings that could be read.')}
${unknown.length ? section('evidence', 'Could not confirm', plural(s.unknown, 'setting'), unknown, '') : ''}
${notReviewed}${notChecked}
<section id="more" aria-label="Settings that are fine, scope and limits">${passedTable}${limits}</section>
<footer class="page-footer">Generated by CloudSkills: ${sourceLink}. Read-only review. Conclusions rest on the collected evidence only.</footer>`);
}

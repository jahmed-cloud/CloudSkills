import { readFileSync } from 'node:fs';
import { projectLabel, projectUrl } from '../project.js';

// Script-free chart pieces for the standalone reports, styled by report.css. Every value is also
// printed as text, and colors carry no meaning on their own: each part is named in a legend or label.
export const reportCss = readFileSync(new URL('./report.css', import.meta.url), 'utf8');
export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const percent = (value, total) => (total ? Math.round(100 * value / total) : 0);
const width = (value, scale) => `${(scale ? 100 * value / scale : 0).toFixed(2)}%`;

/** The first sentence of a longer text, so each finding or decision reads as one line. */
export function firstSentence(text) {
  const value = String(text ?? '').trim();
  const end = /[.!?](?=\s+[A-Z(])/g;
  for (let match = end.exec(value); match; match = end.exec(value)) if (match.index >= 24) return value.slice(0, match.index + 1);
  return value;
}

/** A link to the CloudSkills repository, shown as its address so it survives printing. */
export const sourceLink = `<a href="${projectUrl}" rel="noreferrer noopener">${projectLabel}</a>`;

/** A standalone page with the shared stylesheet and a script-free content security policy. */
export function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><title>${escape(title)}</title><style>${reportCss}</style></head><body><main>${body}</main></body></html>`;
}

/**
 * One whole split into up to six named parts: a tall segmented bar with a legend.
 * Tones: good, warning, serious, critical, unknown, blue-1 to blue-3, series-1 to series-6, other.
 */
export function segmentedBar(title, parts, { wide = false } = {}) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const summary = parts.map(part => `${part.label} ${part.value}`).join(', ');
  const blocks = parts.filter(part => part.value > 0).map(part => {
    const share = percent(part.value, total);
    return `<span class="seg tone-${part.tone}" style="flex-grow:${part.value}" title="${escape(`${part.label}: ${part.value} (${share}%)`)}">${share >= 12 ? `${share}%` : ''}</span>`;
  }).join('');
  const legend = parts.map(part => `<li><span class="swatch tone-${part.tone}"></span>${escape(part.label)} <span class="n">${part.value}</span></li>`).join('');
  return `<figure class="chart${wide ? ' wide' : ''}"><figcaption>${escape(title)}</figcaption>${total
    ? `<div class="segbar" role="img" aria-label="${escape(`${title}: ${summary}`)}">${blocks}</div>`
    : '<p class="chart-empty">Nothing recorded.</p>'}<ul class="legend">${legend}</ul></figure>`;
}

/** Horizontal bars in the order given, with the value at each bar's tip. A row may carry its own tone. */
export function barList(title, rows) {
  const max = Math.max(0, ...rows.map(row => row.value));
  const bar = row => `<span class="bar tone-${row.tone ?? 'series-1'}" style="width:calc((100% - 40px) * ${(row.value / max).toFixed(4)})"></span>`;
  const items = rows.map(row => `<div class="bar-row"><span class="bar-label">${escape(row.label)}</span><span class="bar-track">${row.value > 0 ? bar(row) : ''}<span class="bar-value">${row.value}</span></span></div>`).join('');
  return `<figure class="chart"><figcaption>${escape(title)}</figcaption><div class="bars" role="img" aria-label="${escape(`${title}: ${rows.map(row => `${row.label} ${row.value}`).join(', ')}`)}">${items}</div></figure>`;
}

/** One thin segmented bar per named row, each beside its own figure. Parts share one legend. */
export function splitList(title, rows, legend) {
  const items = rows.map(row => {
    const parts = row.parts.filter(part => part.value > 0).map(part => `<span class="seg tone-${part.tone}" style="flex-grow:${part.value}" title="${escape(`${row.label}, ${part.label}: ${part.value}`)}"></span>`).join('');
    return `<div class="split-row"><span class="split-label">${escape(row.label)}</span><span class="thinbar" role="img" aria-label="${escape(`${row.label}: ${row.parts.map(p => `${p.label} ${p.value}`).join(', ')}`)}">${parts}</span><span class="split-figure">${escape(row.figure)}</span></div>`;
  }).join('');
  return `<figure class="chart"><figcaption>${escape(title)}</figcaption><div class="split">${items}</div><ul class="legend">${legend.map(([label, tone]) => `<li><span class="swatch tone-${tone}"></span>${escape(label)}</li>`).join('')}</ul></figure>`;
}

/** Spend split by item against a budget line. With more than six items, the five largest show and the rest fold into Other. */
export function budgetBar(title, items, budget, format, { wide = false, note = '' } = {}) {
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const shown = sorted.length > 6 ? [...sorted.slice(0, 5), { label: `Other (${sorted.length - 5} items)`, value: sorted.slice(5).reduce((sum, item) => sum + item.value, 0), other: true }] : sorted;
  const total = shown.reduce((sum, item) => sum + item.value, 0);
  const scale = Math.max(total, budget ?? 0);
  const tone = (item, index) => (item.other ? 'other' : `series-${index + 1}`);
  const segments = shown.filter(item => item.value > 0).map((item, index) => `<span class="seg tone-${tone(item, index)}" style="width:${width(item.value, scale)}" title="${escape(`${item.label}: ${format(item.value)}`)}"></span>`).join('');
  const marker = budget === undefined ? '' : `<span class="budget-line" style="left:${width(budget, scale)}" title="${escape(`Budget ${format(budget)}`)}"></span>`;
  const headline = budget === undefined ? `${format(total)} a month, no budget recorded`
    : total > budget ? `${format(total)} a month, ${format(total - budget)} over the ${format(budget)} budget`
      : `${format(total)} a month, ${format(budget - total)} under the ${format(budget)} budget`;
  const legend = shown.map((item, index) => `<li><span class="swatch tone-${tone(item, index)}"></span><span>${escape(item.label)}${item.note ? ` <span class="muted">${escape(item.note)}</span>` : ''}</span><span class="n">${escape(format(item.value))}</span></li>`).join('');
  const budgetRow = budget === undefined ? '' : `<li><span class="swatch swatch-line"></span><span>Budget</span><span class="n">${escape(format(budget))}</span></li>`;
  return `<figure class="chart${wide ? ' wide' : ''}"><figcaption>${escape(title)}</figcaption><p class="headline">${escape(headline)}</p><div class="budget" role="img" aria-label="${escape(`${title}: ${headline}`)}"><div class="budget-fill">${segments}</div>${marker}</div><ul class="legend legend-list">${legend}${budgetRow}</ul>${note ? `<p class="axis-note">${escape(note)}</p>` : ''}</figure>`;
}

/** Impact by likelihood grid with the count of risks in each cell, shaded by count. */
export function riskGrid(title, risks) {
  const levels = ['high', 'medium', 'low'];
  const name = level => `${level[0].toUpperCase()}${level.slice(1)}`;
  const count = (impact, likelihood) => risks.filter(risk => risk.impact === impact && risk.likelihood === likelihood).length;
  const shade = n => `cell-${Math.min(n, 3)}`;
  const rows = levels.map(impact => `<tr><th scope="row">${name(impact)}</th>${[...levels].reverse().map(likelihood => {
    const n = count(impact, likelihood);
    return `<td class="${shade(n)}" title="${escape(`Impact ${impact}, likelihood ${likelihood}: ${n}`)}">${n || ''}</td>`;
  }).join('')}</tr>`).join('');
  const unrated = risks.filter(risk => !risk.likelihood).length;
  return `<figure class="chart"><figcaption>${escape(title)}</figcaption><table class="risk-grid"><caption>Number of risks by impact and likelihood</caption><thead><tr><td></td><th scope="colgroup" colspan="3">Likelihood</th></tr><tr><th scope="col">Impact</th><th scope="col">Low</th><th scope="col">Medium</th><th scope="col">High</th></tr></thead><tbody>${rows}</tbody></table>${unrated ? `<p class="axis-note">${unrated} without a likelihood ${unrated === 1 ? 'is' : 'are'} not plotted.</p>` : ''}</figure>`;
}

/** A small four-step glyph for severity. Decorative: the severity word always sits beside it. */
export function severityGlyph(severity) {
  const level = { critical: 4, high: 3, medium: 2, low: 1 }[severity] ?? 0;
  return `<span class="sev sev-${level}" aria-hidden="true">${[1, 2, 3, 4].map(step => `<span class="${step <= level ? 'on' : ''}" style="height:${2 + step * 3}px"></span>`).join('')}</span>`;
}

/** A row of headline numbers, each with a label and an optional one-line note. */
export function statTiles(tiles) {
  return `<section class="tiles" aria-label="Summary">${tiles.map(([label, value, note]) => `<div class="tile"><span class="tile-label">${escape(label)}</span><span class="tile-value">${escape(value)}</span>${note ? `<span class="tile-note">${escape(note)}</span>` : ''}</div>`).join('')}</section>`;
}

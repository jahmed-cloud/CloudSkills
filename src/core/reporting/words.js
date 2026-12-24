// The sentences shared by the HTML and Markdown reports. Each caller passes its own escaping.

export const shown = value => (value === undefined || value === null ? null : typeof value === 'string' ? value : JSON.stringify(value));
export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
/** "a, b or c" for accepted values; "a, b and c" for the items a resource lists. */
export const series = (values, word) => (values.length < 2 ? values.join('') : `${values.slice(0, -1).join(', ')} ${word} ${values.at(-1)}`);
export const isTag = finding => finding.evidence.path.startsWith('tags.');

/** What the setting should be, in words. `code` formats a value and `text` formats a description. */
export function wanted({ expected, operator }, code, text) {
  if (operator === 'notEquals') return `should not be ${code(shown(expected) ?? 'null')}`;
  if (Array.isArray(expected)) return `should be ${series(expected.map(value => code(shown(value) ?? 'null')), 'or')}`;
  const value = shown(expected);
  if (value === null) return 'should have a value';
  // A description such as "no subnet without a network security group" reads as text, not as a value.
  return /\s/.test(value) ? `should have ${text(value)}` : `should be ${code(value)}`;
}

/** The result in a few plain sentences, so a reader knows where things stand before any table or chart. */
export function overview({ resourceCount, findings }) {
  const of = status => findings.filter(f => f.status === status);
  const settings = of('fail').filter(f => !isTag(f)); const tags = of('fail').length - settings.length;
  const levels = ['critical', 'high', 'medium', 'low'].map(level => [level, settings.filter(f => f.severity === level).length]).filter(([, count]) => count);
  const fine = of('pass').length; const unclear = of('unknown').length;
  return [
    `CloudSkills reviewed ${plural(resourceCount, 'resource')}.`,
    settings.length ? `${plural(settings.length, 'setting needs', 'settings need')} fixing: ${series(levels.map(([level, count]) => `${count} ${level}`), 'and')} severity.`
      : findings.length ? 'No setting it could read needs fixing.' : 'No check applied to them.',
    unclear && `${plural(unclear, 'setting')} could not be confirmed, because the collected data does not include ${unclear === 1 ? 'its value' : 'their values'}.`,
    tags && `${plural(tags, 'tag is', 'tags are')} missing.`,
    fine && `${plural(fine, 'other is', 'others are')} already fine.`,
  ].filter(Boolean).join(' ');
}

import { canonical, get, normalize } from './model.js';

export function drift(baseline, current, paths = ['type', 'name', 'region', 'group', 'tags', 'properties', 'references']) {
  if (paths.some(path => !path.trim())) throw new Error('Provide non-empty comparison paths');
  const before = normalize(baseline);
  const after = normalize(current);
  if (before.provider !== after.provider) throw new Error('Snapshot provider mismatch');
  const key = id => before.provider === 'azure' ? id.toLowerCase() : id;
  const remaining = new Map(before.resources.map(r => [key(r.id), r]));
  const changes = [];
  for (const resource of after.resources) {
    const previous = remaining.get(key(resource.id));
    if (!previous) changes.push({ id: resource.id, status: 'added' });
    else {
      remaining.delete(key(resource.id));
      const changed = paths.filter(path => canonical(get(previous, path)) !== canonical(get(resource, path)));
      if (changed.length) changes.push({ id: resource.id, status: 'changed', paths: changed });
    }
  }
  for (const resource of remaining.values()) changes.push({ id: resource.id, status: 'missing' });
  return { provider: before.provider, baselineHash: before.contentHash, currentHash: after.contentHash, paths, changes,
    limitations: [...new Set([...before.limitations, ...after.limitations]), 'Compare like scopes and visibility. Missing resources may reflect incomplete inventory.'] };
}

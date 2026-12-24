import { serviceName } from './names.js';

// Setting names that usually decide who can connect, how data is protected or whether it can be recovered.
const securityName = /tls|ssl|https|ftp|cors|allowedorigins|public(?:network|access|blob|data)|networkaccess|networkpolicy|privatecluster|nodepublicip|anonymous|sharedkey|accesskey|apikey|localauth|localuser|localaccount|adminuser|password(?:auth|login)|basicauth|adonly|rbac|softdelete|purgeprotection|immutab|encrypt|defaultaction|bypass|iprules|firewall|debugging|crosstenant|insecure|clientcert|threat/i;
// Certificate inventories, not settings to judge.
const notSettings = /^(?:hostnamesslstates|sslcertificates|trustedrootcertificates)$/i;
// Only values from this list are repeated. A setting name can also belong to a password or key.
const plainValue = /^(?:enabled|disabled|allow|deny|none|azureservices|securedbyperimeter|allallowed|ftpsonly|detection|prevention|alert|off|on|true|false|tls[\d_.]{1,5}|\d\.\d)$/i;

const repeatable = value => typeof value === 'boolean' || (typeof value === 'string' && plainValue.test(value));

/**
 * Security-related settings in the snapshot that no check reads. Without this list a service counts as
 * checked while such a setting goes unmentioned.
 * @param {(type: string) => string[]} pathsRead lowercase paths that the checks for a type read
 */
export function settingsWithoutChecks(resources, pathsRead) {
  const found = new Map();
  for (const r of resources) {
    const read = new Set(pathsRead(r.type));
    const add = (path, value) => {
      const service = serviceName(r.type); const id = `${r.type} ${path.toLowerCase()}`;
      const entry = found.get(id) ?? { type: r.type, ...(service && { service }), path, resources: new Set(), values: new Set() };
      entry.resources.add(r.id);
      if (repeatable(value) && entry.values.size < 5) entry.values.add(value);
      found.set(id, entry);
    };
    const walk = (object, path, depth) => {
      for (const [key, value] of Object.entries(object)) {
        const here = `${path}.${key}`;
        if (value === null || value === undefined || read.has(here.toLowerCase()) || notSettings.test(key)) continue;
        if (Array.isArray(value)) {
          if (!value.length) continue;
          if (securityName.test(key)) add(here);
          else if (depth < 6) for (const item of value) if (item && typeof item === 'object') walk(item, `${here}[]`, depth + 1);
        } else if (typeof value === 'object') {
          if (depth < 6) walk(value, here, depth + 1);
        } else if (securityName.test(key)) add(here, value);
      }
    };
    walk(r.properties, 'properties', 0);
  }
  return [...found.values()].map(({ resources: ids, values, ...entry }) => ({ ...entry, resources: ids.size, ...(values.size && { values: [...values] }) }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.path.localeCompare(b.path));
}

const severities = ['critical', 'high', 'medium', 'low'];
const rank = finding => [['fail', 'unknown', 'pass'].indexOf(finding.status), severities.indexOf(finding.severity)];
/** Worst first, so the first page of a long result holds what matters most. */
export const worstFirst = findings => [...findings].sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1] || a.control.localeCompare(b.control) || a.resourceId.localeCompare(b.resourceId));

/**
 * Every problem and every unconfirmed setting in one short list, one line per control. It is never paged,
 * so a reader of only the first evidence page still sees that a problem exists.
 */
export function reportChecklist(findings) {
  const lines = status => {
    const groups = new Map();
    for (const f of worstFirst(findings.filter(f => f.status === status))) {
      const group = groups.get(f.control) ?? { control: f.control, severity: f.severity, ...(f.service && !f.control.startsWith('AZ-TAG-') && { service: f.service }),
        // An unconfirmed check has no answer yet, so its title must not read like a finding.
        ...(status === 'fail' ? { problem: f.problem ?? f.title } : { check: f.title }), setting: f.evidence.path, count: 0, resources: [] };
      group.count++;
      if (group.resources.length < 10) group.resources.push(f.resourceName);
      groups.set(f.control, group);
    }
    return [...groups.values()];
  };
  return { problems: lines('fail'), couldNotConfirm: lines('unknown') };
}

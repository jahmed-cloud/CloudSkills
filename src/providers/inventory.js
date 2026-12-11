import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { normalize } from '../core/model.js';

export async function cliJson(command, args) {
  try {
    const { stdout } = await promisify(execFile)(command, args, { timeout: 120000, maxBuffer: 48 * 1024 * 1024, windowsHide: true });
    return JSON.parse(stdout);
  } catch {
    throw new Error('Inventory read failed. Check the cloud CLI, credentials, scope and output size.');
  }
}

export function inventoryProvider(id, read, convert, limitation) {
  return {
    id,
    normalize(input) {
      if (input?.provider === id && Array.isArray(input.resources)) return normalize(input);
      return normalize({ provider: id, resources: convert(input), source: id + ' inventory', coverage: ['inventory', 'ownership'], limitations: [limitation] });
    },
    async getInventory({ accountIds }) {
      const allowed = (process.env[id.toUpperCase() + '_ACCOUNTS'] || '').split(',').map(x => x.trim()).filter(Boolean);
      if (accountIds.length !== 1 || !allowed.includes(accountIds[0])) throw new Error('Provide one allowlisted ' + id + ' account or project');
      const inventory = this.normalize(await read(accountIds[0]));
      return { ...inventory, collectedAt: new Date().toISOString() };
    },
    async getCost() { throw new Error('Unsupported provider for billing'); },
    importPolicies() { throw new Error('Unsupported provider for native policy imports. Supply normalized controls.'); },
    review(snapshot) {
      const findings = snapshot.resources.map(resource => {
        const owner = Object.entries(resource.tags).find(([key]) => key.toLowerCase() === 'owner')?.[1];
        return { id: resource.id + '/owner', control: 'OWNER', resourceId: resource.id, resourceName: resource.name,
          category: 'governance', severity: 'medium', status: owner?.trim() ? 'pass' : 'unknown',
          title: 'Resource ownership', evidence: { path: 'tags.owner', expected: 'non-empty', actual: owner ?? null },
          recommendation: 'Verify the owning team and record the owner tag or label.', source: snapshot.source };
      });
      const pass = findings.filter(f => f.status === 'pass').length;
      return { schemaVersion: '1.0', provider: id, source: snapshot.source, category: 'governance',
        collectedAt: snapshot.collectedAt ?? null, snapshotHash: snapshot.contentHash, resourceCount: findings.length, findings,
        summary: { pass, fail: 0, unknown: findings.length - pass, evaluated: pass, total: findings.length, observedPassPercentage: pass ? 100 : null },
        limitations: [...new Set([...snapshot.limitations, limitation])] };
    },
  };
}

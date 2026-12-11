import { readFile } from 'node:fs/promises';

async function json(path) {
  if (!path) throw new Error('Provide a JSON file. See --help.');
  const raw = await readFile(path, 'utf8');
  try { return JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { throw new Error('Invalid JSON file: ' + path); }
}

export async function review(command, options) {
  if (command === 'doctor') {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    const { fileURLToPath } = await import('node:url');
    const client = new Client({ name: 'cloudskills-doctor', version: '1' });
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath,
        args: [fileURLToPath(new URL('../server.js', import.meta.url))], env: { POLICY_DATABASE: ':memory:' } }));
      const { tools } = await client.listTools();
      await import('../core/reporting/exports.js');
      if (!process.versions.node.startsWith('24.')) throw new Error('Use Node.js 24');
      return { node: process.version, mcpTools: tools.length, exports: ['pdf', 'pptx'], database: 'in-memory', cloudAccess: 'untested' };
    } finally { await client.close(); }
  }
  const input = options.input ? await json(options.input) : undefined;
  if (command === 'estimate') {
    const { estimate } = await import('../providers/azure/pricing.js');
    return estimate(input);
  }
  if (command === 'drift') {
    const { createDependencies } = await import('../bootstrap.js');
    const { registry } = createDependencies();
    const { drift } = await import('../core/drift.js');
    const normalize = s => registry.forSnapshot(s, options.provider).normalize(s);
    return drift(normalize(await json(options.baseline)), normalize(input), options.paths?.split(','));
  }
  const { openStore } = await import('../core/policy/store.js');
  const store = command === 'plan' && options.policy ? null : await openStore();
  try {
    if (command === 'knowledge') {
      if (options.input && options.query !== undefined) throw new Error('Choose --query or --input');
      if (!options.input) return await store.guidance(options.query);
      if (!Array.isArray(input) || !input.length || input.length > 500) throw new Error('Provide 1 to 500 entries');
      return await store.learn(input, true);
    }
    const { reviewPlan } = await import('../providers/azure/plan.js');
    return reviewPlan(input, options.policy ? await json(options.policy) : await store.all());
  } finally { await store?.close(); }
}

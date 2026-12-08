import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/core/mcp/create.js';
import { createDependencies } from '../src/bootstrap.js';
import { openStore } from '../src/core/policy/store.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const skills = join(root, '.agents', 'skills');

async function markdownFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await markdownFiles(path));
    else if (entry.name.endsWith('.md')) files.push(path);
  }
  return files;
}

async function serverTools() {
  const store = await openStore(':memory:');
  const server = createServer({ ...createDependencies(), store });
  const client = new Client({ name: 'skills-test', version: '1.0.0' });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport); await client.connect(clientTransport);
    return new Set((await client.listTools()).tools.map(tool => tool.name));
  } finally { await client.close(); await server.close(); await store.close(); }
}

test('relative links in skills, docs and the README point to files that exist', async () => {
  const files = [...await markdownFiles(skills), ...await markdownFiles(join(root, 'docs')), join(root, 'README.md')];
  const broken = [];
  for (const file of files) {
    for (const [, target] of (await readFile(file, 'utf8')).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:[a-z]+:|#)/i.test(target)) continue;
      const path = resolve(dirname(file), decodeURIComponent(target.split('#')[0]));
      try { await access(path); } catch { broken.push(`${file.slice(root.length)} -> ${target}`); }
    }
  }
  assert.deepEqual(broken, []);
});

test('skills name only MCP tools that the server provides', async () => {
  const tools = await serverTools();
  const unknown = [];
  for (const file of await markdownFiles(skills)) {
    const text = await readFile(file, 'utf8');
    for (const [name] of text.matchAll(/\b(?:azure_[a-z_]+|generate_[a-z_]+|terraform_(?:generate|analyze|security_scan)|[a-z]+_organization_policy|compare_policy_baseline)\b/g)) {
      if (!tools.has(name)) unknown.push(`${file.slice(root.length)}: ${name}`);
    }
  }
  assert.deepEqual([...new Set(unknown)], []);
});

test('cloudskills documents each command and links its instructions', async () => {
  const skill = await readFile(join(skills, 'cloudskills', 'SKILL.md'), 'utf8');
  for (const command of ['design', 'assess', 'build', 'report', 'help']) {
    assert.match(skill, new RegExp(`^\\| \`${command}\` \\|`, 'm'), `${command} row`);
  }
  for (const reference of ['assess', 'build', 'report']) {
    assert.ok(skill.includes(`(references/${reference}.md)`), `${reference} link`);
    assert.match(await readFile(join(skills, 'cloudskills', 'references', `${reference}.md`), 'utf8'), new RegExp(`^# ${reference[0].toUpperCase()}${reference.slice(1)} command`, 'm'));
  }
  const readme = await readFile(join(root, 'README.md'), 'utf8');
  for (const command of ['/cloudskills design', '/cloudskills assess', '/cloudskills build', '/cloudskills report review', '/cloudskills report board']) {
    assert.ok(readme.includes(command), `README example for ${command}`);
  }
});

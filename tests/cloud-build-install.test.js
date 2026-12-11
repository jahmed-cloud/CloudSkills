import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('CloudSkills installer adds both skills, profile and MCP while preserving existing workspace configuration', async () => {
  const application = await mkdtemp(join(tmpdir(), 'cloud-build app '));
  const subscription = '00000000-0000-0000-0000-000000000001';
  const install = (...args) => spawnSync(process.execPath, ['scripts/start-cloud-build.js', '--install-only', ...args, application], { encoding: 'utf8' });
  const mcpPath = join(application, '.mcp.json');
  try {
    const unrelated = { type: 'stdio', command: 'other-server' };
    await writeFile(mcpPath, JSON.stringify({ mcpServers: { other: unrelated } }), { mode: 0o600 });
    const first = install('--subscriptions', subscription);
    assert.equal(first.status, 0, first.stderr);
    if (process.platform !== 'win32') assert.equal((await stat(mcpPath)).mode & 0o777, 0o600);
    const skills = join(application, '.github', 'skills');
    assert.match(await readFile(join(skills, 'cloud-build', 'references', 'design-interview.md'), 'utf8'), /one decision at a time/);
    assert.match(await readFile(join(skills, 'cloudskills', 'SKILL.md'), 'utf8'), /^name: cloudskills$/m);
    assert.match(await readFile(join(skills, 'cloudskills', 'references', 'policy-evidence.md'), 'utf8'), /azure_policy_scope/);
    const profile = join(application, '.cloudskills', 'profile.json');
    assert.equal(JSON.parse(await readFile(profile, 'utf8')).defaultSubscriptionId, subscription);
    const customized = JSON.stringify({ team: 'Application owners' });
    await writeFile(profile, customized);
    const repeat = install();
    assert.equal(repeat.status, 0, repeat.stderr);
    assert.equal(await readFile(profile, 'utf8'), customized);
    const config = JSON.parse(await readFile(mcpPath, 'utf8'));
    assert.deepEqual(config.mcpServers.other, unrelated);
    assert.equal(config.mcpServers.cloudskills.env.AZURE_SUBSCRIPTIONS, subscription);
    assert.equal(config.mcpServers.cloudskills.command, process.execPath);
    const claude = install('--client', 'claude');
    assert.equal(claude.status, 0, claude.stderr);
    assert.match(await readFile(join(application, '.claude', 'skills', 'cloudskills', 'SKILL.md'), 'utf8'), /^name: cloudskills$/m);
    assert.match(await readFile(join(application, '.claude', 'skills', 'architecture-board', 'SKILL.md'), 'utf8'), /^name: architecture-board$/m);
    const cursor = install('--client', 'cursor');
    assert.equal(cursor.status, 0, cursor.stderr);
    assert.match(await readFile(join(application, '.agents', 'skills', 'cloud-build', 'SKILL.md'), 'utf8'), /^name: cloud-build$/m);
    const cursorServer = JSON.parse(await readFile(join(application, '.cursor', 'mcp.json'), 'utf8')).mcpServers.cloudskills;
    assert.equal(cursorServer.command, process.execPath);
    assert.equal(cursorServer.env.AZURE_SUBSCRIPTIONS, '');
    assert.equal(install('--client', 'unknown').status, 1);
    const offline = install('--subscriptions=');
    assert.equal(offline.status, 0, offline.stderr);
    const connection = JSON.parse(await readFile(mcpPath, 'utf8')).mcpServers.cloudskills;
    assert.equal(connection.env.AZURE_SUBSCRIPTIONS, '');
    const client = new Client({ name: 'installer-test', version: '1.0.0' });
    try {
      await client.connect(new StdioClientTransport({
        command: connection.command, args: connection.args, cwd: application,
        env: { ...process.env, ...connection.env, POLICY_DATABASE: ':memory:' }, stderr: 'pipe',
      }));
      assert.ok((await client.listTools()).tools.some(tool => tool.name === 'azure_policy_scope'));
    } finally { await client.close(); }
    const custom = 'Keep this custom skill';
    const installed = join(skills, 'cloud-build', 'SKILL.md');
    await writeFile(installed, custom);
    const conflict = install();
    assert.equal(conflict.status, 1);
    assert.match(conflict.stderr, /already exists and differs/);
    assert.equal(await readFile(installed, 'utf8'), custom);
  } finally {
    await rm(application, { recursive: true, force: true });
  }
});

test('generic installer exports portable settings and the board skill without launching an editor', async () => {
  const application = await mkdtemp(join(tmpdir(), 'cloudskills generic '));
  try {
    const result = spawnSync(process.execPath, ['scripts/start-cloud-build.js', '--client', 'generic', application], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(await readFile(join(application, '.cloudskills', 'mcp.json'), 'utf8'));
    assert.equal(config.mcpServers.cloudskills.command, process.execPath);
    assert.equal(config.mcpServers.cloudskills.env.AZURE_SUBSCRIPTIONS, '');
    assert.match(await readFile(join(application, '.agents', 'skills', 'architecture-board', 'SKILL.md'), 'utf8'), /generate_board_brief/);
  } finally {
    await rm(application, { recursive: true, force: true });
  }
});

test('Cloud Build passes the interview prompt to the VS Code CLI from the selected workspace', async () => {
  const application = await mkdtemp(join(tmpdir(), 'cloud-build editor '));
  const cliDirectory = join(application, 'mock-cli');
  try {
    await mkdir(cliDirectory);
    if (process.platform === 'win32') {
      await writeFile(join(cliDirectory, 'code.cmd'), '@echo off\r\ncd > launcher-cwd.txt\r\necho %* > launcher-args.txt\r\n');
    } else {
      await writeFile(join(cliDirectory, 'code'), '#!/bin/sh\npwd > launcher-cwd.txt\nprintf "%s\\n" "$@" > launcher-args.txt\n', { mode: 0o755 });
    }
    const result = spawnSync(process.execPath, ['scripts/start-cloud-build.js', application], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${cliDirectory}${delimiter}${process.env.PATH}` },
    });
    assert.equal(result.status, 0, result.stderr);
    const actualLocation = (await readFile(join(application, 'launcher-cwd.txt'), 'utf8')).trim();
    assert.equal(await realpath(actualLocation), await realpath(application));
    const args = await readFile(join(application, 'launcher-args.txt'), 'utf8');
    assert.match(args, /chat\s+--mode\s+agent/);
    assert.match(args, /Use the cloudskills skill/);
    assert.match(args, /Azure Policy evidence/);
  } finally {
    await rm(application, { recursive: true, force: true });
  }
});

test('Codex installation adds a managed TOML server table and preserves the rest of the project config', async () => {
  const application = await mkdtemp(join(tmpdir(), 'cloud-build codex '));
  const subscription = '00000000-0000-0000-0000-000000000002';
  const install = (...args) => spawnSync(process.execPath, ['scripts/start-cloud-build.js', '--install-only', '--client', 'codex', ...args, application], { encoding: 'utf8' });
  const path = join(application, '.codex', 'config.toml');
  const existing = 'model = "gpt-5"\r\n\r\n[mcp_servers.other]\r\ncommand = "other-server"\r\n';
  const server = text => /^\[mcp_servers\.cloudskills\]\r\n((?:[^\[\r\n].*\r\n)+)/m.exec(text)?.[1] ?? '';
  try {
    await mkdir(join(application, '.codex'));
    await writeFile(path, existing);
    const first = install('--subscriptions', subscription);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /trusted projects/);
    assert.match(await readFile(join(application, '.agents', 'skills', 'architecture-board', 'SKILL.md'), 'utf8'), /^name: architecture-board$/m);
    const written = await readFile(path, 'utf8');
    assert.ok(written.startsWith(existing), 'existing settings and line endings stay in place');
    assert.ok(!/[^\r]\n/.test(written), 'CRLF line endings are preserved');
    const block = server(written);
    assert.equal(JSON.parse(/^command = (.+)$/m.exec(block)[1]), process.execPath);
    assert.match(JSON.parse(/^args = \[(.+)\]$/m.exec(block)[1]), /src[\\/]server\.js$/);
    assert.match(block, new RegExp(`AZURE_SUBSCRIPTIONS = "${subscription}"`));
    assert.equal(install().status, 0);
    assert.equal(await readFile(path, 'utf8'), written);
    const offline = install('--subscriptions=');
    assert.equal(offline.status, 0, offline.stderr);
    assert.match(server(await readFile(path, 'utf8')), /AZURE_SUBSCRIPTIONS = ""/);
    const custom = (await readFile(path, 'utf8')).replace(`command = ${JSON.stringify(process.execPath)}`, 'command = "node"');
    assert.notEqual(custom, await readFile(path, 'utf8'));
    await writeFile(path, custom);
    const refused = install('--subscriptions', subscription);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /custom configuration/);
    assert.equal(await readFile(path, 'utf8'), custom);
  } finally {
    await rm(application, { recursive: true, force: true });
  }
});

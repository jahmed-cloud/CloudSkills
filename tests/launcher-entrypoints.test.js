import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';
const root = fileURLToPath(new URL('../', import.meta.url));
const hasPwsh = spawnSync('pwsh', ['-Version']).status === 0;
const powershell = hasPwsh ? 'pwsh' : 'powershell.exe';
const hasPowerShell = windows || hasPwsh;

test('PowerShell installs in a named application from outside the checkout and propagates errors', { skip: !hasPowerShell }, async () => {
  const parent = await mkdtemp(join(tmpdir(), 'cloudskills ps '));
  const app = 'Orders API [dev]';
  const subscription = '00000000-0000-0000-0000-000000000001';
  const run = (...args) => spawnSync(powershell, [
    '-NoProfile', '-NonInteractive', '-File', join(root, 'Install-CloudSkills.ps1'), app,
    '-InstallOnly', '-Client', 'claude', ...args,
  ], { cwd: parent, encoding: 'utf8' });
  try {
    const workspace = join(parent, app);
    await mkdir(workspace);
    const installed = run('-Subscriptions', subscription);
    assert.equal(installed.status, 0, installed.stderr);
    const config = JSON.parse(await readFile(join(workspace, '.mcp.json'), 'utf8'));
    assert.equal(config.mcpServers.cloudskills.env.AZURE_SUBSCRIPTIONS, subscription);
    assert.match(await readFile(join(workspace, '.claude', 'skills', 'cloudskills', 'SKILL.md'), 'utf8'), /^name: cloudskills$/m);
    const invalid = run('-Subscriptions', 'wrong');
    assert.equal(invalid.status, 1, invalid.stderr);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('both Windows double-click launchers request the picker without preselecting a client', { skip: !windows }, async () => {
  const checkout = await mkdtemp(join(tmpdir(), 'cloudskills batch '));
  try {
    const scripts = join(checkout, 'scripts');
    await mkdir(scripts);
    // Capture the real Explorer command line without showing a test folder dialog.
    await writeFile(join(scripts, 'start-cloud-build.js'), 'console.log(JSON.stringify(process.argv.slice(2)));');
    for (const name of ['Install-CloudSkills.cmd', 'Start-CloudBuild.cmd']) {
      await copyFile(join(root, name), join(checkout, name));
      // Explorer starts a double-clicked script by its full path.
      const result = spawnSync('cmd.exe', ['/d', '/c', join(checkout, name)], { cwd: checkout, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout.trim()), ['--pick']);
    }
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
});

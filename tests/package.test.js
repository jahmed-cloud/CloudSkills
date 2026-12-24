import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { defaultPolicyDatabase, installedAsPackage, packageRoot, userDataDirectory } from '../src/core/paths.js';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const shipped = path => pkg.files.some(entry => path === entry || path.startsWith(entry.endsWith('/') ? entry : `${entry}/`));

async function sources(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter(entry => entry.isFile() && entry.name.endsWith('.js')).map(entry => join(entry.parentPath, entry.name));
}

test('package commands exist, start with a Node shebang and ship in the package', async () => {
  assert.equal(pkg.private, undefined);
  assert.deepEqual(Object.keys(pkg.bin).sort(), ['cloudskills', 'cloudskills-install', 'cloudskills-mcp']);
  // Reports link to the repository named in package.json.
  const { projectUrl } = await import('../src/core/project.js');
  assert.equal(pkg.repository.url, `git+${projectUrl}.git`);
  assert.ok(pkg.homepage.startsWith(projectUrl));
  // A CRLF shebang breaks the command on macOS and Linux, so .gitattributes keeps each command file LF.
  const attributes = await readFile('.gitattributes', 'utf8');
  for (const target of Object.values(pkg.bin)) {
    assert.ok(shipped(target), `${target} is in files`);
    assert.match(attributes, new RegExp(`^${target.replace(/\./g, '\\.')} text eol=lf$`, 'm'), `.gitattributes keeps ${target} LF`);
    assert.match(await readFile(target, 'utf8'), /^#!\/usr\/bin\/env node\n/, `${target} starts with an LF shebang line`);
  }
  for (const path of ['src/server.js', '.agents/skills/cloudskills/SKILL.md', 'examples/cloudskills-profile.json', 'mcp/server/index.js']) assert.ok(shipped(path), `${path} is in files`);
  assert.ok(!shipped('tests/package.test.js') && !shipped('reports/demo/report.html'));
});

test('no runtime module imports TypeScript, which Node will not load inside node_modules', async () => {
  const files = [...await sources('src'), ...await sources('mcp'), 'scripts/start-cloud-build.js'];
  for (const file of files) {
    // JSDoc type imports sit in comments and never load at runtime.
    const code = (await readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /(?:from\s*|import\s*\(\s*|import\s+)['"][^'"]+\.ts['"]/, `${file} imports a .ts module`);
  }
});

test('an installed package keeps the policy store in the user data folder', () => {
  assert.equal(installedAsPackage, false, 'tests run from a clone');
  assert.equal(defaultPolicyDatabase(), join(packageRoot, 'knowledge', 'organization', 'policies.db'));
  assert.equal(defaultPolicyDatabase({ packaged: true, env: { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, platform: 'win32' }), join('C:\\Users\\a\\AppData\\Roaming', 'CloudSkills', 'policies.db'));
  assert.equal(defaultPolicyDatabase({ packaged: true, env: { XDG_DATA_HOME: '/data' }, platform: 'linux' }), join('/data', 'cloudskills', 'policies.db'));
  assert.equal(userDataDirectory({ CLOUDSKILLS_HOME: '/custom' }, 'win32'), '/custom');
});

test('installer run from node_modules skips the lockfile check and points the MCP server at the user data folder', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'cloudskills-package ')));
  const installed = join(root, 'node_modules', 'cloudskills');
  const application = join(root, 'app');
  const home = join(root, 'home');
  try {
    for (const path of ['scripts/start-cloud-build.js', 'src/core/paths.js', 'src/core/skill-versions.js', 'src/core/skill-versions.json', 'examples/cloudskills-profile.json', '.agents/skills']) {
      await cp(path, join(installed, path), { recursive: true });
    }
    await mkdir(application);
    const result = spawnSync(process.execPath, [join(installed, 'scripts', 'start-cloud-build.js'), '--install-only', '--client', 'claude', application], { encoding: 'utf8', env: { ...process.env, CLOUDSKILLS_HOME: home } });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /Installing CloudSkills dependencies/);
    assert.match(result.stdout, /Organization policy store: /);
    const server = JSON.parse(await readFile(join(application, '.mcp.json'), 'utf8')).mcpServers.cloudskills;
    assert.equal(server.env.POLICY_DATABASE, join(home, 'policies.db'));
    assert.equal(relative(installed, server.args[0]), join('src', 'server.js'));
    assert.match(await readFile(join(application, '.claude', 'skills', 'cloudskills', 'SKILL.md'), 'utf8'), /^name: cloudskills$/m);
    assert.ok(installed.split(sep).includes('node_modules'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

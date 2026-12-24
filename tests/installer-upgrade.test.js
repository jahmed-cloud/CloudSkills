// Installs over every version of the project skills that was ever on the main branch, and over edited ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint, recordedVersions, skillNames } from '../src/core/skill-versions.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const skillsRoot = '.agents/skills';
const git = (args, input) => execFileSync('git', args, { cwd: root, input, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'] });

/** Every distinct state of the project skills on the current branch, newest first, or the reason there is none. */
function releasedVersions() {
  try {
    git(['ls-files', '--error-unmatch', 'scripts/start-cloud-build.js']);
    if (String(git(['rev-parse', '--is-shallow-repository'])).trim() === 'true') return 'Needs the full Git history';
  } catch { return 'Needs a Git clone'; }
  const paths = skillNames.map(name => `${skillsRoot}/${name}`);
  const commits = String(git(['log', '--format=%h', 'HEAD', '--', ...paths])).trim().split('\n');
  const trees = commits.map(commit => ({ commit, files: String(git(['ls-tree', '-r', '-z', commit, '--', ...paths])).split('\0').filter(Boolean).map(line => ({ blob: line.split(/\s/)[2], path: line.split('\t')[1].slice(skillsRoot.length + 1) })) }));
  // One git process reads all contents; starting one per file would take minutes on Windows.
  const blobs = [...new Set(trees.flatMap(tree => tree.files.map(file => file.blob)))];
  const output = git(['cat-file', '--batch'], blobs.join('\n')); const contents = new Map();
  for (let at = 0; at < output.length;) {
    const end = output.indexOf('\n', at); const [blob, , size] = String(output.subarray(at, end)).split(' ');
    contents.set(blob, output.subarray(end + 1, end + 1 + Number(size))); at = end + 2 + Number(size);
  }
  return trees.map(({ commit, files }) => ({ commit, files: new Map(files.map(({ blob, path }) => [path, contents.get(blob)])) }));
}

async function tree(folder) {
  const files = new Map();
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) { const path = join(entry.parentPath, entry.name); files.set(relative(folder, path).replaceAll('\\', '/'), await readFile(path)); }
  }
  return files;
}
async function lay(folder, files) {
  for (const [path, content] of files) { await mkdir(dirname(join(folder, path)), { recursive: true }); await writeFile(join(folder, path), content); }
}
const install = application => new Promise(resolve => {
  execFile(process.execPath, ['scripts/start-cloud-build.js', '--install-only', '--client', 'claude', application], { cwd: root }, (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
});
async function inApplication(use) {
  const application = await mkdtemp(join(tmpdir(), 'cloudskills upgrade '));
  try { return await use(application, join(application, '.claude', 'skills')); } finally { await rm(application, { recursive: true, force: true }); }
}
const sha = content => createHash('sha256').update(content).digest('hex').slice(0, 12);
/** Path to content hash, so a difference prints one short line per file. */
const exact = files => Object.fromEntries([...files].map(([path, content]) => [path, sha(content)]).sort());
/** The same without line endings, which Git changes per platform. */
const content = files => exact([...files].map(([path, bytes]) => [path, String(bytes).replaceAll('\r\n', '\n')]));
const only = (files, name) => [...files].filter(([path]) => path.startsWith(`${name}/`));
const backups = async application => (await readdir(join(application, '.cloudskills')).catch(() => [])).filter(name => name.startsWith('previous-skills-'));
const current = new Map([...await tree(join(root, skillsRoot))].filter(([path]) => skillNames.includes(path.split('/')[0])));
const released = releasedVersions(); const skip = typeof released === 'string' && released;

test('the installer upgrades every version that was ever released and keeps the old files', { skip, timeout: 180000 }, async () => {
  assert.ok(released.length >= 10, `${released.length} versions`);
  const queue = [...released]; const refused = [];
  const one = ({ commit, files }) => inApplication(async (application, skills) => {
    await lay(skills, files);
    const result = await install(application);
    if (result.status !== 0) { refused.push(`${commit}: ${result.stderr.trim()}`); return; }
    assert.deepEqual(content(await tree(skills)), content(current), `${commit} ends up on the current version`);
    // Each replaced skill is kept byte for byte, so nothing is lost if the upgrade was not wanted.
    const kept = [];
    for (const folder of await backups(application)) kept.push(...await tree(join(application, '.cloudskills', folder)));
    const replaced = skillNames.filter(name => only(files, name).length && JSON.stringify(content(only(files, name))) !== JSON.stringify(content(only(current, name))));
    assert.deepEqual(exact(kept), exact(replaced.flatMap(name => only(files, name))), `${commit} is backed up`);
  });
  await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) await one(queue.shift()); }));
  assert.deepEqual(refused, []);
});

test('an old version that someone edited is left alone, together with the skills beside it', { skip, timeout: 60000 }, async () => {
  await inApplication(async (application, skills) => {
    const old = released.find(version => skillNames.every(name => version.files.has(`${name}/SKILL.md`)) && String(version.files.get('cloudskills/SKILL.md')) !== String(current.get('cloudskills/SKILL.md')).replaceAll('\r\n', '\n'));
    await lay(skills, new Map([...old.files, ['architecture-board/SKILL.md', `${old.files.get('architecture-board/SKILL.md')}\nOur own rule.\n`]]));
    const before = await tree(skills);
    const result = await install(application);
    assert.equal(result.status, 1); assert.match(result.stderr, /architecture-board/); assert.match(result.stderr, /already exists and differs/);
    assert.deepEqual(exact(await tree(skills)), exact(before)); assert.deepEqual(await backups(application), []);
  });
});

test('the current version with other line endings counts as installed', { timeout: 60000 }, async () => {
  for (const eol of ['\n', '\r\n']) {
    await inApplication(async (application, skills) => {
      await lay(skills, new Map([...current].map(([path, content]) => [path, String(content).replaceAll('\r\n', '\n').replaceAll('\n', eol)])));
      const before = await tree(skills); const result = await install(application);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(exact(await tree(skills)), exact(before)); assert.deepEqual(await backups(application), []);
    });
  }
});

test('the current skills are recorded, so the next release can upgrade them', async () => {
  const versions = await recordedVersions();
  assert.deepEqual(Object.keys(versions).sort(), [...skillNames].sort());
  for (const name of skillNames) {
    assert.ok(versions[name].includes(await fingerprint(join(root, skillsRoot, name))), `${name} changed: run npm run skills:record`);
    assert.equal(new Set(versions[name]).size, versions[name].length, `${name} is recorded once per version`);
  }
});

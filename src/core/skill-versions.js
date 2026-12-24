import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The skills that the installer copies into an application folder. */
export const skillNames = ['cloud-build', 'cloudskills', 'architecture-board'];

/** Identifies the content of a skill folder. Line endings do not count: Git changes them per platform. */
export async function fingerprint(path) {
  const hash = createHash('sha256');
  for (const name of (await readdir(path)).sort()) {
    const file = join(path, name);
    const stat = await lstat(file);
    if (!stat.isDirectory() && !stat.isFile()) throw new Error('Unexpected skill entry ' + file);
    const data = stat.isDirectory() ? await fingerprint(file) : (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
    hash.update(JSON.stringify([name, stat.isDirectory(), data]));
  }
  return hash.digest('hex');
}

export const versionsFile = new URL('./skill-versions.json', import.meta.url);
/**
 * The fingerprints of every released version, oldest first. The installer replaces only a version from
 * this list, so an entry that is removed can no longer be upgraded. `npm run skills:record` adds to it.
 * @returns {Promise<Record<string, string[]>>}
 */
export const recordedVersions = async () => JSON.parse(await readFile(versionsFile, 'utf8'));

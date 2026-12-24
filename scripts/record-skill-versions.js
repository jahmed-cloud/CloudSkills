// Records the current project skills, so later releases recognize and upgrade them. Run `npm run skills:record`
// after changing one; tests/installer-upgrade.test.js fails when it was forgotten. Never remove an entry.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { fingerprint, recordedVersions, skillNames, versionsFile } from '../src/core/skill-versions.js';

const versions = await recordedVersions();
for (const name of skillNames) {
  const current = await fingerprint(fileURLToPath(new URL(`../.agents/skills/${name}`, import.meta.url)));
  versions[name] ??= [];
  if (versions[name].includes(current)) continue;
  versions[name].push(current);
  console.log(`Recorded a new version of ${name}`);
}
await writeFile(versionsFile, `${JSON.stringify(versions, null, 2)}\n`);

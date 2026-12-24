// Writes docs/CHECKS.md and the settings lists in the skills from the Azure service checks. Run `npm run docs:checks` after changing a check;
// tests/service-checks.test.js fails when they differ from the checks.
import { mkdirSync, writeFileSync } from 'node:fs';
import { checksDocument, settingsLists, settingsReference } from './checks-doc.js';

writeFileSync(new URL('../docs/CHECKS.md', import.meta.url), checksDocument());
for (const path of settingsLists) {
  const file = new URL(`../${path}`, import.meta.url);
  mkdirSync(new URL('.', file), { recursive: true });
  writeFileSync(file, settingsReference());
}
console.log(`Wrote docs/CHECKS.md and ${settingsLists.join(', ')}`);

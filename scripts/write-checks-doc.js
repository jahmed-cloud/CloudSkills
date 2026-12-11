// Writes docs/CHECKS.md from the Azure service checks. Run `npm run docs:checks` after changing a check;
// tests/service-checks.test.js fails when the page and the checks differ.
import { writeFileSync } from 'node:fs';
import { checksDocument } from './checks-doc.js';

writeFileSync(new URL('../docs/CHECKS.md', import.meta.url), checksDocument());
console.log('Wrote docs/CHECKS.md');

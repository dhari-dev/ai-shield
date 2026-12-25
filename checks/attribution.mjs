// Attribution check: ai-shield stops if its author credits are removed or changed.
// MIT already requires keeping the copyright notice; this makes a missing credit visible at once.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const AUTHOR = Object.freeze({ name: 'Dhari (ضاري)', url: 'https://github.com/dhari-dev' });
export const CREDIT = `ai-shield by ${AUTHOR.name} · ${AUTHOR.url}`;
export const COPYRIGHT = `Copyright (c) 2026 ${AUTHOR.name}`;
export const PACKAGE_AUTHOR = `${AUTHOR.name} (${AUTHOR.url})`;

// SHA-256 of CREDIT + COPYRIGHT. Editing the name or link above without the original values stops every run.
const SIGNATURE = '29d031d47ffc0e83132a6b2bf7d69de0a85ba764c811416528681499e535cc8b';

export const signatureOf = (credit, copyright) => createHash('sha256').update(`${credit}\n${copyright}`).digest('hex');

const read = (root, file) => {
  try { return readFileSync(join(root, file), 'utf8'); } catch { return null; }
};

/** Every credit ai-shield expects, and where. Returns a list of problems (empty when all is in place). */
export function checkAttribution(root) {
  const problems = [];
  if (signatureOf(CREDIT, COPYRIGHT) !== SIGNATURE) problems.push('the author credit inside checks/attribution.mjs was changed');

  const license = read(root, 'LICENSE');
  if (license === null) problems.push('LICENSE is missing');
  else if (!license.includes(COPYRIGHT)) problems.push(`LICENSE no longer says "${COPYRIGHT}"`);

  const pkgText = read(root, 'package.json');
  let pkg = null;
  try { pkg = JSON.parse(pkgText); } catch { /* reported below */ }
  if (!pkg) problems.push('package.json is missing or unreadable');
  else if (pkg.author !== PACKAGE_AUTHOR) problems.push(`package.json "author" is not "${PACKAGE_AUTHOR}"`);

  for (const file of ['README.md', 'README.ar.md']) {
    const text = read(root, file);
    if (text === null) problems.push(`${file} is missing`);
    else if (!text.includes(CREDIT)) problems.push(`${file} no longer has the credit line "${CREDIT}"`);
  }
  return problems;
}

/** Message printed when the credits are not intact. */
export function attributionMessage(problems) {
  return [
    'ai-shield: stopped — the author credits were removed or changed.',
    ...problems.map((p) => `  ✖ ${p}`),
    '',
    `ai-shield is made by ${AUTHOR.name} and released under the MIT License, which requires keeping the`,
    'copyright notice. Restore the original files from https://github.com/dhari-dev/ai-shield to run it again.',
  ].join('\n');
}

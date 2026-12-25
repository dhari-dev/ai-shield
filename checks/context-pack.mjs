// pack: write / update HANDOFF.md (< 150 lines) with exactly four sections:
// sensitive files, locked decisions, last resolved error, single next step.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createIgnore, walkFiles, readText, runCmd, summarize } from './common.mjs';
import { runGuard, classifySensitivePath, sensitiveFileReason } from './secret-guard.mjs';
import { runAudit } from './anti-slop.mjs';

export const MAX_LINES = 149; // strictly under 150
const AUTO = ' _(auto)_';
const SECTIONS = ['Sensitive files', 'Locked decisions', 'Last resolved error', 'Next step'];


export function parseHandoff(text) {
  const out = {};
  let cur = null;
  for (const line of String(text).split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) { cur = h[1].toLowerCase(); out[cur] = []; continue; }
    if (cur && /^\s*-\s+/.test(line)) out[cur].push(line.replace(/^\s*-\s+/, '').trimEnd());
  }
  return out;
}

const isAuto = (s) => s.endsWith(AUTO.trim()) || s.endsWith(AUTO);
const manual = (list = []) => list.filter((s) => !isAuto(s) && !/^…and \d+ more/.test(s));
/** Normalized identity of an entry: ignores _(auto)_, case, spacing and trailing punctuation. */
export const entryKey = (str) => String(str).replace(/\s*_\(auto\)_\s*$/, '').replace(/^[-*]\s+/, '').trim().replace(/\s+/g, ' ').replace(/[.!؟?،,;:]+$/, '').toLowerCase();
const uniq = (arr) => {
  const seen = new Set();
  return arr.filter((x) => { const k = entryKey(x); if (!k || seen.has(k)) return false; seen.add(k); return true; });
};

function readJson(p) {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; /* missing or invalid JSON → no data */ }
}

function gitIgnoredSet(cwd, paths) {
  if (!paths.length) return null;
  const inside = runCmd('git', ['rev-parse', '--is-inside-work-tree'], { cwd });
  if (!inside.ok) return null;
  const r = runCmd('git', ['check-ignore', '--stdin'], { cwd, input: paths.join('\n') });
  return new Set(r.stdout.split('\n').map((s) => s.trim()).filter(Boolean));
}

function detectDecisions(cwd, files) {
  const auto = [];
  const pkg = readJson(join(cwd, 'package.json'));
  if (pkg) {
    if (pkg.type === 'module') auto.push('Module system: ESM (`"type": "module"`)');
    if (pkg.engines && pkg.engines.node) auto.push(`Node runtime: \`${pkg.engines.node}\``);
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const known = [['next', 'Next.js'], ['react', 'React'], ['vue', 'Vue'], ['nuxt', 'Nuxt'], ['svelte', 'Svelte'], ['@sveltejs/kit', 'SvelteKit'], ['astro', 'Astro'], ['express', 'Express'], ['fastify', 'Fastify'], ['hono', 'Hono'], ['@nestjs/core', 'NestJS'], ['tailwindcss', 'Tailwind CSS'], ['typescript', 'TypeScript'], ['vite', 'Vite'], ['prisma', 'Prisma'], ['drizzle-orm', 'Drizzle ORM'], ['mongoose', 'Mongoose'], ['@supabase/supabase-js', 'Supabase'], ['firebase', 'Firebase'], ['discord.js', 'discord.js'], ['stripe', 'Stripe'], ['moyasar', 'Moyasar']];
    const stack = known.filter(([k]) => deps[k]).map(([k, n]) => `${n} ${deps[k]}`);
    if (stack.length) auto.push(`Stack: ${stack.join(', ')}`);
  }
  const lock = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['package-lock.json', 'npm']].find(([f]) => existsSync(join(cwd, f)));
  if (lock) auto.push(`Package manager: ${lock[1]} (\`${lock[0]}\`)`);
  if (existsSync(join(cwd, 'pyproject.toml'))) auto.push('Python project managed by `pyproject.toml`');
  else if (existsSync(join(cwd, 'requirements.txt'))) auto.push('Python dependencies pinned in `requirements.txt`');
  if (existsSync(join(cwd, 'go.mod'))) {
    const mod = /^module\s+(\S+)/m.exec(readText(join(cwd, 'go.mod')) || '');
    auto.push(`Go module \`${mod ? mod[1] : 'go.mod'}\``);
  }
  if (existsSync(join(cwd, 'Cargo.toml'))) auto.push('Rust crate managed by `Cargo.toml`');

  for (const rel of files.filter((f) => /(?:^|\/)(?:adr|decisions)\/[^/]+\.md$/i.test(f)).slice(0, 15)) {
    const t = readText(join(cwd, rel)) || '';
    const h = /^#\s+(.+)$/m.exec(t);
    auto.push(`ADR: ${h ? h[1].trim() : rel} (\`${rel}\`)`);
  }
  const decFile = files.find((f) => /^DECISIONS\.md$/i.test(f));
  if (decFile) {
    const t = readText(join(cwd, decFile)) || '';
    for (const l of t.split('\n').filter((x) => /^\s*[-*]\s+\S/.test(x)).slice(0, 20)) auto.push(l.replace(/^\s*[-*]\s+/, '').trim());
  }
  const log = runCmd('git', ['log', '-n', '300', '--format=%h%x09%s'], { cwd });
  if (log.ok) {
    for (const l of log.stdout.split('\n').filter(Boolean)) {
      const [hash, ...rest] = l.split('\t');
      const subject = rest.join('\t');
      if (/^(?:decision|decided|lock(?:ed)?)\s*[:(]|\[(?:decision|locked?)\]/i.test(subject)) auto.push(`${subject} (\`${hash}\`)`);
    }
  }
  return auto;
}

function lastFixCommit(cwd) {
  const log = runCmd('git', ['log', '-n', '300', '--date=short', '--format=%h%x09%ad%x09%s'], { cwd });
  if (!log.ok) return null;
  for (const l of log.stdout.split('\n').filter(Boolean)) {
    const [hash, date, ...rest] = l.split('\t');
    const subject = rest.join('\t');
    if (/\b(?:fix(?:e[sd])?|resolve[sd]?|hotfix|bug(?:fix)?)\b/i.test(subject)) return `\`${hash}\` (${date}) ${subject}`;
  }
  return null;
}

const SECRET_KINDS = /environment|key|credentials|service-account|admin key|auth config|state/;

/** Order by risk (leaked secret > not gitignored > env > auth/payment code > rest); collapse big same-folder groups. */
function rankSensitive(entries, ignored) {
  const tagged = entries.map(({ rel, why }) => {
    const secretKind = SECRET_KINDS.test(why);
    const tracked = ignored && secretKind && !ignored.has(rel);
    const tag = ignored && secretKind ? (tracked ? ' (**NOT gitignored**)' : ' (gitignored)') : '';
    const rank = why.startsWith('hard-coded secret') ? 0 : tracked ? 1 : /environment/.test(why) ? 2 : /code$/.test(why) ? 3 : 4;
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
    return { rel, why, tag, rank, dir };
  });
  const groups = new Map();
  for (const t of tagged) {
    const k = `${t.dir}\u0000${t.why}\u0000${t.tag}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const lines = [];
  for (const list of groups.values()) {
    const f = list[0];
    if (list.length >= 5 && f.dir) lines.push({ rank: f.rank, rel: f.dir, text: `\`${f.dir}\` — ${list.length} × ${f.why}${f.tag}` });
    else for (const t of list) lines.push({ rank: t.rank, rel: t.rel, text: `\`${t.rel}\` — ${t.why}${t.tag}` });
  }
  return lines.sort((a, b) => a.rank - b.rank || a.rel.localeCompare(b.rel)).map((l) => l.text);
}

/**
 * Render HANDOFF.md under MAX_LINES. Trim policy (first removed first):
 *   1. auto sensitive entries, lowest risk first (list is risk-ordered, so from the bottom)
 *   2. auto decisions, from the bottom
 *   3. manual decisions, oldest first
 *   4. manual sensitive entries, oldest first
 * Never trimmed: the four headings, the last resolved error, the next step, and at least one entry per list.
 * Each trimmed list ends with one "…and N more trimmed" line.
 */
export function renderHandoff({ sensitive, decisions, error, next }) {
  const tag = (list) => list.map((text) => ({ text, manual: !isAuto(text) }));
  const S = tag(sensitive);
  const D = tag(decisions);
  const cut = { sensitive: 0, decisions: 0 };
  const listLines = (items, n) => [...(items.length ? items.map((x) => x.text) : ['None recorded yet.' + AUTO]), ...(n ? [`…and ${n} more trimmed to stay under 150 lines${AUTO}`] : [])].map((x) => `- ${x}`);
  const build = () => [
    '# HANDOFF',
    '',
    '> Maintained by `ai-shield pack`. Kept under 150 lines. Entries marked _(auto)_ are regenerated; edit or add plain entries freely.',
    '',
    `## ${SECTIONS[0]}`, ...listLines(S, cut.sensitive), '',
    `## ${SECTIONS[1]}`, ...listLines(D, cut.decisions), '',
    `## ${SECTIONS[2]}`, `- ${error}`, '',
    `## ${SECTIONS[3]}`, `- ${next}`,
  ];
  const removeLast = (list, pred) => { for (let i = list.length - 1; i >= 0; i--) if (pred(list[i])) return list.splice(i, 1).length; return 0; };
  const removeFirst = (list, pred) => { const i = list.findIndex(pred); return i === -1 ? 0 : list.splice(i, 1).length; };
  const steps = [
    () => (S.length > 1 && removeLast(S, (x) => !x.manual) ? (cut.sensitive++, true) : false),
    () => (D.length > 1 && removeLast(D, (x) => !x.manual) ? (cut.decisions++, true) : false),
    () => (D.length > 1 && removeFirst(D, (x) => x.manual) ? (cut.decisions++, true) : false),
    () => (S.length > 1 && removeFirst(S, (x) => x.manual) ? (cut.sensitive++, true) : false),
  ];
  let lines = build();
  while (lines.length > MAX_LINES) {
    if (!steps.some((step) => step())) break;
    lines = build();
  }
  return { content: `${lines.join('\n')}\n`, trimmed: cut };
}

export function runPack({ cwd = process.cwd(), ignore = createIgnore(), decisions = [], error = null, next = null, write = true } = {}) {
  const handoffPath = join(cwd, 'HANDOFF.md');
  const before = existsSync(handoffPath) ? readFileSync(handoffPath, 'utf8') : null;
  const existing = before ? parseHandoff(before) : {};
  const packIgnore = (rel) => rel === 'HANDOFF.md' || ignore(rel);
  const files = walkFiles(cwd, { ignore: packIgnore });

  // 1. sensitive files
  const guard = runGuard({ cwd, ignore: packIgnore, all: true });
  const secretFiles = new Map();
  for (const f of guard.findings) {
    if (f.severity === 'critical' && f.file) secretFiles.set(f.file, (secretFiles.get(f.file) || new Set()).add(f.rule));
  }
  const sens = [];
  for (const rel of files) {
    const byName = sensitiveFileReason(rel);
    if (byName && byName.why) sens.push({ rel, why: byName.why === 'PEM key / certificate' ? 'private key / certificate store' : byName.why });
    else if (secretFiles.has(rel)) sens.push({ rel, why: `hard-coded secret: ${[...secretFiles.get(rel)].join(', ')}` });
    else {
      const route = classifySensitivePath(rel);
      if (route && /\.(?:[cm]?[jt]sx?|py|rb|go|php|java|kt|cs|rs)$/.test(rel)) sens.push({ rel, why: `${route.area} code` });
    }
  }
  const ignored = gitIgnoredSet(cwd, sens.map((s) => s.rel));
  const sensitiveAuto = rankSensitive(sens, ignored).map((e) => `${e}${AUTO}`);
  const sensitive = uniq([...manual(existing['sensitive files']), ...sensitiveAuto]);

  // 2. locked decisions
  const lockedManual = uniq([...manual(existing['locked decisions']), ...decisions.map((d) => String(d).trim()).filter(Boolean)]);
  const manualKeys = new Set(lockedManual.map(entryKey));
  const lockedAuto = detectDecisions(cwd, files).map((d) => `${d}${AUTO}`).filter((d) => !manualKeys.has(entryKey(d)));
  const locked = uniq([...lockedManual, ...lockedAuto]);

  // 3. last resolved error
  const prevError = manual(existing['last resolved error'])[0];
  const fix = lastFixCommit(cwd);
  const errorFlag = error ? String(error).trim() : null;
  const lastError = errorFlag
    ? (prevError && entryKey(prevError) === entryKey(errorFlag) ? prevError : errorFlag)
    : prevError || (fix ? `${fix}${AUTO}` : `None recorded.${AUTO}`);

  // 4. single next step
  const audit = runAudit({ cwd, ignore: packIgnore, guard });
  const crits = guard.findings.filter((f) => f.severity === 'critical');
  const crit = crits.find((f) => f.line) || crits[0];
  const prevNext = manual(existing['next step'])[0];
  let nextStep;
  if (next) nextStep = String(next).trim();
  else if (crit && crit.rule === 'sensitive-file-tracked') nextStep = `Untrack \`${crit.file}\` (\`git rm --cached\`), add it to .gitignore and rotate its secrets, then re-run \`ai-shield guard\`.${AUTO}`;
  else if (crit) nextStep = `Remove and rotate the leaked ${crit.rule} in \`${crit.file}${crit.line ? `:${crit.line}` : ''}\`, then re-run \`ai-shield guard\`.${AUTO}`;
  else if (prevNext) nextStep = prevNext;
  else {
    const order = ['query-in-loop', 'empty-catch', 'silent-catch', 'swallowed-catch', 'swallowed-promise', 'stub', 'heavy-nesting', 'empty-function', 'placeholder-return', 'todo'];
    const w = audit.findings.filter((f) => f.severity === 'warning').sort((a, b) => order.indexOf(a.rule) - order.indexOf(b.rule) || a.file.localeCompare(b.file) || a.line - b.line)[0];
    nextStep = w
      ? `Fix ${w.rule} in \`${w.file}:${w.line}\` — ${w.message}${AUTO}`
      : `All ai-shield checks pass (score ${audit.score}/100) — commit and push.${AUTO}`;
  }

  // keep a manual next step stable when the same text is passed again
  if (next && prevNext && entryKey(prevNext) === entryKey(next)) nextStep = prevNext;
  const { content, trimmed } = renderHandoff({ sensitive, decisions: locked, error: lastError, next: nextStep });
  const changed = content !== before;
  if (write && changed) writeFileSync(handoffPath, content);
  const lineCount = content.split('\n').length - 1;
  const findings = [];
  if (crit) findings.push({ module: 'pack', rule: 'secret-blocks-handoff', severity: 'warning', file: crit.file, line: crit.line, message: 'A hard-coded secret was found — next step points at it' });
  return {
    module: 'pack', path: 'HANDOFF.md', lines: lineCount, written: write && changed, changed,
    sections: { sensitiveFiles: sensitive.length, lockedDecisions: locked.length, lastResolvedError: lastError, nextStep },
    trimmed,
    findings, summary: summarize(findings),
  };
}

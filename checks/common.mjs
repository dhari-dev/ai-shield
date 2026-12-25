// Shared, dependency-free helpers used by every ai-shield module.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

export const DEFAULT_IGNORE_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', '.next', '.nuxt', '.svelte-kit',
  '.output', 'out', 'coverage', '.turbo', '.vercel', '.netlify', '.cache', '.parcel-cache',
  'vendor', '__pycache__', '.venv', 'venv', '.tox', 'target', 'shorts_out',
]);

export const MAX_FILE_BYTES = 2 * 1024 * 1024;

export const toPosix = (p) => String(p).split(sep).join('/');

export function extOf(name) {
  const base = String(name).split('/').pop();
  const i = base.lastIndexOf('.');
  return i <= 0 ? '' : base.slice(i).toLowerCase();
}

export function globToRegExp(glob) {
  let body = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        body += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else body += '[^/]*';
    } else if (c === '?') body += '[^/]';
    else body += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`(?:^|/)${body}(?:/|$)`);
}

export const IGNORE_FILE = '.ai-shieldignore';

/** Read .ai-shieldignore (gitignore-like: one glob per line, # comments, !negation, leading / anchors). */
export function loadIgnoreFile(cwd) {
  const text = readText(join(cwd, IGNORE_FILE));
  if (text == null) return [];
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

/**
 * Build an ignore predicate from --ignore values and .ai-shieldignore lines
 * (comma separated, repeatable, globs allowed, "!pattern" re-includes, even a default dir).
 */
export function createIgnore(patterns = []) {
  const list = [].concat(patterns || [])
    .flatMap((p) => String(p).split(','))
    .map((x) => x.trim())
    .filter(Boolean);
  const norm = (x) => toPosix(x).replace(/^\.?\//, '').replace(/\/+$/, '');
  const positive = list.filter((x) => !x.startsWith('!')).map(norm).filter(Boolean);
  const negative = list.filter((x) => x.startsWith('!')).map((x) => norm(x.slice(1))).filter(Boolean);
  const pos = positive.map(globToRegExp);
  const neg = negative.map(globToRegExp);
  const fn = (rel) => {
    const p = toPosix(rel).replace(/^\.\//, '');
    if (neg.some((r) => r.test(p))) return false;
    if (negative.some((n) => n.startsWith(`${p}/`))) return false; // keep walking toward a re-included path
    if (p.split('/').some((seg) => DEFAULT_IGNORE_DIRS.has(seg))) return true;
    return pos.some((r) => r.test(p));
  };
  fn.patterns = [...positive, ...negative.map((x) => `!${x}`)];
  return fn;
}

/** Recursively list files (posix, relative to root), sorted, skipping symlinks and ignored paths. */
export function walkFiles(root, { ignore = createIgnore(), exts = null, filter = null } = {}) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const relDir = stack.pop();
    let entries;
    try {
      entries = readdirSync(relDir ? join(root, relDir) : root, { withFileTypes: true });
    } catch {
      continue; // unreadable directory (permissions / race) — skip it, keep walking
    }
    for (const e of entries) {
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (ignore(rel)) continue;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) stack.push(rel);
      else if (e.isFile()) {
        if (exts && !exts.has(extOf(e.name))) continue;
        if (filter && !filter(rel)) continue;
        out.push(rel);
      }
    }
  }
  return out.sort();
}

/** Read a UTF-8 text file; returns null for binary or oversized files. */
export function readText(abs, maxBytes = MAX_FILE_BYTES) {
  try {
    const st = statSync(abs);
    if (!st.isFile() || st.size > maxBytes) return null;
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8000).includes(0)) return null;
    return buf.toString('utf8');
  } catch {
    return null; // contract: null means "not scannable" (deleted, unreadable, special file)
  }
}

/** Map a character index to a 1-based line number. */
export function lineLocator(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  const fn = (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  fn.lineText = (index) => {
    const ln = fn(index);
    const s = starts[ln - 1];
    const e = ln < starts.length ? starts[ln] - 1 : text.length;
    return text.slice(s, e).replace(/\r$/, '');
  };
  return fn;
}

export function runCmd(cmd, args = [], { cwd, input, timeout = 120000 } = {}) {
  const r = spawnSync(cmd, args, {
    cwd, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout, windowsHide: true,
  });
  return {
    ok: !r.error && r.status === 0,
    status: r.status,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    error: r.error ? r.error.code || String(r.error.message) : null,
  };
}

export function commandVersion(cmd, args = ['--version']) {
  const r = runCmd(cmd, args, { timeout: 15000 });
  if (r.error) return null;
  const first = (r.stdout || r.stderr).split(/\r?\n/).find((l) => l.trim());
  return r.ok ? (first || '').trim() : null;
}

export function summarize(findings) {
  const s = { critical: 0, warning: 0, info: 0, total: findings.length };
  for (const f of findings) s[f.severity] = (s[f.severity] || 0) + 1;
  return s;
}

export function truncate(str, max = 200) {
  const s = String(str).trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function shellQuote(s) {
  const str = String(s);
  return /^[\w@%+=:,./-]+$/.test(str) ? str : `'${str.replace(/'/g, `'\\''`)}'`;
}

export function shannonEntropy(s) {
  if (!s) return 0;
  const freq = new Map();
  for (const ch of s) freq.set(ch, (freq.get(ch) || 0) + 1);
  let h = 0;
  for (const n of freq.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

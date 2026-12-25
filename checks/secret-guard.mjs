// guard: pre-commit / pre-push scan of git changes for leaked secrets, external
// network calls and edits to auth / session / payment (Moyasar, Tap) code.
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  createIgnore, walkFiles, readText, runCmd, summarize, truncate, shannonEntropy,
} from './common.mjs';

const PLACEHOLDER_RE = /^(?:x{3,}|\*{3,}|\.{3,}|<[^>]*>|\$\{[^}]*\}|\{\{[^}]*\}\}|%[^%]*%|\$[A-Za-z_][A-Za-z0-9_]*)$|example|changeme|change_me|placeholder|your[_-]|dummy|xxxx|redacted|sample|process\.env|import\.meta\.env|os\.environ/i;
const LOCAL_HOST_RE = /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|host\.docker\.internal|[\w-]+\.local)(?::\d+)?$/i;

export function redact(value) {
  const v = String(value || '');
  if (v.length <= 8) return '*'.repeat(Math.max(v.length, 4));
  return `${v.slice(0, 4)}********[redacted:${v.length}]`;
}

export const SECRET_RULES = [
  {
    id: 'private-key', name: 'Private key block',
    re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g,
    redact: (m) => m[0],
  },
  { id: 'aws-access-key', name: 'AWS access key id', re: /(?<![A-Z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])/g },
  { id: 'anthropic-api-key', name: 'Anthropic API key', re: /(?<![\w-])sk-ant-[A-Za-z0-9_-]{20,}/g },
  { id: 'openai-api-key', name: 'OpenAI API key', re: /(?<![\w-])sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g },
  { id: 'github-token', name: 'GitHub token', re: /(?<![\w])(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/g },
  { id: 'payment-secret-key', name: 'Payment secret key (Moyasar / Tap / Stripe)', re: /(?<![\w])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { id: 'google-api-key', name: 'Google API key', re: /(?<![\w-])AIza[0-9A-Za-z_-]{35}(?![\w-])/g },
  { id: 'slack-token', name: 'Slack token', re: /(?<![\w-])xox[abposr]-[A-Za-z0-9-]{10,}/g },
  {
    id: 'discord-webhook', name: 'Discord webhook URL',
    re: /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{60,70}/g,
    redact: (m) => m[0].replace(/\/[A-Za-z0-9_-]{60,70}$/, '/********[redacted]'),
  },
  {
    id: 'discord-bot-token', name: 'Discord bot token',
    re: /(?<![\w-])[MNO][A-Za-z\d_-]{23,27}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,40}(?![\w-])/g,
  },
  {
    id: 'database-uri', name: 'Database URI with credentials',
    re: /(?<![\w+.-])(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?|mssql|sqlserver|cockroachdb):\/\/([^\s:@/'"`]+):([^\s@'"`]+)@([^\s'"`<>]+)/g,
    check: (m) => {
      if (PLACEHOLDER_RE.test(m[3]) || /^(?:pass(?:word)?|pwd|secret)$/i.test(m[3])) return null;
      const host = m[4].split(/[/?#]/)[0].split(',')[0];
      return { severity: LOCAL_HOST_RE.test(host) ? 'warning' : 'critical' };
    },
    redact: (m) => `${m[1]}://${m[2]}:********@${m[4]}`,
  },
  {
    id: 'bearer-token', name: 'Bearer token in Authorization header',
    re: /\bBearer\s+([A-Za-z0-9\-._~+/]{20,}=*)/dg,
    group: 1,
    check: (m, value) => (PLACEHOLDER_RE.test(value) ? null : { severity: shannonEntropy(value) >= 3.5 ? 'critical' : 'warning' }),
  },
  {
    id: 'aws-secret-key', name: 'AWS secret access key',
    re: /\baws_?secret_?access_?key\b['"]?\s*[:=]\s*['"]?([A-Za-z0-9/+=]{40})(?![A-Za-z0-9/+=])/dgi,
    group: 1,
  },
  { id: 'npm-token', name: 'npm access token', re: /(?<![\w])npm_[A-Za-z0-9]{36}(?![\w])/g },
  {
    id: 'registry-auth-token', name: 'Package registry auth token (.npmrc / .yarnrc)',
    re: /_auth(?:Token)?\s*=\s*([^\s$'"][^\s'"]{15,})/dg,
    group: 1,
    check: (m, value) => (PLACEHOLDER_RE.test(value) ? null : { severity: 'critical' }),
  },
  { id: 'gcp-service-account', name: 'Google service-account key file', re: /"private_key_id"\s*:\s*"([a-f0-9]{40})"/dg, group: 1 },
  {
    id: 'jwt', name: 'JSON Web Token',
    re: /(?<![\w-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    check: () => ({ severity: 'warning' }),
  },
  {
    id: 'hardcoded-secret', name: 'Hard-coded credential',
    re: /\b([A-Za-z0-9_]*(?:api[_-]?key|apikey|secret|token|passwd|password|private[_-]?key|access[_-]?key|auth[_-]?key|client[_-]?secret)[A-Za-z0-9_]*)\b['"]?\s*[:=]\s*(['"`])([^'"`\s]{12,})\2/dgi,
    group: 3,
    skipFile: /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock|composer\.lock|Cargo\.lock|poetry\.lock)$/,
    check: (m, value) => {
      if (PLACEHOLDER_RE.test(value) || /^https?:\/\//i.test(value)) return null;
      return { severity: shannonEntropy(value) >= 3 ? 'critical' : 'warning' };
    },
  },
];

/** Scan one line for secrets. Returns hits with redacted values (raw value kept internally only). */
export function scanSecretsInLine(line, file = '') {
  if (/ai-shield-ignore/.test(line)) return [];
  const hits = [];
  const taken = [];
  const overlaps = (s, e) => taken.some(([a, b]) => s < b && e > a);
  for (const rule of SECRET_RULES) {
    if (rule.skipFile && rule.skipFile.test(file)) continue;
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(line))) {
      if (m[0].length === 0) { rule.re.lastIndex++; continue; }
      const value = rule.group ? m[rule.group] : m[0];
      const start = rule.group ? m.indices[rule.group][0] : m.index;
      if (overlaps(m.index, m.index + m[0].length)) continue;
      const verdict = rule.check ? rule.check(m, value) : { severity: 'critical' };
      if (!verdict) continue;
      taken.push([m.index, m.index + m[0].length]);
      hits.push({
        rule: rule.id, name: rule.name, start, end: start + value.length,
        matchStart: m.index, matchEnd: m.index + m[0].length,
        severity: verdict.severity,
        redacted: rule.redact ? rule.redact(m, value) : redact(value),
      });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** Replace every secret on the line with its redacted form. */
export function redactLine(line, hits = scanSecretsInLine(line)) {
  let out = line;
  for (const h of [...hits].sort((a, b) => b.start - a.start)) {
    const whole = h.rule === 'database-uri' || h.rule === 'discord-webhook' || h.rule === 'private-key';
    const s = whole ? h.matchStart : h.start;
    const e = whole ? h.matchEnd : h.end;
    out = out.slice(0, s) + h.redacted + out.slice(e);
  }
  return out;
}

// ---------------------------------------------------------------- network calls
function classifyTarget(rawArg) {
  const arg = String(rawArg || '').trim();
  if (!arg) return null;
  const q = arg[0];
  if (q === '"' || q === "'" || q === '`') {
    const close = arg.indexOf(q, 1);
    const lit = close === -1 ? arg.slice(1) : arg.slice(1, close);
    const head = q === '`' ? lit.split('${')[0] : lit;
    const abs = /^(?:https?:|wss?:)?\/\/([^/?#'"`$]+)/i.exec(head);
    if (abs) return LOCAL_HOST_RE.test(abs[1]) ? null : { kind: 'external', host: abs[1] };
    // `${BASE_URL}/x` — destination decided at runtime
    if (q === '`' && head === '' && lit.startsWith('${')) return { kind: 'dynamic', host: null };
    return null; // relative literal such as '/api/x' or './data.json'
  }
  if (/^new\s+URL\s*\(\s*['"`]https?:\/\/([^/'"`]+)/i.test(arg)) {
    const host = /https?:\/\/([^/'"`]+)/i.exec(arg)[1];
    return LOCAL_HOST_RE.test(host) ? null : { kind: 'external', host };
  }
  return { kind: 'dynamic', host: null };
}

const CALL_RULES = [
  { id: 'fetch', re: /(?<![\w$])fetch\s*\(\s*([^,)]*)/g },
  { id: 'axios', re: /\baxios(?:\s*\.\s*(?:get|post|put|patch|delete|head|options|request))?\s*\(\s*([^,)]*)/g },
  { id: 'http-client', re: /\b(?:got|ky|superagent|needle|ofetch)(?:\s*\.\s*(?:get|post|put|patch|delete))?\s*\(\s*([^,)]*)/g },
  { id: 'node-http', re: /\bhttps?\s*\.\s*(?:request|get)\s*\(\s*([^,)]*)/g },
  { id: 'python-http', re: /\b(?:requests|httpx)\s*\.\s*(?:get|post|put|patch|delete|head|request)\s*\(\s*([^,)]*)/g },
];
const ALWAYS_RULES = [
  { id: 'websocket', re: /\bnew\s+(?:WebSocket|EventSource)\s*\(/g, msg: 'Opens a persistent network connection' },
  { id: 'xhr', re: /\bnew\s+XMLHttpRequest\s*\(/g, msg: 'Raw XMLHttpRequest network call' },
  { id: 'beacon', re: /\bnavigator\s*\.\s*sendBeacon\s*\(/g, msg: 'sendBeacon ships data to a remote endpoint' },
  { id: 'urllib', re: /\burllib(?:\.request|2)?\s*\.\s*urlopen\s*\(/g, msg: 'urllib network call' },
  { id: 'shell-download', re: /(?:^|[\s;&|`(])(?:curl|wget)\s+[^\n]*https?:\/\//g, msg: 'Shell download / upload command' },
];
const PAYMENT_CODE_RE = /\b(?:api\.moyasar\.com|moyasar|api\.tap\.company|tap\.company|gosell|tap[-_]?payments?|api\.stripe\.com)\b/i;

export function scanNetworkInLine(line) {
  const t = line.trim();
  if (/^(?:\/\/|\*|#|<!--)/.test(t) || /ai-shield-ignore/.test(line)) return [];
  const out = [];
  for (const rule of CALL_RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(line))) {
      const target = classifyTarget(m[1]);
      if (!target) continue;
      out.push({
        rule: target.kind === 'external' ? 'external-network-call' : 'dynamic-network-call',
        column: m.index + 1,
        message: target.kind === 'external'
          ? `${rule.id}() to external host ${target.host}`
          : `${rule.id}() with a dynamic URL — verify the destination is trusted`,
      });
    }
  }
  for (const rule of ALWAYS_RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(line))) out.push({ rule: 'external-network-call', column: m.index + 1, message: rule.msg });
  }
  if (PAYMENT_CODE_RE.test(line)) {
    out.push({ rule: 'payment-provider-code', column: 1, message: 'Touches payment provider integration (Moyasar / Tap / Stripe) — review amounts, signatures and webhooks' });
  }
  return out;
}

// --------------------------------------------------------- sensitive routes
const AUTH_WORDS = 'auth|authentication|authorize|oauth|login|logout|signin|sign-in|signup|sign-up|register|session|sessions|jwt|token|tokens|password|passwords|middleware|nextauth|next-auth|clerk|permissions?|rbac';
const PAY_WORDS = 'payment|payments|pay|checkout|billing|invoice|invoices|subscription|subscriptions|webhook|webhooks|stripe|moyasar|tap|tap-payments|wallet|refund|refunds';
export const SENSITIVE_PATH_RE = new RegExp(`(^|[/._-])(${AUTH_WORDS}|${PAY_WORDS})([/._-]|$)`, 'i');
const PAY_RE = new RegExp(`^(?:${PAY_WORDS})$`, 'i');

export function classifySensitivePath(rel) {
  const m = SENSITIVE_PATH_RE.exec(rel);
  if (!m) return null;
  return { area: PAY_RE.test(m[2]) ? 'payment' : 'auth/session', keyword: m[2].toLowerCase() };
}

// ------------------------------------------------------------ sensitive files
export const SENSITIVE_FILE_RULES = [
  { re: /^\.env(?:\..+)?$/i, why: 'environment secrets', skip: (b) => /\.(?:example|sample|template|dist|defaults?)$/i.test(b) },
  { re: /\.(?:key|p12|pfx|jks|keystore|ppk|asc|gpg)$/i, why: 'private key / certificate store' },
  { re: /\.pem$/i, why: 'PEM key / certificate', contentCheck: true },
  { re: /^id_(?:rsa|dsa|ecdsa|ed25519)$/i, why: 'SSH private key' },
  { re: /^(?:credentials?|secrets?)(?:\.[\w-]+)?$/i, why: 'credentials file' },
  { re: /service[-_]?account.*\.json$/i, why: 'cloud service-account key' },
  { re: /firebase-adminsdk.*\.json$/i, why: 'Firebase admin key' },
  { re: /^\.(?:npmrc|pypirc|netrc|htpasswd|dockercfg)$/i, why: 'registry / auth config', contentCheck: true },
  { re: /^(?:terraform\.tfstate(?:\.backup)?|\.terraformrc)$/i, why: 'infrastructure state with secrets' },
];

export function sensitiveFileReason(rel) {
  const base = rel.split('/').pop();
  const rule = SENSITIVE_FILE_RULES.find((r) => r.re.test(base) && !(r.skip && r.skip(base)));
  return rule || null;
}

const GITIGNORE_PROBES = ['.env', '.env.local', '.env.production', 'private.key', 'server.pem', 'service-account.json'];

function gitLines(cwd, args, input) {
  const r = runCmd('git', ['-c', 'core.quotePath=false', ...args], { cwd, input });
  return r.ok || r.status === 1 ? r.stdout.split('\n').map((x) => x.trim()).filter(Boolean) : [];
}

/** Check that .env / key / credential files are gitignored and never tracked. */
export function checkSensitiveFiles(cwd, ignore = createIgnore(), { isRepo = null } = {}) {
  const findings = [];
  const repo = isRepo ?? runCmd('git', ['rev-parse', '--is-inside-work-tree'], { cwd }).stdout.trim() === 'true';
  if (!repo) {
    for (const rel of walkFiles(cwd, { ignore })) {
      const rule = sensitiveFileReason(rel);
      if (rule) findings.push({ module: 'guard', rule: 'sensitive-file', severity: 'info', file: rel, line: null, message: `${rule.why} — not a git repo; make sure it is excluded from version control` });
    }
    return findings;
  }
  const tracked = new Set(gitLines(cwd, ['ls-files']));
  const untracked = gitLines(cwd, ['ls-files', '--others', '--exclude-standard']);
  for (const rel of [...tracked, ...untracked].sort()) {
    if (ignore(rel)) continue;
    const rule = sensitiveFileReason(rel);
    if (!rule) continue;
    let severity = 'critical';
    if (rule.contentCheck) {
      const text = readText(join(cwd, rel)) || '';
      const hasSecret = /PRIVATE KEY-----/.test(text) || scanSecretLines(text, rel).length > 0;
      if (!hasSecret) severity = 'warning';
    }
    if (tracked.has(rel)) {
      findings.push({ module: 'guard', rule: 'sensitive-file-tracked', severity, file: rel, line: null, message: `${rule.why} is tracked/staged in git — run \`git rm --cached ${rel}\`, add it to .gitignore and rotate its secrets` });
    } else {
      findings.push({ module: 'guard', rule: 'sensitive-file-not-ignored', severity: severity === 'critical' ? 'warning' : 'info', file: rel, line: null, message: `${rule.why} is not in .gitignore — one \`git add -A\` away from a leak` });
    }
  }
  const notIgnored = GITIGNORE_PROBES.filter((p) => gitLines(cwd, ['check-ignore', '--no-index', p]).length === 0);
  if (notIgnored.length) {
    findings.push({ module: 'guard', rule: 'gitignore-gaps', severity: 'info', file: '.gitignore', line: null, message: `.gitignore does not cover: ${notIgnored.join(', ')} — add: .env* !.env.example *.pem *.key service-account*.json` });
  }
  return findings;
}

function scanSecretLines(text, rel) {
  const out = [];
  text.split('\n').forEach((l) => { out.push(...scanSecretsInLine(l, rel)); });
  return out;
}

// ---------------------------------------------------------------- git
/** Parse a -U0 unified diff into added line numbers and removed lines per file. */
export function parseDiff(diffText) {
  const added = new Map();
  const removed = new Map();
  let oldFile = null;
  let newFile = null;
  let oldLeft = 0;
  let newLeft = 0;
  let oldNo = 0;
  let newNo = 0;
  const clean = (p) => {
    let x = p.trim();
    if (x.startsWith('"') && x.endsWith('"')) x = x.slice(1, -1);
    return x === '/dev/null' ? null : x.replace(/^[ab]\//, '');
  };
  const keyOf = () => newFile || oldFile;
  for (const line of diffText.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      const tag = line[0];
      if (tag === '-' && oldLeft > 0) {
        if (!removed.has(keyOf())) removed.set(keyOf(), []);
        removed.get(keyOf()).push({ line: oldNo++, text: line.slice(1) });
        oldLeft--;
        continue;
      }
      if (tag === '+' && newLeft > 0) {
        if (!added.has(keyOf())) added.set(keyOf(), new Set());
        added.get(keyOf()).add(newNo++);
        newLeft--;
        continue;
      }
      if (tag === '\\') continue;
      if (tag === ' ') { oldNo++; newNo++; oldLeft--; newLeft--; continue; }
    }
    if (line.startsWith('diff --git ')) { oldFile = null; newFile = null; oldLeft = 0; newLeft = 0; continue; }
    if (line.startsWith('--- ')) { oldFile = clean(line.slice(4)); continue; }
    if (line.startsWith('+++ ')) {
      newFile = clean(line.slice(4));
      if (newFile && !added.has(newFile)) added.set(newFile, new Set());
      continue;
    }
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      oldNo = Number(h[1]);
      oldLeft = h[2] === undefined ? 1 : Number(h[2]);
      newNo = Number(h[3]);
      newLeft = h[4] === undefined ? 1 : Number(h[4]);
    }
  }
  return { added, removed };
}

export function collectChanges(cwd, { staged = false } = {}) {
  const inside = runCmd('git', ['rev-parse', '--is-inside-work-tree'], { cwd });
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    return { mode: 'working-tree', files: null, added: null, removed: new Map(), isRepo: false, note: inside.error === 'ENOENT' ? 'git not installed — scanned whole working tree' : 'not a git repository — scanned whole working tree' };
  }
  const hasHead = runCmd('git', ['rev-parse', '--verify', '-q', 'HEAD'], { cwd }).ok;
  const base = staged || !hasHead ? ['--cached'] : ['HEAD'];
  const common = ['-c', 'core.quotePath=false', 'diff', '--relative', '--no-color', '--no-ext-diff', '--no-renames'];
  const names = runCmd('git', [...common, '--name-only', '--diff-filter=ACMT', ...base], { cwd });
  const diff = runCmd('git', [...common, '-U0', ...base], { cwd });
  const { added, removed } = parseDiff(diff.stdout);
  const files = new Set(names.stdout.split('\n').map((x) => x.trim()).filter(Boolean));
  if (!staged) {
    for (const f of gitLines(cwd, ['ls-files', '--others', '--exclude-standard'])) {
      files.add(f);
      added.set(f, 'all');
    }
  }
  const note = staged ? 'staged changes (index) — what this commit will contain'
    : hasHead ? 'changes vs HEAD + untracked' : 'no commits yet — staged + untracked';
  return { mode: staged ? 'git-staged' : 'git-diff', files: [...files].sort(), added, removed, isRepo: true, note };
}

function readStaged(cwd, rel) {
  const r = runCmd('git', ['show', `:./${rel}`], { cwd });
  if (!r.ok || r.stdout.includes('\u0000')) return null;
  return r.stdout;
}

// ---------------------------------------------------------------- runner
const DOWNGRADE = { critical: 'warning', warning: 'info', info: 'info' };

function lineFindings(line, n, rel, inDiff, diffMode) {
  const out = [];
  const hits = scanSecretsInLine(line, rel);
  const snippet = hits.length ? truncate(redactLine(line, hits)) : '';
  for (const h of hits) {
    const preExisting = diffMode && !inDiff;
    out.push({
      module: 'guard', rule: h.rule, severity: preExisting ? DOWNGRADE[h.severity] : h.severity, file: rel, line: n, column: h.start + 1,
      message: preExisting ? `${h.name} already in this file (unchanged line, likely in git history) — rotate it` : `${h.name} detected in ${diffMode ? 'an added line' : 'file'}`,
      match: h.redacted, snippet, inDiff,
    });
  }
  if (!inDiff) return out;
  for (const net of scanNetworkInLine(line)) {
    out.push({
      module: 'guard', rule: net.rule, severity: 'warning', file: rel, line: n, column: net.column,
      message: net.message, snippet: truncate(redactLine(line)), inDiff: true,
    });
  }
  return out;
}

function scanLines(text, rel, isAdded, findings, diffMode) {
  let changed = 0;
  text.split('\n').forEach((rawLine, i) => {
    const n = i + 1;
    const inDiff = isAdded(n);
    if (inDiff) changed++;
    findings.push(...lineFindings(rawLine.replace(/\r$/, ''), n, rel, inDiff, diffMode));
  });
  return changed;
}

function removedLineFindings(rel, line, text) {
  return scanSecretsInLine(text, rel).map((h) => ({
    module: 'guard', rule: 'secret-removed', severity: 'info', file: rel, line, column: h.start + 1,
    message: `${h.name} removed in this diff (old line ${line}) — not blocking, but it stays in git history: rotate it`,
    match: h.redacted, inDiff: false, removedLine: true,
  }));
}

function removedFindings(removed, ignore) {
  const out = [];
  for (const [rel, lines] of removed) {
    if (!rel || ignore(rel)) continue;
    for (const { line, text } of lines) out.push(...removedLineFindings(rel, line, text));
  }
  return out;
}

export function runGuard({ cwd = process.cwd(), ignore = createIgnore(), all = false, staged = false } = {}) {
  const changes = all ? { mode: 'all', files: null, added: null, removed: new Map(), isRepo: null, note: 'full working tree (--all)' } : collectChanges(cwd, { staged });
  const diffMode = changes.mode === 'git-diff' || changes.mode === 'git-staged';
  const files = changes.files ? changes.files.filter((f) => !ignore(f)) : walkFiles(cwd, { ignore });
  const findings = [];
  let scanned = 0;
  for (const rel of files) {
    const text = changes.mode === 'git-staged' ? readStaged(cwd, rel) : existsSync(join(cwd, rel)) ? readText(join(cwd, rel)) : null;
    if (text == null) continue;
    scanned++;
    const added = changes.added ? changes.added.get(rel) : 'all';
    const isAdded = (n) => added === 'all' || (added instanceof Set && added.has(n));
    const changed = scanLines(text, rel, isAdded, findings, diffMode);
    const sens = classifySensitivePath(rel);
    if (!sens) continue;
    if (diffMode && changed > 0) {
      const first = added === 'all' ? 1 : Math.min(...added);
      findings.push({
        module: 'guard', rule: 'sensitive-route-edit', severity: 'warning', file: rel, line: first,
        message: `Edits ${changed} line(s) in ${sens.area} code ("${sens.keyword}") — require human review before push`,
      });
    } else if (!diffMode) {
      findings.push({
        module: 'guard', rule: 'sensitive-route', severity: 'info', file: rel, line: 1,
        message: `${sens.area} code ("${sens.keyword}") — ${changes.mode === 'all' ? 'full scan' : 'cannot diff without git'}; review manually`,
      });
    }
  }
  findings.push(...removedFindings(changes.removed, ignore));
  findings.push(...checkSensitiveFiles(cwd, ignore, { isRepo: changes.isRepo }));
  return {
    module: 'guard', mode: changes.mode, note: changes.note, scannedFiles: scanned,
    findings, summary: summarize(findings),
  };
}

// ---------------------------------------------------------------- pre-commit hook
export const HOOK_START = '# >>> ai-shield >>>';
export const HOOK_END = '# <<< ai-shield <<<';

export function hookScript(cliPath, { strict = false } = {}) {
  const flags = `guard --staged${strict ? ' --strict' : ''}`;
  return [
    HOOK_START,
    '# Installed by `ai-shield --install-hook`: blocks commits that leak secrets.',
    'if command -v ai-shield >/dev/null 2>&1; then',
    `  ai-shield ${flags} || exit 1`,
    'else',
    `  node "${cliPath}" ${flags} || exit 1`,
    'fi',
    HOOK_END,
  ].join('\n');
}

export function installHook(cwd, cliPath, { strict = false } = {}) {
  const r = runCmd('git', ['rev-parse', '--git-path', 'hooks'], { cwd });
  if (!r.ok) return { ok: false, error: 'not a git repository — run `git init` first, or use --print-hook' };
  const hooksDir = resolve(cwd, r.stdout.trim());
  mkdirSync(hooksDir, { recursive: true });
  const path = join(hooksDir, 'pre-commit');
  const block = hookScript(cliPath, { strict });
  const prev = existsSync(path) ? readFileSync(path, 'utf8') : null;
  let next;
  if (prev === null) next = `#!/bin/sh\n${block}\n`;
  else if (prev.includes(HOOK_START) && prev.includes(HOOK_END)) {
    next = prev.slice(0, prev.indexOf(HOOK_START)) + block + prev.slice(prev.indexOf(HOOK_END) + HOOK_END.length);
  } else {
    next = `${prev.startsWith('#!') ? '' : '#!/bin/sh\n'}${prev}${prev.endsWith('\n') ? '' : '\n'}${block}\n`;
  }
  const status = prev === null ? 'created' : prev === next ? 'unchanged' : 'updated';
  if (prev !== next) writeFileSync(path, next);
  chmodSync(path, 0o755);
  return { ok: true, path, status };
}

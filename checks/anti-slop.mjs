// audit: placeholder TODOs / stubs, empty or silent catch blocks, heavy nested
// loops and queries inside loops. Produces a 0-100 launch-readiness score.
import { join } from 'node:path';
import { createIgnore, walkFiles, readText, lineLocator, summarize, extOf, truncate } from './common.mjs';

const JS_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.vue', '.svelte', '.astro']);
const CLIKE_EXT = new Set(['.java', '.kt', '.kts', '.go', '.rs', '.cs', '.c', '.cc', '.cpp', '.h', '.hpp', '.swift', '.php', '.dart', '.scala']);
const HASH_EXT = new Set(['.py', '.rb']);
export const AUDIT_EXT = new Set([...JS_EXT, ...CLIKE_EXT, ...HASH_EXT]);

export function langOf(ext) {
  if (JS_EXT.has(ext)) return 'js';
  if (ext === '.py') return 'py';
  if (ext === '.rb') return 'rb';
  if (ext === '.rs') return 'rs';
  return 'clike';
}

const REGEX_PREFIX_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'yield', 'await', 'instanceof', 'else', 'do']);

/**
 * Blank out comments, strings (and JS regex literals) keeping length and newlines,
 * so structural scans never trip on text. Returns { code, comments }.
 */
export function maskSource(src, lang = 'js') {
  const out = src.split('');
  const comments = [];
  const n = src.length;
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' '; };
  let i = 0;
  if (lang === 'py' || lang === 'rb') {
    while (i < n) {
      const c = src[i];
      if (c === '#') {
        const e = src.indexOf('\n', i);
        const end = e === -1 ? n : e;
        comments.push({ start: i, end, text: src.slice(i, end) });
        blank(i, end);
        i = end;
        continue;
      }
      if (c === '"' || c === "'") {
        const triple = src.startsWith(c.repeat(3), i);
        if (triple) {
          const e = src.indexOf(c.repeat(3), i + 3);
          const end = e === -1 ? n : e + 3;
          blank(i + 3, end - 3);
          i = end;
          continue;
        }
        let j = i + 1;
        while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
        blank(i + 1, Math.min(j, n));
        i = Math.min(j + 1, n);
        continue;
      }
      i++;
    }
    return { code: out.join(''), comments };
  }
  let lastSig = '';
  let lastWord = '';
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      const e = src.indexOf('\n', i);
      const end = e === -1 ? n : e;
      comments.push({ start: i, end, text: src.slice(i, end) });
      blank(i, end);
      i = end;
      continue;
    }
    if (c === '/' && d === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e === -1 ? n : e + 2;
      comments.push({ start: i, end, text: src.slice(i, end) });
      blank(i, end);
      i = end;
      continue;
    }
    if (lang === 'php' && c === '#') {
      const e = src.indexOf('\n', i);
      const end = e === -1 ? n : e;
      comments.push({ start: i, end, text: src.slice(i, end) });
      blank(i, end);
      i = end;
      continue;
    }
    const isRustLifetime = lang === 'rs' && c === "'" && !(src[i + 2] === "'" || src[i + 1] === '\\');
    if ((c === '"' || c === "'" || c === '`') && !isRustLifetime) {
      let j = i + 1;
      while (j < n && src[j] !== c) {
        if (src[j] === '\\') { j += 2; continue; }
        if (c !== '`' && src[j] === '\n') break;
        j++;
      }
      blank(i + 1, Math.min(j, n));
      i = Math.min(j + 1, n);
      lastSig = c;
      lastWord = '';
      continue;
    }
    if (c === '/' && lang === 'js' && (lastSig === '' || '(,=:[!&|?{};+-*%<>~^'.includes(lastSig) || (lastSig === 'w' && REGEX_PREFIX_WORDS.has(lastWord)))) {
      let j = i + 1;
      let inClass = false;
      while (j < n && src[j] !== '\n') {
        const ch = src[j];
        if (ch === '\\') { j += 2; continue; }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) break;
        j++;
      }
      if (j < n && src[j] === '/') {
        blank(i + 1, j);
        i = j + 1;
        while (i < n && /[a-z]/i.test(src[i])) i++;
        lastSig = '/';
        lastWord = '';
        continue;
      }
    }
    if (/[A-Za-z_$0-9]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z_$0-9]/.test(src[j])) j++;
      lastWord = src.slice(i, j);
      lastSig = 'w';
      i = j;
      continue;
    }
    if (!/\s/.test(c)) { lastSig = c; lastWord = ''; }
    i++;
  }
  return { code: out.join(''), comments };
}

export function findMatching(code, openIdx) {
  const open = code[openIdx];
  const close = open === '{' ? '}' : open === '(' ? ')' : ']';
  let depth = 0;
  for (let i = openIdx; i < code.length; i++) {
    if (code[i] === open) depth++;
    else if (code[i] === close && --depth === 0) return i;
  }
  return -1;
}

// ------------------------------------------------------------ rule tables
const STUB_RES = [
  /\bthrow\s+new\s+[A-Za-z]*Error\s*\(\s*(['"`])\s*(?:not\s+(?:yet\s+)?implemented|unimplemented|todo|stub|placeholder|implement\s+me|coming\s+soon|tbd)\b/gi,
  /\braise\s+NotImplementedError\b/g,
  /\b(?:todo|unimplemented)!\s*\(/g,
  /\bpanic\s*\(\s*"(?:not\s+implemented|todo|unimplemented)/gi,
  /\bthrow\s+new\s+(?:UnsupportedOperationException|NotImplementedException|NotImplementedError)\s*\(/g,
];
const PLACEHOLDER_RETURN_RE = /\breturn\b[^\n;]*;?[ \t]*(?:\/\/|#)[ \t]*(?:placeholder|stub|mock(?:ed)?|fake|dummy|hard-?coded|temporary|temp)\b/gi;
const TYPE_ANN = String.raw`(?::\s*[\w<>\[\]|&., ?]+)?`;
const EMPTY_FN_RES = [
  new RegExp(String.raw`\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*${TYPE_ANN}\{\s*\}`, 'g'),
  new RegExp(String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*${TYPE_ANN}=>\s*\{\s*\}`, 'g'),
  new RegExp(String.raw`^[ \t]*(?:(?:public|private|protected|static|async|override|export|default)\s+)*([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*${TYPE_ANN}\{\s*\}`, 'gm'),
];
const NOT_FUNCTION_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'constructor', 'noop', 'with', 'else', 'return', 'super', 'do', 'try']);
const SWALLOW_BODY_RE = /^(?:return(?:\s+(?:null|undefined|false|true|0|-1|''|""|``|\[\]|\{\}|void 0))?\s*;?|continue\s*;?|break\s*;?)$/;
const LOG_ONLY_RE = /^console\s*\.\s*(?:log|debug|info|warn|error)\s*\([^;]*\)\s*;?$/;
const PROMISE_SWALLOW_RE = /\.catch\s*\(\s*(?:(?:async\s*)?(?:\(\s*[\w$]*\s*\)|[\w$]+)\s*=>\s*(?:\{\s*\}|null|undefined|void\s+0|false|\[\]|\(\s*\{\s*\}\s*\))|noop|_\.noop|function\s*\(\s*[\w$]*\s*\)\s*\{\s*\})\s*\)/g;

// Security-risk patterns. `ctx: 'code'` must start in real code (not a string/comment);
// `ctx: 'any'` may sit inside a string (headers) but never in a comment.
const isStaticLiteral = (v) => /^\s*(['"])(?:(?!\1)[^\\]|\\.)*\1\s*$/.test(v) || /^\s*`[^`$]*`\s*$/.test(v);
const SECURITY_RULES = [
  { rule: 'eval', ctx: 'code', re: /(?<![\w$.])eval\s*\(/g, msg: () => 'eval() executes arbitrary code — parse data with JSON.parse or a real parser' },
  { rule: 'eval', ctx: 'code', re: /\bnew\s+Function\s*\(/g, msg: () => 'new Function() compiles code from strings' },
  { rule: 'eval', ctx: 'code', re: /\bset(?:Timeout|Interval)\s*\(\s*['"`]/g, msg: () => 'string passed to setTimeout/setInterval is evaluated as code' },
  { rule: 'shell-injection', ctx: 'code', re: /(?<![\w$])(?:exec|execSync|spawn|spawnSync)\s*\(\s*(?:`[^`]*\$\{|(['"])[^'"\n]*\1\s*\+|[A-Za-z_$][\w$.]*\s*\+)/g, msg: () => 'shell command assembled from strings — use execFile/spawn with an argument array' },
  { rule: 'shell-injection', ctx: 'code', re: /\bos\.(?:system|popen)\s*\(\s*(?:f['"]|['"][^'"\n]*['"]\s*(?:\+|%|\.format)|[A-Za-z_]\w*\s*\+)/g, msg: () => 'os.system/popen with an interpolated command — use subprocess.run([...]) without shell' },
  { rule: 'shell-injection', ctx: 'code', re: /\bsubprocess\.\w+\s*\([^)\n]*\bshell\s*=\s*True/g, msg: () => 'subprocess with shell=True — pass an argument list instead' },
  { rule: 'unsafe-html', ctx: 'code', re: /dangerouslySetInnerHTML\s*=\s*\{\{\s*__html\s*:\s*([^}]*)\}\}/g, check: (m) => !isStaticLiteral(m[1]), msg: () => 'dangerouslySetInnerHTML with a dynamic value — sanitize (e.g. DOMPurify) or render as text' },
  { rule: 'unsafe-html', ctx: 'code', re: /\.(?:innerHTML|outerHTML)\s*\+?=\s*([^;\n]*)/g, check: (m) => m[1].trim() !== '' && !isStaticLiteral(m[1]), msg: () => 'innerHTML assigned from a variable/template — XSS risk; use textContent or sanitize' },
  { rule: 'unsafe-html', ctx: 'code', re: /\.insertAdjacentHTML\s*\(\s*[^,]+,\s*([^)\n]*)\)/g, check: (m) => !isStaticLiteral(m[1]), msg: () => 'insertAdjacentHTML with dynamic markup — XSS risk' },
  { rule: 'unsafe-html', ctx: 'code', re: /\bdocument\.write(?:ln)?\s*\(/g, msg: () => 'document.write() injects raw markup' },
  { rule: 'open-cors', ctx: 'any', re: /Access-Control-Allow-Origin['"]?\s*[,:]\s*['"]\*['"]/gi, msg: () => 'CORS header allows any origin (*) — list trusted origins' },
  { rule: 'open-cors', ctx: 'code', re: /(?<![\w$.])cors\s*\(\s*\)/g, msg: () => 'cors() without options allows every origin' },
  { rule: 'open-cors', ctx: 'code', re: /(?<![\w$.])cors\s*\(\s*\{[^}]*\borigin\s*:\s*(?:['"]\*['"]|true)\b/g, msg: () => 'cors({ origin: "*" | true }) allows every origin' },
  { rule: 'open-cors', ctx: 'code', re: /\ballow_origins\s*=\s*\[\s*['"]\*['"]\s*\]/g, msg: () => 'allow_origins=["*"] — list trusted origins' },
  { rule: 'open-cors', ctx: 'code', re: /\bCORS\s*\(\s*app\s*\)/g, msg: () => 'CORS(app) without origins allows every origin' },
];

const DB_NAMES = new Set(['prisma', 'db', 'knex', 'sequelize', 'mongoose', 'supabase', 'pool', 'client', 'conn', 'connection', 'repo', 'repository', 'collection', 'redis', 'cursor', 'session', 'sql', 'pg', 'mysql', 'drizzle', 'firestore', 'database', 'em', 'entityManager', 'model', 'models', 'tx', 'trx']);
const BUILTINS = new Set(['Object', 'Array', 'Promise', 'Math', 'JSON', 'Reflect', 'Number', 'String', 'Date', 'Symbol', 'Map', 'Set', 'WeakMap', 'URL', 'URLSearchParams', 'Buffer', 'Intl', 'Atomics', 'Proxy', 'Error', 'Boolean', 'BigInt', 'Response', 'Request', 'Headers', 'React', 'console', 'process', 'Image', 'File', 'Blob', 'FormData', 'Event', 'Uint8Array', 'TextEncoder', 'TextDecoder', 'Crypto', 'AbortController']);
const QUERY_RE = /\b([A-Za-z_$][\w$]*)((?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\.\s*(query|execute|exec|raw|\$queryRaw|\$executeRaw|find|findOne|findMany|findFirst|findUnique|findById|findAll|findByPk|aggregate|insert|insertOne|insertMany|update|updateOne|updateMany|upsert|delete|deleteOne|deleteMany|destroy|select|from|count|create|save|get|set|hget|rpc|doc|collection)\s*\(/g;
const NET_IN_LOOP_RE = /(?<![\w$])(?:fetch|axios(?:\s*\.\s*\w+)?)\s*\(/g;
const PY_QUERY_RE = /\b(?:cursor|cur|conn|connection|session|db|engine|client|collection|supabase|redis)\s*\.\s*(?:execute|executemany|query|get|find|find_one|insert_one|update_one|delete_one|scalars|scalar|fetch\w*|select|table|from_|rpc|set|hget)\s*\(|\.objects\s*\.\s*(?:get|filter|all|create|update|exclude|count)\s*\(|\brequests\s*\.\s*(?:get|post|put|patch|delete)\s*\(|\bhttpx\s*\.\s*\w+\s*\(/g;

const MODEL_METHODS = new Set(['find', 'findOne', 'findMany', 'findFirst', 'findUnique', 'findById', 'findAll', 'findByPk', 'aggregate', 'insert', 'insertOne', 'insertMany', 'update', 'updateOne', 'updateMany', 'upsert', 'delete', 'deleteOne', 'deleteMany', 'destroy', 'count', 'create', 'save', 'query', 'raw']);
function isDbChain(first, rest, method) {
  const parts = [first, ...rest.split('.').map((s) => s.trim()).filter(Boolean)];
  if (parts.some((p) => DB_NAMES.has(p))) return true;
  // PascalCase ORM model (User.findMany) — not SCREAMING_CASE constants or JS built-ins
  return /^[A-Z][a-z0-9]+[A-Za-z0-9]*$/.test(first) && !BUILTINS.has(first) && MODEL_METHODS.has(method);
}

// ------------------------------------------------------------ loops
function loopRangesBrace(code, ext) {
  const ranges = [];
  let m;
  const KW = /\b(for|while)\s*(?:await\s*)?\(/g;
  while ((m = KW.exec(code))) {
    const open = m.index + m[0].length - 1;
    const close = findMatching(code, open);
    if (close === -1) continue;
    let k = close + 1;
    while (k < code.length && /\s/.test(code[k])) k++;
    if (code[k] === ';') continue; // do { } while (x);
    let end;
    if (code[k] === '{') end = findMatching(code, k);
    else { end = code.indexOf(';', k); if (end === -1) end = code.indexOf('\n', k); }
    if (end === -1) end = code.length;
    ranges.push({ start: m.index, end, kind: m[1] });
  }
  const DO = /\bdo\s*\{/g;
  while ((m = DO.exec(code))) {
    const open = m.index + m[0].length - 1;
    const end = findMatching(code, open);
    if (end !== -1) ranges.push({ start: m.index, end, kind: 'do' });
  }
  if (ext === '.go' || ext === '.rs' || ext === '.swift') {
    const BARE = /\b(for|while|loop)\b(?!\s*\()[^{}\n;]*\{/g;
    while ((m = BARE.exec(code))) {
      const open = m.index + m[0].length - 1;
      const end = findMatching(code, open);
      if (end !== -1) ranges.push({ start: m.index, end, kind: m[1] });
    }
  }
  const ITER = /([A-Za-z_$][\w$]*)?\s*\)?\]?\s*\.\s*(forEach|map|flatMap|filter|reduce|reduceRight|some|every|find|findIndex|findLast|each)\s*([({])/g;
  while ((m = ITER.exec(code))) {
    const recv = m[1] || '';
    if ((m[2] === 'find' || m[2] === 'filter') && (DB_NAMES.has(recv) || (/^[A-Z][a-z]/.test(recv) && !BUILTINS.has(recv)))) continue;
    const open = m.index + m[0].length - 1;
    const end = findMatching(code, open);
    if (end !== -1) ranges.push({ start: m.index + (m[0].indexOf('.')), end, kind: `.${m[2]}` });
  }
  return ranges;
}

function scoreOf(findings) {
  const W = {
    todo: [2, 16], stub: [5, 30], 'empty-function': [3, 15], 'placeholder-return': [3, 12], 'placeholder-content': [1, 4],
    'empty-catch': [6, 30], 'silent-catch': [5, 25], 'swallowed-catch': [4, 20], 'swallowed-promise': [4, 20], 'log-only-catch': [1, 6], 'bare-except': [1, 5],
    'heavy-nesting': [5, 20], 'query-in-loop': [6, 24],
    eval: [8, 24], 'shell-injection': [10, 30], 'unsafe-html': [6, 24], 'open-cors': [5, 15],
  };
  const totals = {};
  for (const f of findings) {
    const [w, cap] = f.severity === 'info' ? [1, 5] : (W[f.rule] || [1, 5]);
    totals[f.rule] = Math.min(cap, (totals[f.rule] || 0) + w);
  }
  // catch-related categories share one 35-point budget, loops share 30
  const group = (keys, cap) => Math.min(cap, keys.reduce((s, k) => s + (totals[k] || 0), 0));
  const penalty = group(['todo', 'stub', 'empty-function', 'placeholder-return', 'placeholder-content'], 35)
    + group(['empty-catch', 'silent-catch', 'swallowed-catch', 'swallowed-promise', 'log-only-catch', 'bare-except'], 35)
    + group(['heavy-nesting', 'query-in-loop'], 30)
    + group(['eval', 'shell-injection', 'unsafe-html', 'open-cors'], 40);
  return Math.max(0, Math.min(100, Math.round(100 - penalty)));
}

export function verdictOf(score) {
  if (score >= 90) return 'launch-ready';
  if (score >= 75) return 'almost ready';
  if (score >= 50) return 'needs work';
  return 'not launch-ready';
}

// ------------------------------------------------------------ per-file audit
export function auditSource(src, rel = 'file.js', stats = {}) {
  const bump = (k) => { stats[k] = (stats[k] || 0) + 1; };
  const ext = extOf(rel);
  const lang = langOf(ext);
  const { code, comments } = maskSource(src, lang);
  const loc = lineLocator(src);
  const findings = [];
  const seen = new Set();
  const add = (rule, severity, index, message) => {
    const line = loc(index);
    if (/ai-shield-ignore/.test(loc.lineText(index))) { bump('ignoreComment'); return; }
    const key = `${rule}:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ module: 'audit', rule, severity, file: rel, line, message, snippet: truncate(loc.lineText(index), 160) });
  };
  const unmasked = (idx) => code[idx] === src[idx];

  // task markers left in comments
  for (const c of comments) {
    let m;
    const re1 = /\b(TODO|FIXME)\b[:\s(-]*(.*)/gi;
    while ((m = re1.exec(c.text))) add('todo', 'warning', c.start + m.index, `${m[1].toUpperCase()}: ${truncate(m[2].replace(/\*\/$/, '').trim(), 80) || '(no description)'}`);
    const re2 = /\b(XXX|HACK|TBD|STUB)\b[:\s(-]*(.*)/g;
    while ((m = re2.exec(c.text))) add('todo', 'warning', c.start + m.index, `${m[1]}: ${truncate(m[2].replace(/\*\/$/, '').trim(), 80) || '(no description)'}`);
  }
  // stubs
  for (const re of STUB_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) if (unmasked(m.index)) add('stub', 'warning', m.index, `Stub: ${truncate(m[0], 70)}`);
  }
  PLACEHOLDER_RETURN_RE.lastIndex = 0;
  let pm;
  while ((pm = PLACEHOLDER_RETURN_RE.exec(src))) if (unmasked(pm.index)) add('placeholder-return', 'warning', pm.index, 'Return value marked as placeholder / mock');
  const lorem = /\blorem\s+ipsum\b/gi;
  while ((pm = lorem.exec(src))) add('placeholder-content', 'info', pm.index, 'Placeholder lorem-ipsum text');

  // security-risk patterns
  const inComment = (i) => comments.some((c) => i >= c.start && i < c.end);
  for (const r of SECURITY_RULES) {
    r.re.lastIndex = 0;
    let sm;
    while ((sm = r.re.exec(src))) {
      if (r.ctx === 'code' ? !unmasked(sm.index) : inComment(sm.index)) continue;
      if (r.check && !r.check(sm)) continue;
      add(r.rule, 'warning', sm.index, r.msg(sm));
    }
  }

  if (lang === 'py') {
    auditPython(src, code, add);
  } else {
    for (const re of EMPTY_FN_RES) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(code))) {
        if (NOT_FUNCTION_NAMES.has(m[1])) continue;
        add('empty-function', 'warning', m.index + m[0].search(/\S/), `Empty function body: ${m[1]}()`);
      }
    }
    // catch blocks
    const CATCH = /\bcatch\s*(?:\([^()]*\))?\s*\{/g;
    let m;
    while ((m = CATCH.exec(code))) {
      const open = m.index + m[0].length - 1;
      const close = findMatching(code, open);
      if (close === -1) continue;
      const bodyCode = code.slice(open + 1, close).trim();
      const bodyRaw = src.slice(open + 1, close).trim();
      if (bodyCode === '' && bodyRaw === '') add('empty-catch', 'warning', m.index, 'Empty catch block swallows the error');
      else if (bodyCode === '') add('silent-catch', 'warning', m.index, 'catch block contains only a comment — error is silently ignored');
      else if (SWALLOW_BODY_RE.test(bodyCode)) {
        const documented = /\/\/|\/\*/.test(bodyRaw);
        if (documented) bump('documentedCatch');
        add('swallowed-catch', documented ? 'info' : 'warning', m.index, documented
          ? `catch returns a default (${truncate(bodyCode, 30)}) — documented as intentional`
          : `catch returns a default (${truncate(bodyCode, 30)}) and hides the failure`);
      }
      else if (LOG_ONLY_RE.test(bodyCode)) add('log-only-catch', 'info', m.index, 'catch only logs to console — error is not handled or rethrown');
    }
    PROMISE_SWALLOW_RE.lastIndex = 0;
    while ((m = PROMISE_SWALLOW_RE.exec(code))) add('swallowed-promise', 'warning', m.index, 'Promise .catch() swallows the rejection');

    // loops
    const ranges = loopRangesBrace(code, ext);
    const contains = (o, r) => o.start <= r.start && o.end >= r.end;
    for (const r of ranges) r.depth = ranges.filter((o) => contains(o, r)).length;
    for (const r of ranges) {
      if (r.depth !== 3) continue;
      const maxInside = Math.max(...ranges.filter((o) => contains(r, o)).map((o) => o.depth));
      add('heavy-nesting', 'warning', r.start, `Loop nesting depth ${maxInside} (≈O(n^${maxInside})) — flatten with a Map/Set index or batch`);
    }
    const loopDepthAt = (idx) => ranges.filter((o) => o.start < idx && o.end > idx).length;
    QUERY_RE.lastIndex = 0;
    while ((m = QUERY_RE.exec(code))) {
      if (!isDbChain(m[1], m[2], m[3])) {
        if (loopDepthAt(m.index) >= 1) bump(/^[A-Z][A-Z0-9_]*$/.test(m[1]) ? 'constantReceiver' : 'nonDbReceiver');
        continue;
      }
      const d = loopDepthAt(m.index);
      if (d >= 1) add('query-in-loop', 'warning', m.index, `Query ${m[1]}${m[2].replace(/\s+/g, '')}.${m[3]}() inside a loop (depth ${d}) — N+1; batch with IN / findMany / Promise.all on one query`);
    }
    NET_IN_LOOP_RE.lastIndex = 0;
    while ((m = NET_IN_LOOP_RE.exec(code))) {
      const d = loopDepthAt(m.index);
      if (d >= 1) add('query-in-loop', 'warning', m.index, `Network call inside a loop (depth ${d}) — batch the request`);
    }
    const SQL = /(['"`])\s*(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s/gi;
    while ((m = SQL.exec(src))) {
      const d = loopDepthAt(m.index);
      if (d >= 1) add('query-in-loop', 'warning', m.index, `Raw SQL ${m[2].toUpperCase()} inside a loop (depth ${d})`);
    }
  }
  return findings;
}

function auditPython(src, code, add) {
  const lines = code.split('\n');
  const offsets = [];
  let acc = 0;
  for (const l of lines) { offsets.push(acc); acc += l.length + 1; }
  const indentOf = (l) => l.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
  const stack = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const ind = indentOf(line);
    while (stack.length && ind <= stack[stack.length - 1].indent) stack.pop();
    const off = offsets[i] + ind;
    // stubs: def ...: pass / ...
    if (/^\s*(?:async\s+)?def\s+\w+\s*\(.*\)[^:]*:\s*(?:pass|\.\.\.)\s*$/.test(line)) add('stub', 'warning', off, 'Stub function body (pass / ...)');
    else if (/^\s*(?:async\s+)?def\s+\w+.*:\s*$/.test(line)) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const body = [];
      while (j < lines.length && (!lines[j].trim() || indentOf(lines[j]) > ind)) { if (lines[j].trim()) body.push(lines[j].trim()); j++; }
      const meaningful = body.filter((b) => !/^(?:[rbuf]*("""|''')\s*("""|''')|[rbuf]*["']\s*["'])$/.test(b));
      if (meaningful.length === 1 && /^(?:pass|\.\.\.)$/.test(meaningful[0])) add('stub', 'warning', off, `Stub function body: ${line.trim().slice(0, 60)}`);
    }
    // except blocks
    const ex = /^\s*except\b([^:]*):\s*(.*)$/.exec(line);
    if (ex) {
      if (!ex[1].trim()) add('bare-except', 'info', off, 'Bare except: catches SystemExit/KeyboardInterrupt too');
      let body = ex[2].trim() ? [ex[2].trim()] : [];
      if (!body.length) {
        let j = i + 1;
        while (j < lines.length && (!lines[j].trim() || indentOf(lines[j]) > ind)) { if (lines[j].trim()) body.push(lines[j].trim()); j++; }
      }
      if (body.length === 0) add('silent-catch', 'warning', off, 'except block contains only comments — error silently ignored');
      else if (body.length === 1 && /^(?:pass|\.\.\.|continue|break|return(?:\s+None)?)$/.test(body[0])) add('empty-catch', 'warning', off, `except block only does "${body[0]}" — error swallowed`);
    }
    // loops
    const isLoop = /^\s*(?:async\s+)?(?:for|while)\b.*:\s*(?:#.*)?$/.test(line);
    const inlineFors = (line.replace(/^\s*(?:async\s+)?(?:for|while)\b/, '').match(/\bfor\b/g) || []).length;
    const depthHere = stack.length + (isLoop ? 1 : 0) + inlineFors;
    if (depthHere >= 3 && !stack.some((s) => s.reported)) {
      add('heavy-nesting', 'warning', off, `Loop nesting depth ${depthHere} (≈O(n^${depthHere})) — flatten with a dict/set index`);
      if (isLoop) stack.forEach((s) => { s.reported = true; });
    }
    PY_QUERY_RE.lastIndex = 0;
    const qm = PY_QUERY_RE.exec(line);
    const loopDepth = stack.length + inlineFors;
    if (qm && loopDepth >= 1) add('query-in-loop', 'warning', offsets[i] + qm.index, `Query / HTTP call inside a loop (depth ${loopDepth}) — N+1; batch it`);
    if (isLoop) stack.push({ indent: ind, reported: depthHere >= 3 });
  }
}

// ------------------------------------------------------------ runner
export const GUARD_GATE_MAX = 89;

export function runAudit({ cwd = process.cwd(), ignore = createIgnore(), guard = null } = {}) {
  const files = walkFiles(cwd, { ignore, exts: AUDIT_EXT, filter: (rel) => !/\.min\.[cm]?js$/.test(rel) && !/\.d\.ts$/.test(rel) });
  const findings = [];
  const stats = {};
  let scanned = 0;
  for (const rel of files) {
    const text = readText(join(cwd, rel));
    if (text == null) continue;
    scanned++;
    findings.push(...auditSource(text, rel, stats));
  }
  const codeScore = scoreOf(findings);
  const guardCritical = guard && guard.summary ? guard.summary.critical : 0;
  const gated = guardCritical > 0 && codeScore > GUARD_GATE_MAX;
  const score = gated ? GUARD_GATE_MAX : codeScore;
  const exceptions = [
    { id: 'constant-receiver', count: stats.constantReceiver || 0, description: 'SCREAMING_CASE.exec()/.get() inside loops (e.g. KW.exec()) is a regex/constant call, not a DB query — not reported as N+1' },
    { id: 'non-db-receiver', count: stats.nonDbReceiver || 0, description: 'calls on built-ins / non-ORM receivers inside loops (Map.get, Object.create…) — not reported as N+1' },
    { id: 'documented-catch', count: stats.documentedCatch || 0, description: 'catch that returns a default AND explains why in a comment — downgraded to info' },
    { id: 'ai-shield-ignore', count: stats.ignoreComment || 0, description: 'findings suppressed by an explicit ai-shield-ignore comment on the line' },
  ];
  return {
    module: 'audit', scannedFiles: scanned, score, codeScore, verdict: gated ? 'blocked by guard (leaked secret)' : verdictOf(score),
    guardGate: guard ? { critical: guardCritical, applied: gated, maxScore: GUARD_GATE_MAX, guardMode: guard.mode } : null,
    exceptions, findings, summary: summarize(findings),
  };
}

export { scoreOf };

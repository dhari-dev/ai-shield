// rtl: physical -> logical utilities/properties, dir="rtl", Arabic fonts, dark-mode contrast.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createIgnore, walkFiles, readText, lineLocator, summarize, extOf, truncate } from './common.mjs';

const MARKUP_EXT = new Set(['.html', '.htm', '.jsx', '.tsx', '.js', '.mjs', '.cjs', '.ts', '.mts', '.vue', '.svelte', '.astro', '.php', '.erb', '.hbs', '.njk', '.liquid']);
const CSS_EXT = new Set(['.css', '.scss', '.sass', '.less', '.pcss', '.postcss']);
const isTailwindConfig = (rel) => /(?:^|\/)tailwind\.config\.[cm]?[jt]s$/.test(rel);

// ------------------------------------------------------------ class tokens
export function splitVariants(tok) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of tok) {
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth--;
    if (ch === ':' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  parts.push(cur);
  return parts;
}

const side = (s) => (s === 'left' || s === 'l' ? 'start' : 'end');
const se = (s) => (s === 'l' || s === 'left' ? 's' : 'e');

export function convertUtility(u) {
  let m;
  if ((m = /^(scroll-)?([mp])([lr])-(.+)$/.exec(u))) return `${m[1] || ''}${m[2]}${se(m[3])}-${m[4]}`;
  if ((m = /^(left|right)-(.+)$/.exec(u))) return `${side(m[1])}-${m[2]}`;
  if ((m = /^text-(left|right)$/.exec(u))) return `text-${side(m[1])}`;
  if ((m = /^border-([lr])(-.+)?$/.exec(u))) return `border-${se(m[1])}${m[2] || ''}`;
  if ((m = /^rounded-(tl|tr|bl|br|l|r)(-.+)?$/.exec(u))) {
    const map = { l: 's', r: 'e', tl: 'ss', tr: 'se', bl: 'es', br: 'ee' };
    return `rounded-${map[m[1]]}${m[2] || ''}`;
  }
  if ((m = /^(float|clear)-(left|right)$/.exec(u))) return `${m[1]}-${side(m[2])}`;
  return null;
}

/** Convert one Tailwind class token (with variants / ! / negative) or return null. */
export function convertToken(tok) {
  if (!tok || /[${}?'"`]/.test(tok) || tok.startsWith('[')) return null;
  const parts = splitVariants(tok);
  let util = parts.pop();
  if (parts.some((v) => v === 'rtl' || v === 'ltr')) return null; // intentionally directional
  let pre = '';
  let post = '';
  if (util.startsWith('!')) { pre = '!'; util = util.slice(1); }
  if (util.endsWith('!')) { post = '!'; util = util.slice(0, -1); }
  if (util.startsWith('-')) { pre += '-'; util = util.slice(1); }
  const conv = convertUtility(util);
  if (!conv) return null;
  return [...parts, `${pre}${conv}${post}`].join(':');
}

// Utilities with no logical equivalent: physical by design, so RTL needs an explicit mirror.
//   space-x-* / divide-x-*  -> add rtl:space-x-reverse / rtl:divide-x-reverse
//   translate-x-*           -> add rtl:<negated translate-x-*>
// Symmetric utilities (inset-x-*, scroll-mx-*, scroll-px-*, mx-*, px-*) set both sides equally
// and are direction-neutral, so they are intentionally left untouched.
const MIRROR_SKIP_VALUES = new Set(['0', 'px-0', '0px']);

export function mirrorTokens(tokens) {
  const plain = tokens.map((t) => t.tok);
  const has = (re) => plain.some((x) => re.test(x));
  const out = [];
  const done = new Set();
  for (const t of tokens) {
    if (/[${}?'"`]/.test(t.tok)) continue;
    const parts = splitVariants(t.tok);
    let util = parts.pop();
    if (parts.some((v) => v === 'rtl' || v === 'ltr')) continue;
    util = util.replace(/^!/, '').replace(/!$/, '');
    const neg = util.startsWith('-');
    const core = neg ? util.slice(1) : util;
    let m;
    if ((m = /^(space|divide)-x(?:-(.+))?$/.exec(core)) && m[2] !== 'reverse') {
      const add = `rtl:${m[1]}-x-reverse`;
      if (done.has(add) || has(new RegExp(`(^|:)${m[1]}-x-reverse$`))) continue;
      done.add(add);
      out.push({ ...t, to: `${t.tok} ${add}`, mirror: add });
    } else if ((m = /^translate-x-(.+)$/.exec(core)) && !MIRROR_SKIP_VALUES.has(m[1])) {
      if (has(/(^|:)rtl:(.*:)?-?translate-x-/)) continue;
      const add = ['rtl', ...parts, `${neg ? '' : '-'}translate-x-${m[1]}`].join(':');
      if (done.has(add)) continue;
      done.add(add);
      out.push({ ...t, to: `${t.tok} ${add}`, mirror: add });
    }
  }
  return out;
}

// Direction hard-coded in JS/TS objects and DOM style writes: reported for manual review, never auto-fixed.
const REVIEW_RES = [
  [/\.style\.(left|right|marginLeft|marginRight|paddingLeft|paddingRight|borderLeft\w*|borderRight\w*)\s*=/g, (m) => `element.style.${m[1]} — use ${logicalJs(m[1])}`],
  [/\.style\.(?:textAlign|float|cssFloat)\s*=\s*['"](left|right)['"]/g, (m) => `style ${m[1]} — use "${m[1] === 'left' ? 'start' : 'end'}" / inline-${m[1] === 'left' ? 'start' : 'end'}`],
  [/setProperty\(\s*['"](?:(?:margin|padding|border)-)?(left|right)['"]/g, (m) => `setProperty("${m[0].split(/['"]/)[1]}") — use the *-inline-${m[1] === 'left' ? 'start' : 'end'} property`],
  [/(?<![\w$.'"-])(marginLeft|marginRight|paddingLeft|paddingRight|borderLeft(?:Width|Color|Style)?|borderRight(?:Width|Color|Style)?)\s*:/g, (m) => `${m[1]} in a style object — use ${logicalJs(m[1])}`],
  [/(?<![\w$.'"-])(?:textAlign|float)\s*:\s*['"](left|right)['"]/g, (m) => `"${m[1]}" alignment in a style object — use "${m[1] === 'left' ? 'start' : 'end'}"`],
  [/(?<![\w$.'"-])(left|right)\s*:\s*['"`]?-?\d/g, (m) => `${m[1]} offset in a style object — use ${m[1] === 'left' ? 'insetInlineStart' : 'insetInlineEnd'}`],
  [/(?<![\w-])((?:margin|padding|border)-(?:left|right)(?:-\w+)?|text-align\s*:\s*(?:left|right))(?=\s*[:;])/g, (m) => `CSS-in-JS "${m[1]}" — use the logical property`],
];
function logicalJs(prop) {
  return prop.replace(/(margin|padding|border)(Left|Right)/, (_, a, b) => `${a}Inline${b === 'Left' ? 'Start' : 'End'}`).replace(/^left$/, 'insetInlineStart').replace(/^right$/, 'insetInlineEnd');
}
const JS_LIKE = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.vue', '.svelte', '.astro']);

// ------------------------------------------------------------ regions
function matchParenRaw(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      i = j;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return -1;
}

const STR_RE = /(["'`])((?:\\.|(?!\1)[^\\])*?)\1/dg;

export function extractClassRegions(text, { tailwindConfig = false, css = false } = {}) {
  const regions = [];
  const push = (start, end, kind) => { if (end > start) regions.push({ start, end, kind }); };
  if (tailwindConfig) {
    STR_RE.lastIndex = 0;
    let m;
    while ((m = STR_RE.exec(text))) push(m.indices[2][0], m.indices[2][1], 'config');
  } else {
    const ATTR_RE = /(?<![\w-])(?:class|className|class:list)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*"([^"]*)"\s*\}|\{\s*'([^']*)'\s*\}|\{\s*`([^`]*)`\s*\})/dg;
    let m;
    while ((m = ATTR_RE.exec(text))) {
      for (let g = 1; g <= 5; g++) if (m[g] !== undefined) push(m.indices[g][0], m.indices[g][1], 'class');
    }
    const CALL_RE = /(?<![\w$.])(?:cn|clsx|cx|twMerge|twJoin|classNames|classnames|cva|tv)\s*\(/g;
    while ((m = CALL_RE.exec(text))) {
      const open = m.index + m[0].length - 1;
      const close = matchParenRaw(text, open);
      if (close === -1) continue;
      const inner = text.slice(open + 1, close);
      STR_RE.lastIndex = 0;
      let s;
      while ((s = STR_RE.exec(inner))) push(open + 1 + s.indices[2][0], open + 1 + s.indices[2][1], 'call');
    }
    const TW_RE = /(?<![\w$.])tw\s*`([^`]*)`/dg;
    while ((m = TW_RE.exec(text))) push(m.indices[1][0], m.indices[1][1], 'tw');
  }
  if (css || !tailwindConfig) {
    const APPLY_RE = /@apply\s+([^;{}]+)/dg;
    let m;
    while ((m = APPLY_RE.exec(text))) push(m.indices[1][0], m.indices[1][1], 'apply');
  }
  regions.sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  for (const r of regions) if (!out.length || r.start >= out[out.length - 1].end) out.push(r);
  return out;
}

function tokensOf(text, region) {
  const slice = text.slice(region.start, region.end);
  const toks = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(slice))) toks.push({ tok: m[0], start: region.start + m.index, end: region.start + m.index + m[0].length });
  return toks;
}

// ------------------------------------------------------------ CSS properties
const maskCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

const CSS_RULES = [
  { re: /(^|[\s;{"'])((?:margin|padding|scroll-margin|scroll-padding)-)(left|right)(\s*:)/g, to: (m) => `${m[1]}${m[2]}inline-${side(m[3])}${m[4]}` },
  { re: /(^|[\s;{"'])border-(left|right)(-(?:width|style|color))?(\s*:)/g, to: (m) => `${m[1]}border-inline-${side(m[2])}${m[3] || ''}${m[4]}` },
  { re: /(^|[\s;{"'])border-(top|bottom)-(left|right)-radius(\s*:)/g, to: (m) => `${m[1]}border-${m[2] === 'top' ? 'start' : 'end'}-${side(m[3])}-radius${m[4]}` },
  { re: /(^|[\s;{"'])(left|right)(\s*:)(?=[^;{}:]*(?:[;}]|$))/gm, to: (m) => `${m[1]}inset-inline-${side(m[2])}${m[3]}` },
  { re: /(\btext-align\s*:\s*)(left|right)\b/g, to: (m) => `${m[1]}${side(m[2])}` },
  { re: /(\b(?:float|clear)\s*:\s*)(left|right)\b/g, to: (m) => `${m[1]}inline-${side(m[2])}` },
];
const JSX_STYLE_RULES = [
  { re: /\b(margin|padding|scrollMargin|scrollPadding)(Left|Right)\b(?=\s*:)/g, to: (m) => `${m[1]}Inline${m[2] === 'Left' ? 'Start' : 'End'}` },
  { re: /\bborder(Left|Right)(Width|Style|Color)?\b(?=\s*:)/g, to: (m) => `borderInline${m[1] === 'Left' ? 'Start' : 'End'}${m[2] || ''}` },
  { re: /(?<![\w$.'"-])(left|right)(?=\s*:)/g, to: (m) => `insetInline${m[1] === 'left' ? 'Start' : 'End'}` },
  { re: /(\btextAlign\s*:\s*['"])(left|right)(?=['"])/g, to: (m) => `${m[1]}${side(m[2])}` },
  { re: /(\b(?:float|cssFloat|clear)\s*:\s*['"])(left|right)(?=['"])/g, to: (m) => `${m[1]}inline-${side(m[2])}` },
];

function applyRules(segment, offset, rules) {
  const reps = [];
  for (const rule of rules) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(segment))) {
      const to = rule.to(m);
      if (to !== m[0]) reps.push({ start: offset + m.index, end: offset + m.index + m[0].length, from: m[0], to });
      if (m[0].length === 0) rule.re.lastIndex++;
    }
  }
  return reps;
}

// ------------------------------------------------------------ checks helpers
const ARABIC_FONT_RE = /\b(Tajawal|Cairo|Almarai|IBM[ _+]Plex[ _+]Sans[ _+]Arabic|Noto[ _+](?:Sans|Kufi|Naskh|Serif)[ _+]Arabic|Readex[ _+]Pro|Amiri|Changa|El[ _+]Messiri|Harmattan|Lateef|Scheherazade(?:[ _+]New)?|Vazirmatn|Markazi[ _+]Text|Reem[ _+]Kufi|Baloo[ _+]Bhaijaan(?:[ _+]2)?|Mada|Alexandria|Zain|Rakkas|Aref[ _+]Ruqaa|Kufam|Marhey|Thmanyah\w*|Somar\w*|GE[ _]SS\w*|DIN[ _]Next[ _]LT[ _]Arabic|Dubai|Segoe[ _]UI[ _]Arabic|Geeza[ _]Pro|Sakkal[ _]Majalla|Lalezar|Mirza|Katibeh|Jomhuria|Blaka|Gulzar|Qahiri|Noto[ _+]Nastaliq[ _+]Urdu)\b/i;
const FONT_CONTEXT_RE = /font|family|typeface|next\/font/i;
const COLOR_RE = /^(text|bg)-(?:(white)|(black)|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(50|100|200|300|400|500|600|700|800|900|950))(?:\/\d+)?$/;

function colorOf(util) {
  const m = COLOR_RE.exec(util);
  if (!m) return null;
  return { kind: m[1], shade: m[2] ? 0 : m[3] ? 1000 : Number(m[4]) };
}

function analyzeContrast(tokens) {
  const st = { base: { text: null, bg: null }, dark: { text: null, bg: null } };
  for (const { tok } of tokens) {
    const parts = splitVariants(tok.replace(/^!/, ''));
    const util = parts.pop().replace(/^!/, '').replace(/!$/, '');
    const c = colorOf(util);
    if (!c) continue;
    if (parts.length === 0) st.base[c.kind] = c.shade;
    else if (parts.length === 1 && parts[0] === 'dark') st.dark[c.kind] = c.shade;
  }
  const issues = [];
  const { base, dark } = st;
  const hasDark = dark.text !== null || dark.bg !== null;
  let r2 = false;
  if (base.bg !== null && base.bg <= 200 && dark.bg === null) issues.push(['light-bg-no-dark-variant', `Light background (shade ${base.bg}) has no dark:bg-* — it stays bright in dark mode`]);
  if (base.text !== null && base.text >= 700 && dark.text === null) { r2 = true; issues.push(['dark-text-no-dark-variant', `Dark text (shade ${base.text}) has no dark:text-* — unreadable on dark backgrounds`]); }
  if (hasDark && !r2) {
    const t = dark.text ?? base.text;
    const b = dark.bg ?? base.bg;
    if (t !== null && b !== null && Math.abs(t - b) < 500) issues.push(['low-contrast-dark', `Dark-mode text/background shades ${t}/${b} are too close (Δ<500) — fails WCAG contrast`]);
  }
  if (base.text !== null && base.bg !== null && Math.abs(base.text - base.bg) < 500) issues.push(['low-contrast', `Text/background shades ${base.text}/${base.bg} are too close (Δ<500)`]);
  return issues;
}

function findMatchingBrace(code, open) {
  let d = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') d++;
    else if (code[i] === '}' && --d === 0) return i;
  }
  return -1;
}

// ------------------------------------------------------------ runner
function scanRtlFile(cwd, rel, fix, st) {
  const abs = join(cwd, rel);
  const text = readText(abs);
  if (text == null) return;
  const ext = extOf(rel);
  const loc = lineLocator(text);
  const isCss = CSS_EXT.has(ext);
  const tw = isTailwindConfig(rel);
  const reps = [];

  // 1. Tailwind class tokens
  for (const region of extractClassRegions(text, { tailwindConfig: tw, css: isCss })) {
    const toks = tokensOf(text, region);
    const mirrors = new Map(mirrorTokens(toks).map((x) => [x.start, x]));
    for (const t of toks) {
      const to = convertToken(t.tok);
      if (to) reps.push({ start: t.start, end: t.end, from: t.tok, to, kind: 'class' });
      else if (mirrors.has(t.start)) reps.push({ start: t.start, end: t.end, from: t.tok, to: mirrors.get(t.start).to, kind: 'mirror' });
      if (/(^|:)dark:/.test(t.tok) || t.tok.startsWith('dark:')) st.darkModeUsed = true;
      if (/^(?:scheme-|\[color-scheme:)/.test(t.tok)) st.colorSchemeDeclared = true;
    }
    if (region.kind !== 'config') st.contrastCandidates.push({ rel, line: loc(region.start), tokens: toks, snippet: text.slice(region.start, region.end) });
  }

  // 2. CSS properties (stylesheets, <style> blocks, style="" attributes, JSX style objects)
  const cssSegments = [];
  if (isCss) cssSegments.push({ start: 0, text: maskCssComments(text) });
  else if (!tw) {
    const STYLE_TAG = /<style\b[^>]*>([\s\S]*?)<\/style>/dgi;
    let m;
    while ((m = STYLE_TAG.exec(text))) cssSegments.push({ start: m.indices[1][0], text: maskCssComments(m[1]) });
    const STYLE_ATTR = /(?<![\w:-])style\s*=\s*(?:"([^"]*)"|'([^']*)')/dg;
    while ((m = STYLE_ATTR.exec(text))) {
      const g = m[1] !== undefined ? 1 : 2;
      cssSegments.push({ start: m.indices[g][0], text: m[g] });
    }
    const JSX_STYLE = /\bstyle\s*=\s*\{\{([\s\S]*?)\}\}/dg;
    while ((m = JSX_STYLE.exec(text))) reps.push(...applyRules(m[1], m.indices[1][0], JSX_STYLE_RULES).map((r) => ({ ...r, kind: 'style' })));
  }
  for (const seg of cssSegments) {
    reps.push(...applyRules(seg.text, seg.start, CSS_RULES).map((r) => ({ ...r, kind: 'css' })));
    if (/prefers-color-scheme\s*:\s*dark/.test(seg.text) || /(^|[\s,}])\.dark\b|\[data-theme=["']?dark|\[data-mode=["']?dark/.test(seg.text)) st.darkModeUsed = true;
    if (/(^|[\s;{"'])color-scheme\s*:/.test(seg.text)) st.colorSchemeDeclared = true;
    const MEDIA = /@media[^{]*prefers-color-scheme\s*:\s*dark[^{]*\{/g;
    let m;
    while ((m = MEDIA.exec(seg.text))) {
      const open = m.index + m[0].length - 1;
      const close = findMatchingBrace(seg.text, open);
      const block = seg.text.slice(open, close === -1 ? seg.text.length : close);
      if (/background(?:-color)?\s*:/.test(block) && !/(^|[\s;{])color\s*:/.test(block)) {
        st.darkMediaIssues.push({ rel, line: loc(seg.start + m.index) });
      }
    }
  }

  // 3. Fonts, dark mode config, color-scheme meta
  if (tw && /darkMode\s*:/.test(text)) st.darkModeUsed = true;
  if (/<meta[^>]+name=["']color-scheme["']/i.test(text) || /colorScheme\s*:/.test(text)) st.colorSchemeDeclared = true;
  text.split('\n').forEach((line) => {
    if (!FONT_CONTEXT_RE.test(line)) return;
    const fm = ARABIC_FONT_RE.exec(line);
    if (fm) st.fontsFound.add(fm[1].replace(/[_+]/g, ' '));
  });

  // 4. <html dir="rtl">
  const HTML_RE = /<html\b([^>]*)>/gi;
  let hm;
  while ((hm = HTML_RE.exec(text))) {
    st.htmlRoots++;
    const attrs = hm[1];
    const dir = /\bdir\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*["']([^"']*)["']\s*\}|\{([^}]*)\})/i.exec(attrs);
    const lang = /\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*["']([^"']*)["']\s*\})/i.exec(attrs);
    const langVal = lang ? (lang[1] ?? lang[2] ?? lang[3] ?? '').toLowerCase() : null;
    const line = loc(hm.index);
    const insertAt = hm.index + 5; // after "<html"
    if (!dir) {
      const add = ` ${langVal === null ? 'lang="ar" ' : ''}dir="rtl"`;
      // zero-width insertion right after "<html": `to` is only the new attributes, never the tag name
      reps.push({ start: insertAt, end: insertAt, from: '', to: add, kind: 'dir', silent: true });
      st.findings.push({ module: 'rtl', rule: 'missing-dir-rtl', severity: 'warning', file: rel, line, message: `<html> has no dir attribute — add dir="rtl"${langVal === null ? ' and lang="ar"' : ''}`, fixed: fix });
    } else if (dir[4] !== undefined) {
      st.findings.push({ module: 'rtl', rule: 'dynamic-dir', severity: 'info', file: rel, line, message: `dir is dynamic (${dir[4].trim()}) — make sure it resolves to "rtl" for Arabic` });
    } else {
      const dv = (dir[1] ?? dir[2] ?? dir[3] ?? '').toLowerCase();
      if (dv !== 'rtl' && dv !== 'auto') {
        const canFix = langVal !== null && langVal.startsWith('ar');
        if (canFix) {
          const abs0 = hm.index + 5 + dir.index;
          const seg = dir[0];
          reps.push({ start: abs0, end: abs0 + seg.length, from: seg, to: seg.replace(/ltr/i, 'rtl'), kind: 'dir', silent: true });
        }
        st.findings.push({ module: 'rtl', rule: 'dir-not-rtl', severity: 'warning', file: rel, line, message: `<html dir="${dv}">${langVal ? ` with lang="${langVal}"` : ''} — Arabic UI needs dir="rtl"`, fixed: fix && canFix });
      }
    }
    if (langVal === null && dir) {
      reps.push({ start: insertAt, end: insertAt, from: '', to: ' lang="ar"', kind: 'lang', silent: true });
      st.findings.push({ module: 'rtl', rule: 'missing-lang', severity: 'warning', file: rel, line, message: '<html> has dir but no lang — add lang="ar" (screen readers, hyphenation, font shaping)', fixed: fix });
    } else if (langVal !== null && !langVal.startsWith('ar') && !/^(?:he|fa|ur|ps|ku|ckb|dv|yi|sd|ug)\b/.test(langVal)) {
      const lang0 = hm.index + 5 + lang.index;
      reps.push({ start: lang0, end: lang0 + lang[0].length, from: lang[0], to: lang[0].replace(/(["'])[^"']*\1/, '$1ar$1'), kind: 'lang', silent: true });
      st.findings.push({ module: 'rtl', rule: 'lang-not-ar', severity: 'warning', file: rel, line, message: `<html lang="${langVal}"> — Arabic UI should declare lang="ar" (or ar-SA)`, fixed: fix });
    }
  }

  // 5. hard-coded directions in JS/TS objects — manual review only
  if (JS_LIKE.has(ext)) {
    const covered = (i) => reps.some((r) => i >= r.start && i < Math.max(r.end, r.start + 1));
    const comments = [];
    const CMT = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
    let cm;
    while ((cm = CMT.exec(text))) {
      const before = text.slice(Math.max(0, cm.index - 1), cm.index);
      if (cm[0].startsWith('//') && before === ':') continue; // URL like https://
      comments.push([cm.index, cm.index + cm[0].length]);
    }
    const inComment = (i) => comments.some(([a, b]) => i >= a && i < b);
    const seen = new Set();
    for (const [re, msg] of REVIEW_RES) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        if (covered(m.index) || inComment(m.index)) continue;
        const line = loc(m.index);
        const key = `${line}:${m.index}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const item = { file: rel, line, code: truncate(loc.lineText(m.index).trim(), 100), suggestion: msg(m) };
        st.manualReview.push(item);
        st.findings.push({ module: 'rtl', rule: 'manual-review-direction', severity: 'warning', file: rel, line, message: `${item.suggestion} (not auto-fixed — review manually)`, snippet: item.code });
      }
    }
  }

  // collect + apply replacements
  reps.sort((a, b) => a.start - b.start);
  const clean = [];
  for (const r of reps) if (!clean.length || r.start >= clean[clean.length - 1].end) clean.push(r);
  for (const r of clean) {
    if (r.silent) continue;
    st.physicalCount++;
    st.findings.push({
      module: 'rtl', rule: `physical-${r.kind}`, severity: fix ? 'info' : 'warning', file: rel, line: loc(r.start),
      message: `${truncate(r.from.trim(), 60)} → ${truncate(r.to.trim(), 60)}`, from: r.from.trim(), to: r.to.trim(), fixed: fix,
    });
  }
  if (fix && clean.length) {
    let out = text;
    for (const r of [...clean].sort((a, b) => b.start - a.start)) out = out.slice(0, r.start) + r.to + out.slice(r.end);
    if (out !== text) { writeFileSync(abs, out); st.filesChanged++; }
  }
}

export function runRtl({ cwd = process.cwd(), ignore = createIgnore(), fix = false } = {}) {
  const files = walkFiles(cwd, { ignore, filter: (rel) => MARKUP_EXT.has(extOf(rel)) || CSS_EXT.has(extOf(rel)) || isTailwindConfig(rel) });
  const findings = [];
  const fontsFound = new Set();
  const contrastCandidates = [];
  const darkMediaIssues = [];

  const st = { findings, fontsFound, htmlRoots: 0, darkModeUsed: false, colorSchemeDeclared: false, physicalCount: 0, filesChanged: 0, contrastCandidates, darkMediaIssues, manualReview: [] };
  for (const rel of files) scanRtlFile(cwd, rel, fix, st);
  const { htmlRoots, darkModeUsed, colorSchemeDeclared, physicalCount, filesChanged } = st;

  // project-level checks
  if (htmlRoots === 0) {
    findings.push({ module: 'rtl', rule: 'no-html-root', severity: 'info', file: null, line: null, message: 'No <html> root found — set dir="rtl" (and lang="ar") wherever the document shell is rendered' });
  }
  if (fontsFound.size === 0) {
    findings.push({ module: 'rtl', rule: 'no-arabic-font', severity: 'warning', file: null, line: null, message: 'No Arabic font declared (e.g. IBM Plex Sans Arabic, Tajawal, Cairo, Noto Sans Arabic) — system fallbacks render Arabic poorly' });
  }
  if (!darkModeUsed) {
    findings.push({ module: 'rtl', rule: 'no-dark-mode', severity: 'info', file: null, line: null, message: 'No dark mode detected (dark: variants, prefers-color-scheme, darkMode) — contrast checks skipped' });
  } else {
    for (const c of contrastCandidates) {
      for (const [rule, message] of analyzeContrast(c.tokens)) {
        findings.push({ module: 'rtl', rule, severity: 'warning', file: c.rel, line: c.line, message, snippet: truncate(c.snippet, 120) });
      }
    }
    for (const d of darkMediaIssues) {
      findings.push({ module: 'rtl', rule: 'dark-media-bg-without-color', severity: 'warning', file: d.rel, line: d.line, message: 'prefers-color-scheme: dark sets a background but no text color' });
    }
    if (!colorSchemeDeclared) {
      findings.push({ module: 'rtl', rule: 'no-color-scheme', severity: 'info', file: null, line: null, message: 'Dark mode is used but color-scheme is never declared — native inputs/scrollbars stay light' });
    }
  }

  return {
    module: 'rtl', fixMode: fix, filesScanned: files.length, filesChanged, physicalCount,
    arabicFonts: [...fontsFound].sort(), darkModeUsed, manualReview: st.manualReview, findings, summary: summarize(findings),
  };
}

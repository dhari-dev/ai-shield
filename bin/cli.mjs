#!/usr/bin/env node
// ai-shield — zero-dependency safety + launch-readiness CLI for AI-written code.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { createIgnore, loadIgnoreFile, IGNORE_FILE } from '../checks/common.mjs';
import { runGuard, installHook, hookScript } from '../checks/secret-guard.mjs';
import { runRtl } from '../checks/rtl-fixer.mjs';
import { runAudit } from '../checks/anti-slop.mjs';
import { runPack } from '../checks/context-pack.mjs';
import { runShorts } from '../checks/shorts-prep.mjs';
import { checkAttribution, attributionMessage, CREDIT } from '../checks/attribution.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const COMMANDS = ['guard', 'rtl', 'audit', 'pack', 'shorts'];

const HELP = `ai-shield ${PKG.version} — safety + launch-readiness checks for AI-written code
${CREDIT}

Usage
  ai-shield [command] [flags]

Commands
  (none)            guard + audit (default pre-commit run)
  guard             scan git diff / changed files for leaked API keys, Discord bot tokens,
                    DB URIs (redacted), external network calls, auth/session/payment edits
  rtl [--fix]       physical → logical Tailwind/CSS (ml-→ms-, text-left→text-start …),
                    dir="rtl", Arabic fonts, dark-mode contrast
  audit             TODO/stubs, empty/silent catch, nested loops & N+1 queries, 0-100 score
  pack              write/update HANDOFF.md (<150 lines)
  shorts            inspect ./raw, verify ffmpeg, emit silence-trim + 1080x1920 commands + hook plan

Flags
  --install-skill        install SKILL.md for Claude Code, Cursor, Windsurf, Replit, AGENTS.md agents
  --install-hook         install a git pre-commit hook that runs \`guard --staged\` (add --strict to embed it)
  --print-hook           print the pre-commit hook script instead of installing it
  --json                 machine-readable JSON output
  --strict               warnings also fail (audit: score < 90 fails)
  --ignore <paths>       comma-separated paths/globs to skip (repeatable); also read from ${IGNORE_FILE}
  --help, -h             show this help
  --version, -v          print version

Command options
  guard   --all                  scan the whole working tree instead of the git diff
          --staged               scan only staged content (what the commit will contain)
  rtl     --fix                  rewrite files in place with logical equivalents
  pack    --decision <text>      add a locked decision (repeatable)
          --error <text>         set the last resolved error
          --next <text>          set the single next step
  shorts  --input <dir>          raw folder (default ./raw)
          --out <dir>            output folder (default ./shorts_out)
          --no-analyze           skip ffmpeg silence + loudness analysis
          --min-silence <sec>    shortest pause treated as silence (default 0.6)
          --pad <sec>            margin kept around speech at each cut (default 0.25 before / 0.2 after)
          --lufs <LUFS>          loudness target for loudnorm (default -14)
  any     --cwd <dir>            project directory (default: current directory)
          --target <list>        with --install-skill: claude,cursor,windsurf,replit,agents

Exit codes: 0 clean · 1 blocking findings · 2 usage error · 3 author credits removed or changed`;

const BOOL = new Set(['json', 'strict', 'help', 'fix', 'install-skill', 'install-hook', 'print-hook', 'all', 'staged', 'version', 'no-analyze', 'no-color']);
const STR = new Set(['ignore', 'input', 'out', 'cwd', 'error', 'next', 'decision', 'target', 'min-silence', 'pad', 'lufs']);
const NUMERIC = { 'min-silence': [0.05, 10], pad: [0, 2], lufs: [-40, -5] };
const MULTI = new Set(['ignore', 'decision']);

class UsageError extends Error {}

export function parseArgs(argv) {
  const opts = { ignore: [], decision: [] };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if (a === '-h') a = '--help';
    if (a === '-v') a = '--version';
    if (!a.startsWith('--')) { positional.push(a); continue; }
    let [key, val] = a.slice(2).split(/=(.*)/s);
    if (BOOL.has(key)) { opts[key] = val === undefined ? true : val !== 'false'; continue; }
    if (!STR.has(key)) throw new UsageError(`Unknown flag: --${key}`);
    if (val === undefined) {
      val = argv[++i];
      if (val === undefined || val.startsWith('--')) throw new UsageError(`Flag --${key} needs a value`);
    }
    if (MULTI.has(key)) opts[key].push(val);
    else opts[key] = val;
  }
  for (const [key, [lo, hi]] of Object.entries(NUMERIC)) {
    if (opts[key] === undefined) continue;
    const n = Number(opts[key]);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new UsageError(`--${key} must be a number between ${lo} and ${hi}`);
    opts[key] = n;
  }
  if (opts.all && opts.staged) throw new UsageError('--all and --staged cannot be combined');
  return { opts, positional };
}


// ------------------------------------------------------------ skill installer
const MARK_START = '<!-- ai-shield:start -->';
const MARK_END = '<!-- ai-shield:end -->';

function skillText() {
  const cli = `node ${JSON.stringify(join(ROOT, 'bin', 'cli.mjs'))}`;
  return readFileSync(join(ROOT, 'templates', 'SKILL.md'), 'utf8').replace(/\{\{CLI_FALLBACK\}\}/g, cli);
}

function splitFrontmatter(md) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(md);
  if (!m) return { meta: {}, body: md };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = /^(\w+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]] = kv[2];
  }
  return { meta, body: md.slice(m[0].length) };
}

function writeFileEnsured(p, content) {
  mkdirSync(dirname(p), { recursive: true });
  const prev = existsSync(p) ? readFileSync(p, 'utf8') : null;
  if (prev !== content) writeFileSync(p, content);
  return prev === content ? 'unchanged' : prev === null ? 'created' : 'updated';
}

function upsertBlock(p, block) {
  const prev = existsSync(p) ? readFileSync(p, 'utf8') : '';
  const wrapped = `${MARK_START}\n${block.trim()}\n${MARK_END}`;
  let next;
  const s = prev.indexOf(MARK_START);
  const e = prev.indexOf(MARK_END);
  if (s !== -1 && e > s) next = prev.slice(0, s) + wrapped + prev.slice(e + MARK_END.length);
  else next = `${prev}${prev && !prev.endsWith('\n') ? '\n' : ''}${prev ? '\n' : ''}${wrapped}\n`;
  return writeFileEnsured(p, next);
}

export function installSkill({ cwd, home = homedir(), targets = ['claude', 'cursor', 'windsurf', 'replit', 'agents'] }) {
  const md = skillText();
  const { meta, body } = splitFrontmatter(md);
  const desc = meta.description || 'ai-shield safety checks';
  const results = [];
  const rec = (agent, path, status) => results.push({ agent, path, status });
  for (const t of targets) {
    switch (t) {
      case 'claude':
        rec('claude-code (user)', join(home, '.claude', 'skills', 'ai-shield', 'SKILL.md'), writeFileEnsured(join(home, '.claude', 'skills', 'ai-shield', 'SKILL.md'), md));
        rec('claude-code (project)', join(cwd, '.claude', 'skills', 'ai-shield', 'SKILL.md'), writeFileEnsured(join(cwd, '.claude', 'skills', 'ai-shield', 'SKILL.md'), md));
        break;
      case 'cursor': {
        const p = join(cwd, '.cursor', 'rules', 'ai-shield.mdc');
        rec('cursor', p, writeFileEnsured(p, `---\ndescription: ${desc}\nglobs:\nalwaysApply: false\n---\n${body}`));
        break;
      }
      case 'windsurf': {
        const p = join(cwd, '.windsurf', 'rules', 'ai-shield.md');
        rec('windsurf', p, writeFileEnsured(p, `---\ntrigger: model_decision\ndescription: ${desc}\n---\n${body}`));
        break;
      }
      case 'replit': {
        const p = join(cwd, 'replit.md');
        rec('replit', p, upsertBlock(p, body));
        break;
      }
      case 'agents': {
        const p = join(cwd, 'AGENTS.md');
        rec('agents.md (Codex, Copilot, Gemini, Zed…)', p, upsertBlock(p, body));
        break;
      }
      default:
        throw new UsageError(`Unknown --target "${t}" (use claude,cursor,windsurf,replit,agents)`);
    }
  }
  return { module: 'install-skill', installed: results };
}

// ------------------------------------------------------------ output
function painter(enabled) {
  const wrap = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return { red: wrap(31), yellow: wrap(33), cyan: wrap(36), green: wrap(32), dim: wrap(2), bold: wrap(1) };
}

function printShortsAsset(a, c) {
    console.log(`\n  ${c.bold(a.file)}  ${c.dim(`${a.type} · ${a.durationSeconds ?? '?'}s${a.resolution ? ` · ${a.resolution}` : ''}${a.keptSeconds !== null ? ` · keep ${a.keptSeconds}s (${a.silencesRemoved} silence cut)` : ''}`)}`);
    for (const cmd of a.commands) console.log(`    $ ${cmd}`);
    console.log(`    ${c.bold('Hook plan (first 10 s):')}`);
    for (const b of a.hookPlan.beats) console.log(`      ${String(b.from).padStart(4)}–${String(b.to).padEnd(4)}s ${b.beat}: ${b.direction}`);
    if (a.hookPlan.coldOpenCandidate) console.log(`      cold-open candidate: source ${a.hookPlan.coldOpenCandidate.sourceFrom}s–${a.hookPlan.coldOpenCandidate.sourceTo}s`);
    console.log(`      ${c.dim(a.hookPlan.captionSafeZone)}`);
}

function printHuman(results, c) {
  const icon = { critical: c.red('✖'), warning: c.yellow('▲'), info: c.cyan('•') };
  for (const r of results) {
    if (r.module === 'install-hook') {
      console.log(c.bold('\n▶ install-hook'));
      console.log(r.ok ? `  ${c.green('✔')} pre-commit ${r.status}  ${c.dim(r.path)}` : `  ${c.red('✖')} ${r.error}`);
      continue;
    }
    if (r.module === 'install-skill') {
      console.log(c.bold('\n▶ install-skill'));
      for (const x of r.installed) console.log(`  ${c.green('✔')} ${x.agent.padEnd(42)} ${x.status.padEnd(9)} ${c.dim(x.path)}`);
      continue;
    }
    const extra = [];
    if (r.mode) extra.push(r.mode);
    if (r.note) extra.push(r.note);
    if (r.scannedFiles !== undefined) extra.push(`${r.scannedFiles} file(s)`);
    if (r.filesScanned !== undefined) extra.push(`${r.filesScanned} file(s)`);
    console.log(`\n${c.bold(`▶ ${r.module}`)}  ${c.dim(extra.join(' · '))}`);
    for (const f of r.findings) {
      const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : '(project)';
      console.log(`  ${icon[f.severity]} ${where}  ${c.dim(`[${f.rule}]`)} ${f.message}${f.match ? `  ${c.dim(f.match)}` : ''}`);
      if (f.snippet && f.module === 'guard') console.log(`      ${c.dim(f.snippet)}`);
    }
    if (r.module === 'audit') {
      console.log(`  ${c.bold('Launch readiness:')} ${r.score >= 90 ? c.green(r.score) : r.score >= 50 ? c.yellow(r.score) : c.red(r.score)}/100 — ${r.verdict}`);
      if (r.guardGate && r.guardGate.applied) console.log(`  ${c.red('capped')}: code score ${r.codeScore} → ${r.score} because guard found ${r.guardGate.critical} critical leak(s)`);
      const used = r.exceptions.filter((x) => x.count > 0);
      if (used.length) {
        console.log(`  ${c.dim('Exceptions applied:')}`);
        for (const x of used) console.log(`    ${c.dim(`${x.id} ×${x.count} — ${x.description}`)}`);
      }
    }
    if (r.module === 'rtl' && r.manualReview.length) console.log(`  ${c.yellow(`${r.manualReview.length} hard-coded direction(s) left for manual review`)} ${c.dim('(listed above as manual-review-direction; --fix never rewrites JS/TS objects)')}`);
    if (r.module === 'rtl') console.log(`  ${r.fixMode ? `fixed ${r.physicalCount} physical utilities in ${r.filesChanged} file(s)` : `${r.physicalCount} physical utilities (run with --fix)`}; Arabic fonts: ${r.arabicFonts.join(', ') || 'none'}`);
    if (r.module === 'pack') {
      console.log(`  ${r.changed ? 'wrote' : 'unchanged'} ${r.path} (${r.lines} lines)`);
      console.log(`  next step: ${r.sections.nextStep}`);
      if (r.trimmed.sensitive || r.trimmed.decisions) console.log(`  ${c.dim(`trimmed to fit 150 lines: ${r.trimmed.sensitive} sensitive, ${r.trimmed.decisions} decision entr(ies)`)}`);
    }
    if (r.module === 'shorts') {
      console.log(`  ffmpeg: ${r.ffmpeg || c.red('missing')} · raw untouched: ${r.rawUntouched ? c.green('yes') : c.red('NO')} · output: ${r.output || '-'}`);
      for (const a of r.assets) printShortsAsset(a, c);
    }
    const s = r.summary;
    if (s) console.log(`  ${c.dim(`${s.critical} critical · ${s.warning} warning · ${s.info} info`)}`);
  }
}

export function exitCodeFor(results, strict) {
  for (const r of results) {
    if (r.module === 'install-hook' && !r.ok) return 2;
    if (!r.summary) continue;
    if (r.summary.critical > 0) return 1;
    if (strict && r.summary.warning > 0) return 1;
    if (r.module === 'audit' && r.score < (strict ? 90 : 50)) return 1;
  }
  return 0;
}

// ------------------------------------------------------------ main
export function main(argv = process.argv.slice(2)) {
  const credits = checkAttribution(ROOT);
  if (credits.length) { console.error(attributionMessage(credits)); return 3; }
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    console.error(`ai-shield: ${e.message}\nRun "ai-shield --help" for usage.`);
    return 2;
  }
  const { opts, positional } = parsed;
  if (opts.help) { console.log(HELP); return 0; }
  if (opts.version) { console.log(PKG.version); return 0; }
  const cmd = positional[0];
  if (cmd && !COMMANDS.includes(cmd)) {
    console.error(`ai-shield: unknown command "${cmd}"\nRun "ai-shield --help" for usage.`);
    return 2;
  }
  if (positional.length > 1) {
    console.error(`ai-shield: unexpected argument "${positional[1]}"`);
    return 2;
  }
  const cwd = resolve(opts.cwd || process.cwd());
  if (!existsSync(cwd)) { console.error(`ai-shield: --cwd ${cwd} does not exist`); return 2; }
  const ignore = createIgnore([...loadIgnoreFile(cwd), ...opts.ignore]);
  const cliPath = fileURLToPath(import.meta.url);
  if (opts['print-hook']) { console.log(`#!/bin/sh\n${hookScript(cliPath, { strict: !!opts.strict })}`); return 0; }
  const results = [];
  try {
    if (opts['install-skill']) {
      const targets = opts.target ? opts.target.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      results.push(installSkill({ cwd, targets }));
    }
    if (opts['install-hook']) {
      results.push({ module: 'install-hook', ...installHook(cwd, cliPath, { strict: !!opts.strict }) });
    }
    const installOnly = (opts['install-skill'] || opts['install-hook']) && !cmd;
    if (!installOnly) {
      const guardOpts = { cwd, ignore, all: !!opts.all, staged: !!opts.staged };
      switch (cmd) {
        case undefined: {
          const guard = runGuard(guardOpts);
          results.push(guard, runAudit({ cwd, ignore, guard }));
          break;
        }
        case 'guard': results.push(runGuard(guardOpts)); break;
        case 'rtl': results.push(runRtl({ cwd, ignore, fix: !!opts.fix })); break;
        case 'audit': results.push(runAudit({ cwd, ignore, guard: runGuard(guardOpts) })); break;
        case 'pack': results.push(runPack({ cwd, ignore, decisions: opts.decision, error: opts.error, next: opts.next })); break;
        case 'shorts': results.push(runShorts({ cwd, input: opts.input || 'raw', out: opts.out || 'shorts_out', analyze: !opts['no-analyze'], minSilence: opts['min-silence'], pad: opts.pad, lufs: opts.lufs })); break;
        default: break;
      }
    }
  } catch (e) {
    if (e instanceof UsageError) { console.error(`ai-shield: ${e.message}`); return 2; }
    throw e;
  }
  const code = exitCodeFor(results, !!opts.strict);
  if (opts.json) {
    const payload = { tool: 'ai-shield', version: PKG.version, author: PKG.author, command: cmd || (opts['install-hook'] ? 'install-hook' : opts['install-skill'] ? 'install-skill' : 'default'), cwd, strict: !!opts.strict, exitCode: code, results };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    const color = !opts['no-color'] && !process.env.NO_COLOR && process.stdout.isTTY;
    printHuman(results, painter(color));
    console.log(code === 0 ? '\nai-shield: pass' : '\nai-shield: FAIL (blocking findings above)');
  }
  return code;
}

process.exitCode = main();

# ai-shield

**English** · [العربية](README.ar.md)

[![tests](https://github.com/dhari-dev/ai-shield/actions/workflows/test.yml/badge.svg)](https://github.com/dhari-dev/ai-shield/actions/workflows/test.yml)
![node](https://img.shields.io/badge/node-%3E%3D18.17.0-339933)
![dependencies](https://img.shields.io/badge/dependencies-0-blue)
![license](https://img.shields.io/badge/license-MIT-green)

**Check AI-written code before it ships.**

ai-shield by Dhari (ضاري) · https://github.com/dhari-dev

ai-shield is a free, open-source, **zero-dependency** Node.js CLI **and** a universal AI-agent skill.
It catches leaked keys before you commit, fixes Arabic (RTL) layouts, scores how ready your code is
for launch, keeps a short `HANDOFF.md` for the next session, and prepares vertical Shorts from raw
recordings. It works with Claude Code, Cursor, Windsurf, Replit and any agent that reads `AGENTS.md`.

---

## Contents

- [Why](#why)
- [Quick start](#quick-start)
- [The five modules](#the-five-modules)
  - [guard: secret guard](#guard-secret-guard)
  - [rtl: Arabic / RTL fixer](#rtl-arabic--rtl-fixer)
  - [audit: launch-readiness score](#audit-launch-readiness-score)
  - [pack: HANDOFF.md](#pack-handoffmd)
  - [shorts: Shorts prep](#shorts-shorts-prep)
- [Install the agent skill](#install-the-agent-skill)
- [Git pre-commit hook](#git-pre-commit-hook)
- [Flags](#flags)
- [Ignoring files](#ignoring-files)
- [How the checks work](#how-the-checks-work)
- [Project structure](#project-structure)
- [Development](#development)
- [License](#license)

---

## Why

AI agents write a lot of code fast. They also paste API keys into source files, use `ml-4` where an
Arabic layout needs `ms-4`, leave empty `catch {}` blocks and run a database query inside a loop.
ai-shield runs in seconds, needs nothing but Node.js, and blocks the commit when something is
actually dangerous.

## Quick start

```bash
git clone https://github.com/dhari-dev/ai-shield.git
cd ai-shield
npm install -g .          # installs the `ai-shield` command

cd ~/my-project
ai-shield                 # guard + audit
ai-shield --install-hook  # block leaked keys on every commit
ai-shield --install-skill # teach your AI agent to run it
```

No install? Run it straight from the clone: `node bin/cli.mjs --help`.

Requires **Node.js ≥ 18.17.0** (the full test suite passes on 18.17.0 and 22.x).
Optional: `git` (diff-aware guard and pack; without git, guard scans the whole tree) and
`ffmpeg` + `ffprobe` (Shorts analysis; without them the commands are still printed, with an install hint).

---

## The five modules

| Module | Command | In one line |
|---|---|---|
| Secret guard | `ai-shield guard` | Finds leaked keys, tokens and passwords in what you are about to commit, and redacts them. |
| RTL fixer | `ai-shield rtl [--fix]` | Turns physical Tailwind/CSS (`ml-`, `text-left`) into logical (`ms-`, `text-start`) for Arabic UIs. |
| Anti-slop audit | `ai-shield audit` | TODOs, stubs, swallowed errors, N+1 queries and risky code, with a 0–100 score. |
| Context pack | `ai-shield pack` | Writes a `HANDOFF.md` under 150 lines for the next person or agent. |
| Shorts prep | `ai-shield shorts` | Cuts silences and builds 1080×1920 Shorts commands from `./raw`, never touching the originals. |

Running `ai-shield` with no command runs **guard + audit**, which is what the pre-commit hook uses.

The outputs below are real runs on a small demo project (a leaked key, a payment route, an Arabic page
and a slow loop).

### guard: secret guard

Scans the **added lines** of the git diff (or the index with `--staged`) for:

- API keys: OpenAI, Anthropic, AWS (access + secret), GitHub, Google, Slack, npm
- Payment keys: Moyasar / Tap / Stripe `sk_live_` and `sk_test_`
- Discord bot tokens and webhooks
- Database URIs with passwords, `PRIVATE KEY` blocks, inline `Bearer` tokens, JWTs,
  service-account key files and hard-coded credentials

Every match is **redacted** (only the first 4 characters are shown). It also checks that `.env`,
`*.pem`, `*.key` and `service-account*.json` are gitignored and never tracked, and it warns about
external network calls and edits to **auth, session, payment, Moyasar and Tap** routes.

```text
$ ai-shield guard

▶ guard  git-diff · no commits yet — staged + untracked · 5 file(s)
  ▲ app/api/checkout/route.js:1  [external-network-call] fetch() to external host api.partner.example
  ▲ app/api/checkout/route.js:1  [sensitive-route-edit] Edits 2 line(s) in payment code ("checkout") — require human review before push
  ✖ src/config.js:1  [database-uri] Database URI with credentials detected in an added line  postgres://admin:********@db.prod.example.com:5432/shop
  ✖ src/pay.js:1  [payment-secret-key] Payment secret key (Moyasar / Tap / Stripe) detected in an added line  sk_l********[redacted:32]
  ▲ src/pay.js:1  [sensitive-route-edit] Edits 2 line(s) in payment code ("pay") — require human review before push
  • .gitignore  [gitignore-gaps] .gitignore does not cover: .env, .env.local, .env.production, private.key, server.pem, service-account.json
  2 critical · 3 warning · 1 info

ai-shield: FAIL (blocking findings above)
```

`✖` critical (blocks, exit 1) · `▲` warning · `•` info.

| Option | Meaning |
|---|---|
| `--staged` | Scan only what the commit will contain (the index). Used by the hook. |
| `--all` | Scan the whole working tree instead of the diff. |
| `--strict` | Warnings (network calls, payment/auth edits) also fail. |

### rtl: Arabic / RTL fixer

Rewrites physical utilities in HTML / JSX / TSX / Vue / Svelte / CSS / Tailwind config to logical ones:
`ml-→ms-`, `pl-→ps-`, `left-→start-`, `text-left→text-start`, `border-l→border-s`, `rounded-l→rounded-s`,
`scroll-ml→scroll-ms`, `float-left→float-start`. Where no logical utility exists it adds an RTL mirror
(`space-x-*` → `rtl:space-x-reverse`, `translate-x-*` → `rtl:-translate-x-*`), and it converts CSS,
inline and JSX-style properties. It checks `<html lang="ar" dir="rtl">` (with `--fix` it adds `dir="rtl"` and sets
`lang="ar"`), Arabic fonts and dark-mode contrast. Hard-coded directions in JS/TS objects and `el.style.left` writes are listed for **manual
review** and never rewritten automatically.

```text
$ ai-shield rtl

▶ rtl  5 file(s)
  ▲ index.html:4  [physical-class] ml-4 → ms-4
  ▲ index.html:4  [physical-class] pl-2 → ps-2
  ▲ index.html:4  [physical-class] text-left → text-start
  ▲ index.html:4  [physical-class] border-l → border-s
  ▲ (project)  [no-arabic-font] No Arabic font declared (e.g. IBM Plex Sans Arabic, Tajawal, Cairo, Noto Sans Arabic)
  • (project)  [no-dark-mode] No dark mode detected (dark: variants, prefers-color-scheme, darkMode) — contrast checks skipped
  4 physical utilities (run with --fix); Arabic fonts: none
  0 critical · 5 warning · 1 info
```

Run `ai-shield rtl --fix` to rewrite the files in place. Commit first, so you can review the diff.

### audit: launch-readiness score

Finds `TODO`/`FIXME`, stubs, empty / silent / swallowing `catch`/`except`, nesting ≥ 3, N+1 queries,
and security risks: `eval` / `new Function`, shell commands built from strings, `innerHTML` /
`dangerouslySetInnerHTML` with dynamic values, and open CORS (`*`). It gives a **0–100 score**
(90+ is launch-ready), **capped at 89 while guard finds a leak**, and lists which exceptions it applied.
Supports JS, TS, Python, Go, Rust, Java and more.

```text
$ ai-shield audit

▶ audit  4 file(s)
  ▲ src/orders.js:1  [todo] TODO: add pagination
  ▲ src/orders.js:5  [empty-catch] Empty catch block swallows the error
  ▲ src/orders.js:4  [query-in-loop] Query db.query() inside a loop (depth 1) — N+1; batch with IN / findMany / Promise.all on one query
  Launch readiness: 86/100 — almost ready
  0 critical · 3 warning · 0 info
```

With `--strict`, a score below 90 fails (the default fails below 50).

### pack: HANDOFF.md

Writes or updates `HANDOFF.md` (**under 150 lines**) with exactly four sections: sensitive files,
locked decisions, the last resolved error, and the single next step. Entries you write yourself are
kept; entries marked `_(auto)_` are regenerated. Decisions and errors are never duplicated, even with
different case, spacing or punctuation.

```text
$ ai-shield pack --decision "Payments go through Moyasar" --error "Fixed CSRF on /login" --next "Ship checkout"

▶ pack
  ▲ src/config.js:1  [secret-blocks-handoff] A hard-coded secret was found — next step points at it
  wrote HANDOFF.md (17 lines)
```

```markdown
# HANDOFF

## Sensitive files
- `src/config.js` — hard-coded secret: database-uri _(auto)_
- `src/pay.js` — hard-coded secret: payment-secret-key (**NOT gitignored**) _(auto)_
- `app/api/checkout/route.js` — payment code _(auto)_

## Locked decisions
- Payments go through Moyasar

## Last resolved error
- Fixed CSRF on /login

## Next step
- Ship checkout
```

### shorts: Shorts prep

Reads `./raw` (or `--input <dir>`), checks `ffmpeg`, detects silence, measures loudness **on the audio
that is kept**, and prints ready commands: silence trim, a **1080×1920** render with 2-pass linear
`loudnorm` to −14 LUFS, and a 10-second hook preview. It also prints a hook plan for the first 10
seconds and a safe zone for on-screen text. **Raw files are never modified** (verified by hash in the tests).

```text
$ ai-shield shorts

▶ shorts
  ffmpeg: ffmpeg version 6.1.1 · raw untouched: yes · output: shorts_out

  raw/talk.wav  audio · 5.5s · keep 4.45s (1 silence cut)
    $ mkdir -p shorts_out
    $ ffmpeg -hide_banner -y -i raw/talk.wav -filter_complex "[0:a]atrim=start=0.000:end=2.200,asetpts=PTS-STARTPTS[a0];[0:a]atrim=start=3.250:end=5.500,asetpts=PTS-STARTPTS[a1];[a0][a1]concat=n=2:v=0:a=1[a]" ... shorts_out/talk.trimmed.m4a
    $ ffmpeg -hide_banner -y -i shorts_out/talk.trimmed.m4a -filter_complex "[0:a]loudnorm=I=-14:TP=-1.5:... showwaves=s=1080x1920 ..." ... shorts_out/talk.short.mp4
    $ ffmpeg -hide_banner -y -i shorts_out/talk.short.mp4 -t 10 ... shorts_out/talk.hook10.mp4
    Hook plan (first 10 s):
         0–1.5 s Pattern interrupt: Start mid-motion or on the strongest frame; punch-in zoom 100→110% or a hard cut.
       1.5–3   s Claim: Say the result/claim in one sentence; burn it in as on-screen text, max 6 words.
         3–6   s Stakes: Show the problem or the cost of not knowing; cut every 1–1.5 s.
         6–10  s Open loop: Promise the payoff and withhold it until after 10 s.
      cold-open candidate: source 3.25s–5.5s
      Keep text inside x 60–1020, y 288–1632 (outside top/bottom 15% and right-side UI buttons).
```

| Option | Default | Meaning |
|---|---|---|
| `--input <dir>` | `./raw` | Folder with raw clips |
| `--out <dir>` | `./shorts_out` | Output folder for the commands |
| `--min-silence <s>` | `0.6` | Shortest pause treated as silence |
| `--pad <s>` | `0.25` / `0.2` | Margin kept before / after speech at each cut |
| `--lufs <n>` | `-14` | Loudness target |
| `--no-analyze` | | Skip ffmpeg silence and loudness analysis |

---

## Install the agent skill

```bash
ai-shield --install-skill                 # all targets
ai-shield --install-skill --target claude,cursor
```

| Agent | File written |
|---|---|
| Claude Code | `~/.claude/skills/ai-shield/SKILL.md` and `./.claude/skills/ai-shield/SKILL.md` |
| Cursor | `./.cursor/rules/ai-shield.mdc` |
| Windsurf | `./.windsurf/rules/ai-shield.md` |
| Replit Agent | block in `./replit.md` |
| Codex, Copilot, Gemini CLI, Zed and other AGENTS.md readers | block in `./AGENTS.md` |

Blocks are wrapped in `<!-- ai-shield:start/end -->` markers, so reinstalling updates them in place
and never duplicates or touches the rest of the file. The skill text lives in
[`templates/SKILL.md`](templates/SKILL.md).

## Git pre-commit hook

```bash
ai-shield --install-hook            # writes .git/hooks/pre-commit (respects core.hooksPath)
ai-shield --install-hook --strict   # warnings block the commit too
ai-shield --print-hook              # print the script (Husky, lefthook, CI)
```

The hook runs `ai-shield guard --staged`, which scans exactly what the commit will contain.
An existing hook is kept, and the ai-shield block sits between `# >>> ai-shield >>>` markers, so
reinstalling replaces it in place.

## Flags

| Flag | Meaning |
|---|---|
| `--install-skill` | Install SKILL.md for supported agents (`--target` narrows it) |
| `--install-hook` / `--print-hook` | Install / print the git pre-commit hook (`guard --staged`) |
| `--json` | One JSON document on stdout: `{ tool, version, command, exitCode, results[] }` |
| `--strict` | Warnings fail; audit fails below 90 instead of below 50 |
| `--ignore <paths>` | Comma-separated paths/globs, repeatable |
| `--all` | guard: scan the full tree |
| `--staged` | guard: scan only staged content |
| `--fix` | rtl: apply rewrites |
| `--decision`, `--error`, `--next` | pack: manual entries (kept across runs) |
| `--input`, `--out`, `--no-analyze`, `--min-silence`, `--pad`, `--lufs` | shorts |
| `--cwd <dir>` | Run against another directory |
| `--help`, `--version` | |

**Exit codes:** `0` clean · `1` blocking findings (any critical; with `--strict` any warning) ·
`2` usage error (unknown flag, invalid value, conflicting options, hook outside a git repo) ·
`3` the author credits in `LICENSE`, `package.json` or the READMEs were removed or changed.

Examples:

```bash
ai-shield guard --strict
ai-shield guard --all
ai-shield rtl --fix
ai-shield audit --json
ai-shield --ignore "legacy,**/*.min.js" --json
ai-shield shorts --input ./raw --out ./shorts_out
```

## Ignoring files

- **One line:** put `ai-shield-ignore` in a comment on that line to silence a confirmed false positive.
- **`.ai-shieldignore`:** gitignore-style file at the project root: one glob per line, `#` comments,
  `!pattern` to re-include (even inside a default-ignored folder such as `build/`). It is merged with `--ignore`.
- `node_modules`, `.git`, `dist`, `build`, `.next`, `out`, `coverage` and similar folders are always skipped.

## How the checks work

- **guard** parses `git diff -U0 HEAD` (or `--cached` for `--staged` and before the first commit) line by line,
  keeping added (`+`) and removed (`-`) lines apart:
  - a secret on an **added** line is critical (exit 1)
  - a secret on an **unchanged** line of a changed file is a warning (rotate it)
  - a secret on a **removed** line is info only, because it was deleted (but stays in history)

  Untracked files count as added. Placeholders (`${DB_PASSWORD}`, `process.env.X`, `your-key-here`) are
  skipped, and credentials for a local database are warnings. A tracked `.env` or private-key file is
  critical; an un-ignored one is a warning; `.gitignore` gaps are info.
- **rtl** only rewrites inside class contexts: `class`/`className`, `cn()`/`clsx()`/`cva()`/`twMerge()`,
  `` tw`` ``, `@apply` and Tailwind config strings. Prose is never touched, and neither are `rtl:`/`ltr:`
  variants. CSS comments are masked before matching. The dark-mode check compares the Tailwind
  shades of each element's text and background (white = 0, black = 1000) and warns when they are
  fewer than 500 apart. It also warns about light backgrounds or dark text that have no `dark:` variant.
- **audit** blanks out strings, comments and regex literals while keeping the original offsets, so
  line numbers stay exact and text never triggers a structural rule. Loop depth is measured from
  `for`/`while`/`do` ranges and the callbacks of `.map`/`.forEach`/`.reduce`… (Python uses
  indentation). Each finding category has a capped penalty, so the score is deterministic and stays
  between 0 and 100. It reports, in `exceptions`, every rule it deliberately skipped:
  `SCREAMING_CASE.exec()` calls are not DB queries, `catch` blocks with an explaining comment become
  info, and `ai-shield-ignore` lines are suppressed. When guard finds a critical leak the score is
  capped at 89 (`guardGate`).
- **pack** regenerates the entries marked `_(auto)_` from sensitive file names, `git check-ignore`,
  `package.json` and the lockfile, ADRs and `DECISIONS.md`, commits whose message starts with
  `decision:`, and the latest `fix:` commit. The next step goes to a leaked secret first, then to the
  most serious audit finding. Over 150 lines, it trims auto sensitive files first, then auto decisions,
  then the oldest manual ones. The four sections are always present.
- **shorts** runs `silencedetect` at −35 dB with a 0.6 s minimum (`--min-silence`), so breaths stay in.
  Each speech run keeps 0.25 s before and 0.2 s after (`--pad`) so sentence onsets are never clipped, and
  gaps under 0.3 s are merged. Loudness is measured with `loudnorm` on exactly the kept audio, then
  applied as a linear 2-pass `loudnorm` in the render (−14 LUFS, −1.5 dBTP). The trim cuts each speech segment with `trim`/`atrim`,
  resets its timestamps and joins the pieces with `concat`, so audio and video stay in sync and the
  output is exactly as long as the kept speech (verified on ffmpeg 6.1 and 8). Landscape clips get a blurred-background 1080×1920 frame instead of a
  hard crop. Audio-only input becomes a waveform video.

## Project structure

```text
ai-shield/
├── bin/
│   └── cli.mjs              # CLI: argument parsing, help, skill + hook install
├── checks/
│   ├── common.mjs           # shared helpers (file walk, ignore rules, running commands, summary)
│   ├── secret-guard.mjs     # guard
│   ├── rtl-fixer.mjs        # rtl
│   ├── anti-slop.mjs        # audit
│   ├── context-pack.mjs     # pack
│   └── shorts-prep.mjs      # shorts
├── templates/
│   └── SKILL.md             # agent skill installed by --install-skill
├── test/
│   └── run.mjs              # 45 end-to-end + unit tests (node --test)
├── docs/
│   └── SUMMARY-AR.md        # full Arabic summary of the work and v1.1.0 upgrade
├── .github/workflows/test.yml
├── CHANGELOG.md
├── CONTRIBUTING.md
├── LICENSE
├── README.md / README.ar.md
└── package.json
```

## Development

```bash
node --test                          # 45 tests, fixtures are built in a temp dir
node bin/cli.mjs --all --ignore test # ai-shield audits itself
```

The test file contains **fake** keys on purpose (split into pieces so they are never a real token).
That is why `guard --all` flags `test/run.mjs` when you run it on the whole repo; use `--ignore test`.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to add a new check, and [CHANGELOG.md](CHANGELOG.md)
for what changed in each version.

## License

[MIT](LICENSE)

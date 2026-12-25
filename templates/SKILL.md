---
name: ai-shield
description: Pre-commit safety and launch-readiness checks for AI-written code. Use this skill before every commit or push, when setting up a git pre-commit hook, after generating or editing code, and whenever the user mentions secrets, API keys, Discord tokens, .env, database URLs, auth/session/payment (Moyasar, Tap, Stripe) changes, Arabic/RTL layout, dir="rtl", Tailwind ml-/mr-/pl-/pr- classes, dark-mode contrast, TODO/stub cleanup, empty try/catch, N+1 queries, "is this ready to launch", handing work to another agent (HANDOFF.md), or cutting raw footage into vertical 1080x1920 Shorts/Reels with ffmpeg — even if they do not name ai-shield.
---

# ai-shield

Zero-dependency Node.js CLI that checks AI-written code before it ships. Run it; do not
re-implement its checks by hand. Every command supports `--json` for machine-readable output.

**CLI:** `ai-shield` if installed globally, otherwise `{{CLI_FALLBACK}}`.

## When to run what

| Situation | Command |
|---|---|
| Before any commit / push, after generating code | `ai-shield --json` (guard + audit) |
| Set up automatic protection once per repo | `ai-shield --install-hook` (pre-commit runs `guard --staged`) |
| Changes touch auth, session, payment, Moyasar, Tap, env, tokens | `ai-shield guard --json --strict` |
| Arabic / RTL UI, Tailwind or CSS layout work | `ai-shield rtl --json`, then `ai-shield rtl --fix` |
| "Is it ready?" / before launch | `ai-shield audit --json` (0–100 score) |
| Ending a session or handing off to another agent | `ai-shield pack --next "<one step>"` |
| Raw clips in `./raw` that must become Shorts | `ai-shield shorts --input ./raw --json` |

## How to act on results

1. **guard — critical findings block the commit.** Remove the secret from the code, move it to an
   environment variable or secret manager, and tell the user to **rotate** the key (it may already be
   in history). Never print, echo, or paste the raw secret: the CLI already redacts it; quote only the
   redacted form. A tracked `.env`/key file is critical too: `git rm --cached` it and add it to
   `.gitignore`. `secret-removed` (info) means a secret was deleted in this diff — fine to commit, but
   still recommend rotation. External `fetch`/network calls and edits in auth/session/payment routes are
   warnings: explain each one to the user and get explicit approval before pushing.
2. **rtl** — prefer logical utilities (`ms- me- ps- pe- start- end- text-start text-end`). Run
   `--fix` to rewrite safely; `rtl:`/`ltr:` variants are left alone on purpose. Then fix
   every `manual-review-direction` warning by hand (JS/TS style objects, `el.style.left`) — `--fix`
   never rewrites those. Then fix project-level warnings: `lang="ar" dir="rtl"` on `<html>`, an Arabic font (IBM Plex Sans Arabic, Tajawal,
   Cairo, Noto Sans Arabic…), and `dark:` text/background pairs with enough contrast.
3. **audit** — fix every `eval`, `shell-injection`, `unsafe-html`, `open-cors`, `stub`, `empty-catch`,
   `silent-catch`, `swallowed-*` and `query-in-loop` finding before calling work done. The score cannot
   reach 90 while guard reports a leak. A score below 90 is not launch-ready; below 50 exits non-zero.
   Re-run until the score stops improving and report the final score honestly.
4. **pack** — keeps `HANDOFF.md` under 150 lines with only: sensitive files, locked decisions, last
   resolved error, and one next step. Record decisions with `--decision "..."`, the fixed error with
   `--error "..."`, and the next step with `--next "..."`. Read `HANDOFF.md` first when resuming work.
5. **shorts** — never modify files in the input folder; outputs go to `shorts_out/`. Run the emitted
   commands in order (trim → render 1080x1920 with loudnorm → 10-second hook preview) and follow the hook
   plan beats. Tune cuts with `--min-silence` / `--pad` and loudness with `--lufs`.
   If ffmpeg is missing, relay the install command the CLI prints.

## Flags

`--json` machine output · `--strict` warnings also fail · `--ignore <paths>` comma-separated globs (also
`.ai-shieldignore`) · `--install-hook` / `--print-hook` · `--staged` / `--all` (guard) · `--fix` (rtl) ·
`--input` / `--out` / `--min-silence` / `--pad` / `--lufs` (shorts) · `--help`.

Exit codes: `0` clean, `1` blocking findings, `2` usage error. Suppress a known false positive on one
line with a trailing `ai-shield-ignore` comment — never to hide a real secret.

# Changelog

## 1.1.0

### guard
- Added (`+`) and removed (`-`) lines are kept apart: a removed key is info and does not block the commit; an old key on an unchanged line is a warning.
- Checks that `.env`, `.pem`, `.key` and `service-account.json` are covered by `.gitignore`; a tracked one is critical.
- New detections: `PRIVATE KEY` blocks, inline `Bearer` tokens, AWS secret keys, `npm_` tokens, `_authToken`, service-account files.
- New flags: `--install-hook`, `--print-hook`, `--staged`. The pre-commit hook runs `guard --staged`.

### rtl
- `border-l→border-s`, `scroll-ml→scroll-ms`.
- `space-x` / `divide-x` get `rtl:*-reverse`; `translate-x` gets an `rtl:` mirror. `inset-x` and `scroll-mx/px` are symmetric and stay as they are.
- Checks `lang="ar"` together with `dir="rtl"`.
- left/right inside JS/TS objects and `el.style.left` are listed for manual review, never rewritten.

### audit
- Detects `eval`, `new Function`, shell commands built by concatenation, dynamic `innerHTML` / `dangerouslySetInnerHTML`, and `CORS *`.
- Score is capped at 89 while guard finds a leak.
- Report lists the exceptions it applied (`KW.exec()`, documented `catch`).

### pack
- `--decision` and `--error` are never duplicated, regardless of case, spacing or punctuation.
- Over 150 lines it trims in a fixed order: auto sensitive files, auto decisions, then the oldest manual entries. The four sections are always present.

### shorts
- Loudness measured with `loudnorm` on the kept audio and applied as linear 2-pass to −14 LUFS.
- New flags: `--min-silence` (default 0.6 s), `--pad` (0.25 s before / 0.2 s after speech), `--lufs`.
- Raw files are never touched (verified by hash in the tests).

### CLI
- `.ai-shieldignore` file (`#` comments, `!` to re-include).
- `engines >= 18.17.0`; full test suite passes on 18.17.0.
- Unknown flag, invalid value or conflicting options exit with code 2.


# Changelog

## Unreleased

### Added
- **Node 26:** tested on Node 26.15.1, the newest release; CI now runs Node 18.17, 22 and 26.
- **Author credits:** ai-shield checks at start-up that the credits of its author, Dhari (ضاري), are in place: the copyright line in `LICENSE`, `author` in `package.json`, and the credit line in `README.md` and `README.ar.md`. If any of them is removed or changed, it stops with exit code `3` and says what is missing.

### Fixed
- **rtl:** `--fix` on an `<html>` tag without `dir` wrote the tag name twice (`<html<html dir="rtl" ...>`). It now inserts only the attributes.
- **rtl:** `--fix` now changes a non-RTL `lang` on `<html>` (for example `lang="en"`) to `lang="ar"`, so the page no longer says English while laid out right-to-left.
- **shorts:** on ffmpeg 8 the trimmed video kept the full source length, because `select` + `setpts=N/FRAME_RATE/TB` did not re-time it. Trimming now uses `trim`/`atrim` + `concat`, and the output matches the kept speech on ffmpeg 6.1 and 8.

### Tests
- New tests for the `<html>` fix and the trim graph (45 tests).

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


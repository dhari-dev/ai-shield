# Contributing to ai-shield

[العربية بالأسفل](#المساهمة-بالعربي)

Thanks for helping. ai-shield has **no dependencies**, and it should stay that way: use only Node.js
built-ins (`node:fs`, `node:path`, `node:child_process`, `node:test` …).

## Setup

```bash
git clone https://github.com/dharialanzi012-maker/ai-shield.git
cd ai-shield
node --test                 # all 43 tests should pass
node bin/cli.mjs --help
```

Node.js ≥ 18.17.0. Install `ffmpeg` if you work on `shorts`.

## Where things live

| You want to change | File |
|---|---|
| Flags, help text, skill/hook install | `bin/cli.mjs` |
| A secret pattern | `checks/secret-guard.mjs` (the `SECRET_RULES` list) |
| An RTL rewrite | `checks/rtl-fixer.mjs` |
| An audit rule or the score | `checks/anti-slop.mjs` |
| HANDOFF.md layout | `checks/context-pack.mjs` |
| Shorts commands | `checks/shorts-prep.mjs` |
| File walk, ignore rules, shared helpers | `checks/common.mjs` |
| What agents are told | `templates/SKILL.md` |

## Rules

1. **Add a test** in `test/run.mjs` for every new rule or fix. Tests build their own fixtures in a temp folder.
2. **Never commit a real key.** Fake keys in tests are split into pieces (`'sk_live_' + '...'`) so GitHub
   push protection and scanners never see a whole token. Do the same.
3. A finding needs a `rule` id, a `severity` (`critical`, `warning`, `info`), a file and a line.
   Only things that are actually dangerous should be `critical`, because critical blocks the commit.
4. Keep output redacted: never print more than the first 4 characters of a secret.
5. Run `node bin/cli.mjs --all --ignore test` before opening a pull request; it should pass.

## Pull requests

- One topic per pull request, with a short description of what changed and why.
- Update `README.md`, `README.ar.md` and `CHANGELOG.md` when behaviour or flags change.

---

<div dir="rtl">

## المساهمة بالعربي

شكرًا على مساعدتك. ai-shield **ما يعتمد على أي مكتبة خارجية**، ونبيه يبقى كذا: استخدم أدوات Node.js الأساسية بس.

**التشغيل:** انسخ المستودع، وشغّل `node --test`، ولازم تنجح الاختبارات الـ 43 كلها.

**القواعد:**
1. كل قاعدة جديدة أو تصليح لازم له اختبار في `test/run.mjs`.
2. لا ترفع مفتاح حقيقي أبدًا. المفاتيح الوهمية في الاختبارات مقسّمة أجزاء (`'sk_live_' + '...'`) عشان ما يشوفها أي فاحص كمفتاح كامل.
3. كل نتيجة لها `rule` و`severity` (خطير، تحذير، ملاحظة) وملف وسطر. "خطير" بس للشي الخطير فعلًا لأنه يوقف الـ commit.
4. لا تطبع أكثر من أول 4 أحرف من أي سر.
5. قبل الـ pull request شغّل `node bin/cli.mjs --all --ignore test` ولازم ينجح.
6. إذا تغيّر سلوك أو خيار، حدّث `README.md` و`README.ar.md` و`CHANGELOG.md`.

</div>

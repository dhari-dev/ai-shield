<div dir="rtl">

# ai-shield

[English](README.md) · **العربية**

[![tests](https://github.com/dharialanzi012-maker/ai-shield/actions/workflows/test.yml/badge.svg)](https://github.com/dharialanzi012-maker/ai-shield/actions/workflows/test.yml)
![node](https://img.shields.io/badge/node-%3E%3D18.17.0-339933)
![dependencies](https://img.shields.io/badge/dependencies-0-blue)
![license](https://img.shields.io/badge/license-MIT-green)

**افحص الكود اللي كتبه الذكاء الاصطناعي قبل لا تطلقه.**

ai-shield أداة سطر أوامر مجانية ومفتوحة المصدر، مكتوبة بـ Node.js، **وما تعتمد على أي مكتبة خارجية**.
وهي بنفس الوقت مهارة (skill) لوكلاء الذكاء الاصطناعي.
تكشف المفاتيح المسرّبة قبل الـ commit، وتصلّح الواجهات العربية (RTL)، وتعطيك درجة جاهزية للإطلاق،
وتكتب ملف تسليم مختصر `HANDOFF.md` للجلسة الجاية، وتجهّز مقاطع Shorts عمودية من التسجيلات الخام.
تشتغل مع Claude Code وCursor وWindsurf وReplit وأي وكيل يقرأ `AGENTS.md`.

---

## المحتويات

- [ليش ai-shield؟](#ليش-ai-shield)
- [البداية السريعة](#البداية-السريعة)
- [الوحدات الخمس](#الوحدات-الخمس)
  - [guard: حارس الأسرار](#guard-حارس-الأسرار)
  - [rtl: تحويل الواجهة للعربي](#rtl-تحويل-الواجهة-للعربي)
  - [audit: درجة الجاهزية للإطلاق](#audit-درجة-الجاهزية-للإطلاق)
  - [pack: ملف التسليم HANDOFF.md](#pack-ملف-التسليم-handoffmd)
  - [shorts: تجهيز المقاطع القصيرة](#shorts-تجهيز-المقاطع-القصيرة)
- [تثبيت المهارة للوكلاء](#تثبيت-المهارة-للوكلاء)
- [فحص تلقائي قبل كل commit](#فحص-تلقائي-قبل-كل-commit)
- [الخيارات ورموز الخروج](#الخيارات-ورموز-الخروج)
- [تجاهل ملفات أو سطور](#تجاهل-ملفات-أو-سطور)
- [هيكل المشروع](#هيكل-المشروع)
- [التطوير والاختبارات](#التطوير-والاختبارات)
- [مشاكل معروفة](#مشاكل-معروفة)
- [الرخصة](#الرخصة)

---

## ليش ai-shield؟

وكلاء الذكاء الاصطناعي يكتبون كود كثير وبسرعة، لكنهم أحيانًا يلصقون مفتاح API داخل الكود،
ويستخدمون `ml-4` في صفحة عربية تحتاج `ms-4`، ويتركون `catch {}` فاضي، ويستعلمون من قاعدة البيانات داخل حلقة.
ai-shield يفحص هذا كله في ثواني، وما يحتاج غير Node.js، ويوقف الـ commit إذا فيه شي خطير فعلًا.

## البداية السريعة

<div dir="ltr">

```bash
git clone https://github.com/dharialanzi012-maker/ai-shield.git
cd ai-shield
npm install -g .          # يثبّت أمر ai-shield

cd ~/my-project
ai-shield                 # guard + audit
ai-shield --install-hook  # يمنع أي مفتاح مسرّب في كل commit
ai-shield --install-skill # يعلّم وكيل الذكاء الاصطناعي يشغّله
```

</div>

تبي تشغّله بدون تثبيت؟ من داخل المجلد: `node bin/cli.mjs --help`

**المتطلبات:** Node.js نسخة 18.17.0 أو أحدث (الاختبارات كلها تنجح على 18.17.0 و 22).
**اختياري:** `git` عشان guard وpack يقرون الفروقات (بدونه يفحص كل الملفات)،
و`ffmpeg` و`ffprobe` لتحليل المقاطع (بدونهم يطلع لك الأوامر برضو مع طريقة التثبيت).

---

## الوحدات الخمس

| الوحدة | الأمر | باختصار |
|---|---|---|
| حارس الأسرار | `ai-shield guard` | يلقى المفاتيح والتوكنات وكلمات السر في اللي بترفعه، ويخفيها. |
| تحويل RTL | `ai-shield rtl [--fix]` | يحوّل `ml-` و`text-left` إلى `ms-` و`text-start` للواجهات العربية. |
| فحص الجاهزية | `ai-shield audit` | TODO، دوال ناقصة، أخطاء مبلوعة، استعلامات N+1، كود خطير، ودرجة من 100. |
| ملف التسليم | `ai-shield pack` | يكتب `HANDOFF.md` أقل من 150 سطر للي بعدك. |
| تجهيز Shorts | `ai-shield shorts` | يقص السكتات ويطلّع أوامر 1080×1920 من مجلد `./raw` بدون ما يلمس الأصل. |

لو كتبت `ai-shield` بدون أمر، يشغّل **guard + audit**، وهذا اللي يشغّله الـ hook قبل الـ commit.

المخرجات تحت من تشغيل حقيقي على مشروع تجريبي صغير (فيه مفتاح مسرّب، ومسار دفع، وصفحة عربية، وحلقة بطيئة).

### guard: حارس الأسرار

يفحص **السطور المضافة** في git diff (أو اللي في الـ index مع `--staged`) ويكشف:

- مفاتيح API: OpenAI وAnthropic وAWS (المفتاح والسر) وGitHub وGoogle وSlack وnpm
- مفاتيح الدفع: `sk_live_` و`sk_test_` حق ميسّر (Moyasar) وTap وStripe
- توكنات بوتات Discord وروابط الـ webhook
- روابط قواعد البيانات اللي فيها كلمة سر، والمفاتيح الخاصة `PRIVATE KEY`، و`Bearer` داخل الكود، وJWT،
  وملفات service account، وكلمات السر المكتوبة في الكود

أي سر يلقاه **يخفيه** ويطلع منه أول 4 أحرف بس. ويتأكد إن `.env` و`*.pem` و`*.key` و`service-account*.json`
مضافة لـ `.gitignore` وما هي مرفوعة، وينبّه على طلبات الشبكة لمواقع خارجية وعلى أي تعديل في ملفات
**تسجيل الدخول والجلسات والدفع وميسّر وTap**.

<div dir="ltr">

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

</div>

`✖` خطير (يوقف ويرجع exit 1) · `▲` تحذير · `•` ملاحظة.

| الخيار | وش يسوي |
|---|---|
| `--staged` | يفحص بس اللي بيدخل في الـ commit. هذا اللي يستخدمه الـ hook. |
| `--all` | يفحص كل الملفات بدل الفروقات. |
| `--strict` | التحذيرات (طلبات الشبكة، تعديل الدفع والدخول) توقف برضو. |

**كيف يقرر:**
- سر في سطر **مضاف** = خطير ويوقف.
- سر في سطر قديم **ما تغيّر** داخل ملف تعدّل = تحذير (غيّر المفتاح).
- سر في سطر **محذوف** = ملاحظة بس، لأنه انحذف (لكنه باقي في التاريخ).
- القيم الوهمية مثل `${DB_PASSWORD}` و`process.env.X` و`your-key-here` ما تنحسب.

### rtl: تحويل الواجهة للعربي

يحوّل الكلاسات الفيزيائية في HTML وJSX وTSX وVue وSvelte وCSS وإعدادات Tailwind إلى كلاسات منطقية:
`ml-←ms-`، `pl-←ps-`، `left-←start-`، `text-left←text-start`، `border-l←border-s`، `rounded-l←rounded-s`،
`scroll-ml←scroll-ms`، `float-left←float-start`.
واللي ما له بديل منطقي يضيف له نسخة معكوسة (`space-x-*` تنضاف لها `rtl:space-x-reverse`، و`translate-x-*` تنضاف لها `rtl:-translate-x-*`).
ويحوّل خصائص CSS مثل `margin-left` إلى `margin-inline-start`.
ويتأكد من `<html lang="ar" dir="rtl">`، ومن وجود خط عربي، ومن تباين الوضع الداكن.
الاتجاهات المكتوبة داخل كائنات JS/TS و`el.style.left` تطلع في قائمة **مراجعة يدوية** وما تتعدّل تلقائيًا.
وما يلمس النص العادي ولا `rtl:` و`ltr:`.

<div dir="ltr">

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

</div>

بدون `--fix` يعطيك تقرير بس. مع `ai-shield rtl --fix` يعدّل الملفات مباشرة، فسوّ commit قبلها عشان تراجع الفرق.

### audit: درجة الجاهزية للإطلاق

يطلّع مع رقم السطر: `TODO` و`FIXME`، والدوال الفاضية أو "not implemented"، و`catch` الفاضي أو الصامت،
والحلقات المتداخلة 3 مستويات أو أكثر، والاستعلامات داخل الحلقات (N+1).
ويكشف الكود الخطير: `eval` و`new Function`، وأوامر shell مبنية بدمج نصوص، و`innerHTML` و`dangerouslySetInnerHTML` بقيم متغيرة، و`CORS *`.
ويعطي **درجة من 0 إلى 100**، و90 وفوق يعني جاهز للإطلاق. **الدرجة ما تتعدى 89 إذا guard لقى تسريب.**
ويدعم JS وTS وPython وGo وRust وJava وغيرها.

<div dir="ltr">

```text
$ ai-shield audit

▶ audit  4 file(s)
  ▲ src/orders.js:1  [todo] TODO: add pagination
  ▲ src/orders.js:5  [empty-catch] Empty catch block swallows the error
  ▲ src/orders.js:4  [query-in-loop] Query db.query() inside a loop (depth 1) — N+1; batch with IN / findMany / Promise.all on one query
  Launch readiness: 86/100 — almost ready
  0 critical · 3 warning · 0 info
```

</div>

مع `--strict` أي درجة تحت 90 تفشل (الافتراضي يفشل تحت 50).
والتقرير يذكر الاستثناءات اللي طبّقها، مثل إن `KW.exec()` مو استعلام قاعدة بيانات، وإن `catch` اللي فيه تعليق يشرح السبب ينحسب ملاحظة بس.

### pack: ملف التسليم HANDOFF.md

يكتب `HANDOFF.md` أو يحدّثه، ويبقيه **أقل من 150 سطر**، بأربعة أقسام بس:
الملفات الحساسة، والقرارات المثبّتة، وآخر خطأ انحل، والخطوة الجاية وحدة.
اللي تكتبه بيدك يبقى، والبنود اللي عليها `_(auto)_` تتولّد من جديد.
وما يكرر قرار أو خطأ حتى لو اختلفت الحروف أو المسافات أو علامات الترقيم.

<div dir="ltr">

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

</div>

إذا زاد عن 150 سطر يقص بهالترتيب: الملفات الحساسة التلقائية، بعدها القرارات التلقائية، بعدها اليدوية الأقدم. والأقسام الأربعة دايم موجودة.

### shorts: تجهيز المقاطع القصيرة

يقرأ `./raw` (أو المجلد اللي تحدده بـ `--input`)، ويتأكد إن `ffmpeg` موجود، ويكشف السكتات،
ويقيس الصوت **على الجزء اللي بينحفظ بس**، ويطلّع أوامر جاهزة: قص السكتات، وتحويل لمقاس **1080×1920**
مع ضبط الصوت على −14 LUFS بمرحلتين، ومعاينة أول 10 ثواني.
ويعطيك خطة هوك لأول 10 ثواني، ومنطقة آمنة للنص على الشاشة.
**الملفات الأصلية ما تنلمس أبدًا**، والاختبارات تتأكد منها بالـ hash.

<div dir="ltr">

```text
$ ai-shield shorts

▶ shorts
  ffmpeg: ffmpeg version 6.1.1 · raw untouched: yes · output: shorts_out

  raw/talk.wav  audio · 5.5s · keep 4.45s (1 silence cut)
    $ mkdir -p shorts_out
    $ ffmpeg ... -af "aselect='between(t,0.000,2.200)+between(t,3.250,5.500)',asetpts=N/SR/TB" ... shorts_out/talk.trimmed.m4a
    $ ffmpeg ... "loudnorm=I=-14:TP=-1.5:... showwaves=s=1080x1920 ..." ... shorts_out/talk.short.mp4
    $ ffmpeg ... -t 10 ... shorts_out/talk.hook10.mp4
    Hook plan (first 10 s):
         0–1.5 s Pattern interrupt
       1.5–3   s Claim
         3–6   s Stakes
         6–10  s Open loop
      cold-open candidate: source 3.25s–5.5s
      Keep text inside x 60–1020, y 288–1632
```

</div>

| الخيار | الافتراضي | وش يسوي |
|---|---|---|
| `--input <dir>` | `./raw` | مجلد المقاطع الخام |
| `--out <dir>` | `./shorts_out` | مجلد الناتج |
| `--min-silence <s>` | `0.6` | أقصر سكتة تنحسب سكتة (ثواني) |
| `--pad <s>` | `0.25` / `0.2` | هامش قبل وبعد الكلام عشان ما تنقص بداية الجملة |
| `--lufs <n>` | `-14` | مستوى الصوت المستهدف |
| `--no-analyze` | | بدون تحليل السكتات والصوت |

المقاطع العرضية تاخذ خلفية مغبّشة بدل القص، والصوت بدون فيديو يتحول لفيديو موجة صوتية.

---

## تثبيت المهارة للوكلاء

<div dir="ltr">

```bash
ai-shield --install-skill                 # كل الوكلاء
ai-shield --install-skill --target claude,cursor
```

</div>

| الوكيل | الملف اللي ينكتب |
|---|---|
| Claude Code | `~/.claude/skills/ai-shield/SKILL.md` و `./.claude/skills/ai-shield/SKILL.md` |
| Cursor | `./.cursor/rules/ai-shield.mdc` |
| Windsurf | `./.windsurf/rules/ai-shield.md` |
| Replit Agent | قسم داخل `./replit.md` |
| Codex وCopilot وGemini CLI وZed وغيرهم | قسم داخل `./AGENTS.md` |

القسم يكون بين علامات `<!-- ai-shield:start/end -->`، فلو ثبّتها مرة ثانية يتحدّث مكانه بدون تكرار وبدون ما يلمس باقي الملف.
نص المهارة موجود في [`templates/SKILL.md`](templates/SKILL.md).

## فحص تلقائي قبل كل commit

<div dir="ltr">

```bash
ai-shield --install-hook            # يكتب .git/hooks/pre-commit
ai-shield --install-hook --strict   # التحذيرات توقف الـ commit برضو
ai-shield --print-hook              # يطبع السكربت (لـ Husky أو lefthook أو CI)
```

</div>

الـ hook يشغّل `ai-shield guard --staged`، يعني يفحص بالضبط اللي بيدخل في الـ commit.
لو عندك hook قديم يبقى، وقسم ai-shield يكون بين علامات `# >>> ai-shield >>>`.

## الخيارات ورموز الخروج

| الخيار | وش يسوي |
|---|---|
| `--install-skill` | يثبّت المهارة للوكلاء (`--target` يحدد مين) |
| `--install-hook` / `--print-hook` | يثبّت أو يطبع الـ hook |
| `--json` | مخرجات JSON: `{ tool, version, command, exitCode, results[] }` |
| `--strict` | التحذيرات تفشل، وaudit يفشل تحت 90 |
| `--ignore <paths>` | مسارات أو أنماط تتجاهلها، مفصولة بفاصلة |
| `--all` / `--staged` | لـ guard |
| `--fix` | لـ rtl |
| `--decision` / `--error` / `--next` | لـ pack |
| `--input` / `--out` / `--no-analyze` / `--min-silence` / `--pad` / `--lufs` | لـ shorts |
| `--cwd <dir>` | يشتغل على مجلد ثاني |
| `--help` / `--version` | |

**رموز الخروج:** `0` نظيف · `1` فيه مشاكل تمنع (أي خطير، ومع `--strict` أي تحذير) · `2` خطأ في الاستخدام.

## تجاهل ملفات أو سطور

- **سطر واحد:** حط `ai-shield-ignore` في تعليق على السطر إذا كان إنذار كاذب.
- **ملف `.ai-shieldignore`:** في جذر المشروع، نمط في كل سطر مثل `.gitignore`، يدعم `#` للتعليق و`!` للاستثناء.
- المجلدات `node_modules` و`.git` و`dist` و`build` و`.next` و`out` و`coverage` تتجاهل دايم.

## هيكل المشروع

<div dir="ltr">

```text
ai-shield/
├── bin/cli.mjs              # الواجهة وقراءة الخيارات وتثبيت المهارة والـ hook
├── checks/
│   ├── common.mjs           # أدوات مشتركة
│   ├── secret-guard.mjs     # guard
│   ├── rtl-fixer.mjs        # rtl
│   ├── anti-slop.mjs        # audit
│   ├── context-pack.mjs     # pack
│   └── shorts-prep.mjs      # shorts
├── templates/SKILL.md       # المهارة للوكلاء
├── test/run.mjs             # 43 اختبار
├── docs/SUMMARY-AR.md       # ملخص كامل للشغل وترقية 1.1.0
├── CHANGELOG.md
├── CONTRIBUTING.md
└── package.json
```

</div>

## التطوير والاختبارات

<div dir="ltr">

```bash
node --test                          # 43 اختبار
node bin/cli.mjs --all --ignore test # الأداة تفحص نفسها
```

</div>

ملف الاختبارات فيه مفاتيح **وهمية** مقصودة ومقسّمة على أجزاء عشان ما تكون مفتاح حقيقي،
عشان كذا `guard --all` على المشروع كامل يطلّع `test/run.mjs`. استخدم `--ignore test`.
للمساهمة اقرأ [CONTRIBUTING.md](CONTRIBUTING.md)، وللتغييرات [CHANGELOG.md](CHANGELOG.md).

## مشاكل معروفة

- `rtl --fix` على `<html>` ما فيه `dir` يكتب `<html<html dir="rtl" ...>` (يتكرر اسم الوسم)،
  و`lang="en"` ينذكر في التقرير لكن ما يتغيّر إلى `ar`.
  لين ينصلح، أضف `dir="rtl" lang="ar"` على `<html>` بيدك قبل `--fix`.
  مكان الكود: `checks/rtl-fixer.mjs` في خطوة `<html dir="rtl">`.

## الرخصة

[MIT](LICENSE)

</div>

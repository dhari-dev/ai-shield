// shorts: inspect ./raw (or --input), verify ffmpeg, never touch raw assets, and emit
// silence-trim + 1080x1920 render commands plus a first-10-second hook plan.
import { existsSync, statSync } from 'node:fs';
import { join, relative, resolve, basename, extname, sep } from 'node:path';
import { walkFiles, createIgnore, runCmd, commandVersion, summarize, shellQuote } from './common.mjs';

export const VIDEO_EXT = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.avi', '.mts', '.m2ts', '.3gp']);
export const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus']);

// minSilence: shortest pause that counts as silence (shorter breaths stay in).
// padBefore/padAfter: kept margin around each speech run so sentence onsets/tails are never clipped.
export const SILENCE = { noiseDb: -35, minSilence: 0.6, padBefore: 0.25, padAfter: 0.2, minSegment: 0.2, mergeGap: 0.3 };
export const LOUDNESS = { lufs: -14, truePeak: -1.5, lra: 11 };
const r3 = (n) => Math.round(n * 1000) / 1000;
const fmt = (n) => r3(n).toFixed(3);

function snapshot(abs) {
  const st = statSync(abs);
  return `${st.size}:${st.mtimeMs}:${st.ino}`;
}

function probe(abs) {
  const r = runCmd('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', abs]);
  if (!r.ok) return null;
  try {
    const j = JSON.parse(r.stdout);
    const v = (j.streams || []).find((s) => s.codec_type === 'video');
    const a = (j.streams || []).find((s) => s.codec_type === 'audio');
    return { duration: Number(j.format && j.format.duration) || null, width: v ? v.width : null, height: v ? v.height : null, hasVideo: !!v, hasAudio: !!a };
  } catch {
    return null; // ffprobe printed non-JSON → treat as "no probe info"
  }
}

/** Parse ffmpeg silencedetect stderr into silence intervals. */
export function parseSilence(stderr, duration) {
  const silences = [];
  let open = null;
  for (const line of String(stderr).split('\n')) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) { open = Math.max(0, Number(s[1])); continue; }
    const e = /silence_end:\s*([\d.]+)/.exec(line);
    if (e && open !== null) { silences.push([open, Number(e[1])]); open = null; }
  }
  if (open !== null && duration) silences.push([open, duration]);
  return silences;
}

/** Complement of silences over [0, duration] with padding, merging and min length. */
export function speechSegments(silences, duration, opts = SILENCE) {
  if (!duration || duration <= 0) return [];
  const segs = [];
  let cursor = 0;
  for (const [s, e] of [...silences].sort((a, b) => a[0] - b[0])) {
    if (s > cursor) segs.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  if (cursor < duration) segs.push([cursor, duration]);
  const before = opts.padBefore ?? opts.pad ?? 0;
  const after = opts.padAfter ?? opts.pad ?? 0;
  const padded = segs.map(([a, b]) => [Math.max(0, a - before), Math.min(duration, b + after)]);
  const merged = [];
  for (const seg of padded) {
    const last = merged[merged.length - 1];
    if (last && seg[0] - last[1] <= opts.mergeGap) last[1] = Math.max(last[1], seg[1]);
    else merged.push([...seg]);
  }
  return merged.filter(([a, b]) => b - a >= opts.minSegment).map(([a, b]) => [r3(a), r3(b)]);
}

export function selectExpr(segments) {
  return segments.map(([a, b]) => `between(t,${fmt(a)},${fmt(b)})`).join('+');
}

/**
 * Filter graph that keeps only `segments` with trim/atrim + concat. Each piece is re-timed
 * from zero (setpts=PTS-STARTPTS), so the output is exactly as long as the kept speech.
 * select+setpts=N/FRAME_RATE/TB kept the full source length on ffmpeg 8, so it is not used for video.
 */
export function trimConcatGraph(segments, { video = true } = {}) {
  const parts = [];
  const pads = [];
  segments.forEach(([a, b], i) => {
    if (video) parts.push(`[0:v]trim=start=${fmt(a)}:end=${fmt(b)},setpts=PTS-STARTPTS[v${i}]`);
    parts.push(`[0:a]atrim=start=${fmt(a)}:end=${fmt(b)},asetpts=PTS-STARTPTS[a${i}]`);
    pads.push(video ? `[v${i}][a${i}]` : `[a${i}]`);
  });
  parts.push(`${pads.join('')}concat=n=${segments.length}:v=${video ? 1 : 0}:a=1${video ? '[v]' : ''}[a]`);
  return parts.join(';');
}

/** Parse the JSON block printed by loudnorm=print_format=json. */
export function parseLoudnorm(stderr) {
  const m = /\{\s*"input_i"[\s\S]*?\}/.exec(String(stderr));
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const num = (k) => Number(j[k]);
    const out = { input_i: num('input_i'), input_tp: num('input_tp'), input_lra: num('input_lra'), input_thresh: num('input_thresh'), target_offset: num('target_offset') };
    return Object.values(out).every(Number.isFinite) ? out : null;
  } catch {
    return null; // malformed loudnorm output → fall back to single-pass normalisation
  }
}

export function loudnormFilter(target = LOUDNESS, measured = null) {
  const base = `loudnorm=I=${target.lufs}:TP=${target.truePeak}:LRA=${target.lra}`;
  const m = measured;
  const two = m ? `:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true` : '';
  return `${base}${two},aresample=48000`;
}

const VERTICAL_CROP = 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,format=yuv420p';
const VERTICAL_BLUR_V = '[0:v]split=2[bgsrc][fgsrc];[bgsrc]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:2[bg];[fgsrc]scale=1080:1920:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=30,format=yuv420p[v]';
const X264 = '-c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p';
const AAC = '-c:a aac -b:a 160k -ar 48000';

function hookPlan(segments, duration, cmdBase) {
  const timeline = [];
  let t = 0;
  for (const [a, b] of segments) {
    if (t >= 10) break;
    const take = Math.min(b - a, 10 - t);
    timeline.push({ shortFrom: r3(t), shortTo: r3(t + take), sourceFrom: r3(a), sourceTo: r3(a + take) });
    t += take;
  }
  const longest = segments.reduce((best, s) => (!best || s[1] - s[0] > best[1] - best[0] ? s : best), null);
  return {
    windowSeconds: 10,
    sourceMap: timeline,
    coldOpenCandidate: longest ? { sourceFrom: longest[0], sourceTo: r3(Math.min(longest[1], longest[0] + 10)), reason: 'longest uninterrupted speech run — usually the core statement; consider opening on it' } : null,
    beats: [
      { from: 0, to: 1.5, beat: 'Pattern interrupt', direction: 'Start mid-motion or on the strongest frame; punch-in zoom 100→110% or a hard cut. No logo, no greeting.' },
      { from: 1.5, to: 3, beat: 'Claim', direction: 'Say the result/claim in one sentence; burn it in as on-screen text, max 6 words, high contrast.' },
      { from: 3, to: 6, beat: 'Stakes', direction: 'Show the problem or the cost of not knowing; cut every 1–1.5 s to keep visual change.' },
      { from: 6, to: 10, beat: 'Open loop', direction: 'Promise the payoff ("the third one surprised me…") and withhold it until after 10 s.' },
    ],
    captionSafeZone: 'Keep text inside x 60–1020, y 288–1632 (outside top/bottom 15% and right-side UI buttons).',
    durationSeconds: duration ? r3(duration) : null,
    commands: cmdBase,
  };
}

export function runShorts({ cwd = process.cwd(), input = 'raw', out = 'shorts_out', analyze = true, minSilence = SILENCE.minSilence, pad = null, lufs = LOUDNESS.lufs } = {}) {
  const sil = { ...SILENCE, minSilence: Number(minSilence), ...(pad !== null && pad !== undefined ? { padBefore: Number(pad), padAfter: Number(pad) } : {}) };
  const target = { ...LOUDNESS, lufs: Number(lufs) };
  const findings = [];
  const inputDir = resolve(cwd, input);
  const rel = (p) => relative(cwd, p) || '.';
  const ffmpegVersion = commandVersion('ffmpeg', ['-hide_banner', '-version']);
  const ffprobeVersion = commandVersion('ffprobe', ['-hide_banner', '-version']);
  const base = { module: 'shorts', settings: { silence: sil, loudness: target }, input: rel(inputDir), output: null, ffmpeg: ffmpegVersion, ffprobe: ffprobeVersion, analyzed: false, rawUntouched: true, assets: [], findings };

  if (!ffmpegVersion) {
    findings.push({ module: 'shorts', rule: 'ffmpeg-missing', severity: 'warning', file: null, line: null, message: 'ffmpeg not found on PATH — commands are emitted but not analyzed. Install: macOS `brew install ffmpeg`, Debian/Ubuntu `sudo apt-get install -y ffmpeg`, Windows `winget install Gyan.FFmpeg`' });
  }
  if (!existsSync(inputDir) || !statSync(inputDir).isDirectory()) {
    findings.push({ module: 'shorts', rule: 'input-missing', severity: 'critical', file: rel(inputDir), line: null, message: `Input folder not found. Create it and drop raw clips in: mkdir -p ${shellQuote(rel(inputDir))}` });
    return { ...base, summary: summarize(findings) };
  }
  let outDir = resolve(cwd, out);
  if (outDir === inputDir || outDir.startsWith(inputDir + sep)) {
    findings.push({ module: 'shorts', rule: 'output-inside-raw', severity: 'warning', file: rel(outDir), line: null, message: 'Output folder was inside the raw folder — moved next to it so raw assets stay untouched' });
    outDir = resolve(inputDir, '..', `${basename(inputDir)}_shorts_out`);
  }
  base.output = rel(outDir);

  const media = walkFiles(inputDir, { ignore: createIgnore() }).filter((f) => VIDEO_EXT.has(extname(f).toLowerCase()) || AUDIO_EXT.has(extname(f).toLowerCase()));
  if (!media.length) {
    findings.push({ module: 'shorts', rule: 'no-media', severity: 'warning', file: rel(inputDir), line: null, message: `No media found (video: ${[...VIDEO_EXT].join(' ')}; audio: ${[...AUDIO_EXT].join(' ')})` });
    return { ...base, summary: summarize(findings) };
  }
  const before = new Map(media.map((f) => [f, snapshot(join(inputDir, f))]));
  const canAnalyze = analyze && !!ffmpegVersion;
  base.analyzed = canAnalyze;
  const q = shellQuote;

  for (const f of media) {
    const abs = join(inputDir, f);
    const ext = extname(f).toLowerCase();
    const isAudio = AUDIO_EXT.has(ext);
    const stem = f.slice(0, -ext.length).replace(/[\\/]/g, '__');
    const inRel = rel(abs);
    const o = (suffix) => rel(join(outDir, `${stem}${suffix}`));
    const info = ffprobeVersion ? probe(abs) : null;
    const hasAudio = info ? info.hasAudio : true;
    const detectCmd = `ffmpeg -hide_banner -nostats -i ${q(inRel)} -vn -af silencedetect=noise=${sil.noiseDb}dB:d=${sil.minSilence} -f null -`;
    let segments = null;
    let duration = info ? info.duration : null;
    if (canAnalyze && hasAudio) {
      const r = runCmd('ffmpeg', ['-hide_banner', '-nostats', '-i', abs, '-vn', '-af', `silencedetect=noise=${sil.noiseDb}dB:d=${sil.minSilence}`, '-f', 'null', '-'], { timeout: 600000 });
      const dm = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(r.stderr);
      if (!duration && dm) duration = Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]);
      if (r.status === 0) segments = speechSegments(parseSilence(r.stderr, duration), duration, sil);
      else findings.push({ module: 'shorts', rule: 'analyze-failed', severity: 'warning', file: inRel, line: null, message: `silencedetect failed: ${(r.stderr.trim().split('\n').pop() || r.error || '').slice(0, 160)}` });
    } else if (canAnalyze && !hasAudio) {
      findings.push({ module: 'shorts', rule: 'no-audio-stream', severity: 'info', file: inRel, line: null, message: 'No audio stream — silence trimming skipped, render uses the full clip' });
    }

    const commands = [`mkdir -p ${q(rel(outDir))}`];
    let trimmed = inRel;
    let kept = null;
    const silenceCount = segments ? Math.max(0, segments.length - 1) : null;
    if (segments && segments.length) {
      kept = r3(segments.reduce((s, [a, b]) => s + (b - a), 0));
      const removesNothing = segments.length === 1 && segments[0][0] <= 0.001 && duration && segments[0][1] >= duration - 0.001;
      if (removesNothing) {
        trimmed = inRel;
      } else if (isAudio) {
        trimmed = o('.trimmed.m4a');
        commands.push(`ffmpeg -hide_banner -y -i ${q(inRel)} -filter_complex "${trimConcatGraph(segments, { video: false })}" -map "[a]" ${AAC} ${q(trimmed)}`);
      } else {
        trimmed = o('.trimmed.mp4');
        commands.push(`ffmpeg -hide_banner -y -i ${q(inRel)} -filter_complex "${trimConcatGraph(segments)}" -map "[v]" -map "[a]" -c:v libx264 -preset veryfast -crf 18 -pix_fmt yuv420p ${AAC} ${q(trimmed)}`);
      }
    } else if (segments && !segments.length) {
      findings.push({ module: 'shorts', rule: 'all-silent', severity: 'warning', file: inRel, line: null, message: `Entire clip is below ${sil.noiseDb} dB — nothing to keep; check the mic track` });
    } else if (!canAnalyze && isAudio) {
      trimmed = o('.trimmed.m4a');
      commands.push(`ffmpeg -hide_banner -y -i ${q(inRel)} -af "silenceremove=start_periods=1:start_duration=0.2:start_threshold=${sil.noiseDb}dB:stop_periods=-1:stop_duration=${sil.minSilence}:stop_threshold=${sil.noiseDb}dB" ${AAC} ${q(trimmed)}`);
    } else if (!canAnalyze) {
      commands.push(`# trim needs silence timestamps: run the detect command, then re-run \`ai-shield shorts\` with ffmpeg installed`);
    }

    // loudness: measure the audio that will actually be kept (same select), then 2-pass linear loudnorm
    const keepChain = segments && segments.length ? `aselect='${selectExpr(segments)}',asetpts=N/SR/TB,` : '';
    const measureFilter = `${keepChain}loudnorm=I=${target.lufs}:TP=${target.truePeak}:LRA=${target.lra}:print_format=json`;
    const loudnessCmd = `ffmpeg -hide_banner -nostats -i ${q(inRel)} -vn -af "${measureFilter}" -f null -`;
    let loudness = null;
    if (canAnalyze && hasAudio && (!segments || segments.length)) {
      const lr = runCmd('ffmpeg', ['-hide_banner', '-nostats', '-i', abs, '-vn', '-af', measureFilter, '-f', 'null', '-'], { timeout: 600000 });
      const measured = lr.status === 0 ? parseLoudnorm(lr.stderr) : null;
      if (measured) {
        loudness = { measuredLUFS: measured.input_i, truePeak: measured.input_tp, lra: measured.input_lra, targetLUFS: target.lufs, gainDb: r3(target.lufs - measured.input_i), measured };
        if (measured.input_i < -30) findings.push({ module: 'shorts', rule: 'very-quiet', severity: 'info', file: inRel, line: null, message: `Speech is very quiet (${measured.input_i} LUFS) — normalising adds ${r3(target.lufs - measured.input_i)} dB; check mic gain / noise` });
        if (measured.input_tp > -1) findings.push({ module: 'shorts', rule: 'clipping-risk', severity: 'info', file: inRel, line: null, message: `True peak ${measured.input_tp} dBTP is above -1 — source may already be clipped` });
      } else {
        findings.push({ module: 'shorts', rule: 'loudness-failed', severity: 'info', file: inRel, line: null, message: 'Loudness measurement failed — render uses single-pass loudnorm' });
      }
    }
    const LN = loudnormFilter(target, loudness ? loudness.measured : null);

    const short = o('.short.mp4');
    if (isAudio) {
      commands.push(`ffmpeg -hide_banner -y -i ${q(trimmed)} -filter_complex "[0:a]${LN},asplit=2[aw][ao];[aw]showwaves=s=1080x1920:mode=cline:rate=30:colors=white,format=yuv420p[v]" -map "[v]" -map "[ao]" ${X264} ${AAC} -shortest -movflags +faststart ${q(short)}`);
    } else {
      const landscape = !info || !info.width || info.width > info.height;
      if (landscape) {
        const graph = hasAudio ? `${VERTICAL_BLUR_V};[0:a]${LN}[a]` : VERTICAL_BLUR_V;
        commands.push(`ffmpeg -hide_banner -y -i ${q(trimmed)} -filter_complex "${graph}" -map "[v]"${hasAudio ? ' -map "[a]"' : ''} ${X264}${hasAudio ? ` ${AAC}` : ''} -movflags +faststart ${q(short)}`);
      } else {
        commands.push(`ffmpeg -hide_banner -y -i ${q(trimmed)} -vf "${VERTICAL_CROP}"${hasAudio ? ` -af "${LN}"` : ''} ${X264}${hasAudio ? ` ${AAC}` : ''} -movflags +faststart ${q(short)}`);
      }
    }
    const hookPreview = `ffmpeg -hide_banner -y -i ${q(short)} -t 10 ${X264}${hasAudio || isAudio ? ` ${AAC}` : ''} ${q(o('.hook10.mp4'))}`;
    commands.push(hookPreview);
    const plan = hookPlan(segments && segments.length ? segments : (duration ? [[0, r3(duration)]] : []), duration, { preview: hookPreview });
    if (plan.coldOpenCandidate && segments && segments.length > 1) {
      const c = plan.coldOpenCandidate;
      plan.commands.coldOpen = `ffmpeg -hide_banner -y -ss ${fmt(c.sourceFrom)} -i ${q(inRel)} -t ${fmt(c.sourceTo - c.sourceFrom)} ${isAudio ? AAC : `${X264}${hasAudio ? ` ${AAC}` : ''}`} ${q(o(isAudio ? '.coldopen.m4a' : '.coldopen.mp4'))}`;
    }
    if (kept && kept > 180) findings.push({ module: 'shorts', rule: 'too-long', severity: 'info', file: inRel, line: null, message: `Trimmed length ${kept}s exceeds 180 s — split into several Shorts` });

    base.assets.push({
      file: inRel, type: isAudio ? 'audio' : 'video',
      durationSeconds: duration ? r3(duration) : null,
      resolution: info && info.width ? `${info.width}x${info.height}` : null,
      silencesRemoved: silenceCount, keptSeconds: kept, segments,
      loudness, analyzeCommand: detectCmd, loudnessCommand: loudnessCmd, commands, hookPlan: plan,
    });
  }

  for (const f of media) {
    if (snapshot(join(inputDir, f)) !== before.get(f)) {
      base.rawUntouched = false;
      findings.push({ module: 'shorts', rule: 'raw-modified', severity: 'critical', file: rel(join(inputDir, f)), line: null, message: 'Raw asset changed during the run' });
    }
  }
  return { ...base, summary: summarize(findings) };
}

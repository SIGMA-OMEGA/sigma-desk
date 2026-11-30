'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const runtimeDir = process.env.PI_VOICE_RUNTIME_DIR || path.resolve(__dirname, '..', 'vendor', 'voice-runtime');
const modelsDir = path.join(runtimeDir, 'models');
const idleTimeoutMs = Math.max(60_000, Number(process.env.PI_VOICE_IDLE_MS || 600_000));

const SAMPLE_RATE = 16000;
const VAD_WINDOW = 512;
const PRE_ROLL_MAX = 4096; // ~256ms pre-roll before VAD triggers
const HYP_MIN_SAMPLES = 5600; // ~0.35s minimum before first live hypothesis
const HYP_STEP_SAMPLES = 4800; // ~0.30s audio growth between live hypotheses
const HYP_MIN_INTERVAL_MS = 320;
const MAX_ACTIVE_SAMPLES = SAMPLE_RATE * 14; // safety cap for single live preview buffer

let sherpa = null;
let recognizer = null;
let punctuation = null;
let punctuationUnavailable = false;
let vad = null;
let idleTimer = null;

// Active live streaming session state
let streamActive = false;
let vadRemainder = new Float32Array(0);
let preRollChunks = [];
let preRollSamples = 0;
let activeChunks = [];
let activeSamples = 0;
let speechActive = false;
let lastHypSamples = 0;
let lastHypAt = 0;
let lastHypText = '';

function resetIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!streamActive) process.exit(0);
    else resetIdleTimer();
  }, idleTimeoutMs);
  if (idleTimer.unref) idleTimer.unref();
}

function send(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function ensureModelsLoaded() {
  const t0 = Date.now();
  if (!sherpa) {
    // chdir into modelsDir so C++ ONNX/sherpa-onnx loads relative ASCII filenames reliably even under Chinese paths
    process.chdir(modelsDir);
    sherpa = require(path.join(runtimeDir, 'node_modules', 'sherpa-onnx-node'));
  }
  if (!recognizer) {
    const cpuCount = Math.max(1, (os.cpus() || []).length);
    const numThreads = Math.min(4, Math.max(2, Math.floor(cpuCount / 2)));
    recognizer = new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        paraformer: { model: 'model.int8.onnx' },
        tokens: 'tokens.txt',
        modelType: 'paraformer',
        provider: 'cpu',
        numThreads,
        debug: false,
      },
    });
  }
  if (!punctuation && !punctuationUnavailable && fs.existsSync(path.join(modelsDir, 'punctuation.int8.onnx'))) {
    try {
      punctuation = new sherpa.OfflinePunctuation({
        model: { ctTransformer: 'punctuation.int8.onnx', numThreads: 1 },
      });
    } catch {
      punctuationUnavailable = true;
    }
  }
  if (!vad && fs.existsSync(path.join(modelsDir, 'silero_vad.onnx'))) {
    vad = new sherpa.Vad(
      {
        sileroVad: {
          model: 'silero_vad.onnx',
          threshold: 0.38,
          minSilenceDuration: 0.55,
          minSpeechDuration: 0.2,
          maxSpeechDuration: 12,
          windowSize: VAD_WINDOW,
        },
        sampleRate: SAMPLE_RATE,
        provider: 'cpu',
        numThreads: 1,
      },
      30
    );
  }
  return Date.now() - t0;
}

function cleanParaformerText(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s.replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2');
  s = s.replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2');
  s = s.replace(/\s+([，。？！、；：,.!?;:])/g, '$1');
  return s.trim();
}

function peakAmplitude(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 4) {
    const v = Math.abs(samples[i]);
    if (v > peak) peak = v;
  }
  return peak;
}

function decodeSamples(samples, sampleRate, withPunctuation) {
  if (!samples || samples.length < Math.floor(sampleRate * 0.12)) return '';
  if (peakAmplitude(samples) < 0.004) return '';

  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate });
  recognizer.decode(stream);
  const result = recognizer.getResult(stream);
  const rawText = cleanParaformerText(result && result.text);
  if (!rawText) return '';

  if (withPunctuation && punctuation) {
    try {
      const punctuated = punctuation.addPunct(rawText);
      if (punctuated && String(punctuated).trim()) {
        return cleanParaformerText(punctuated);
      }
    } catch {
      // Fallback to rawText
    }
  }
  return rawText;
}

function mergeFloat32Chunks(chunks, totalLen, capMax) {
  const effectiveLen = capMax && totalLen > capMax ? capMax : totalLen;
  const out = new Float32Array(effectiveLen);
  let skip = totalLen - effectiveLen;
  let pos = 0;
  for (const c of chunks) {
    if (skip >= c.length) {
      skip -= c.length;
      continue;
    }
    const slice = skip > 0 ? c.subarray(skip) : c;
    skip = 0;
    const take = Math.min(slice.length, effectiveLen - pos);
    if (take > 0) {
      out.set(slice.subarray(0, take), pos);
      pos += take;
    }
    if (pos >= effectiveLen) break;
  }
  return out;
}

function resetStreamBuffers() {
  vadRemainder = new Float32Array(0);
  preRollChunks = [];
  preRollSamples = 0;
  activeChunks = [];
  activeSamples = 0;
  speechActive = false;
  lastHypSamples = 0;
  lastHypAt = 0;
  lastHypText = '';
}

function pushPreRoll(chunk) {
  preRollChunks.push(chunk);
  preRollSamples += chunk.length;
  while (preRollSamples > PRE_ROLL_MAX && preRollChunks.length > 1) {
    const first = preRollChunks.shift();
    preRollSamples -= first.length;
  }
}

function drainVadFinalSegments() {
  if (!vad) return false;
  let emittedAny = false;
  while (!vad.isEmpty()) {
    const seg = vad.front(false);
    vad.pop();
    const samples = seg && seg.samples;
    if (samples && samples.length > 0) {
      const text = decodeSamples(samples, SAMPLE_RATE, true);
      if (text) {
        send({ event: 'final', text });
        emittedAny = true;
      } else if (lastHypText) {
        send({ event: 'hypothesis', text: '' });
      }
    }
    activeChunks = [];
    activeSamples = 0;
    speechActive = false;
    lastHypSamples = 0;
    lastHypAt = 0;
    lastHypText = '';
  }
  return emittedAny;
}

function handleStreamStart(id) {
  const loadMs = ensureModelsLoaded();
  resetStreamBuffers();
  if (vad) {
    try {
      vad.reset();
      vad.clear();
    } catch {
      // ignore
    }
  }
  streamActive = true;
  send({ id, ok: true, loadMs });
  send({ event: 'ready', loadMs });
}

function handleStreamPcm(pcmBase64) {
  if (!streamActive || !pcmBase64) return;
  const buf = Buffer.from(pcmBase64, 'base64');
  const count = Math.floor(buf.length / 2);
  if (count <= 0) return;

  const incoming = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    incoming[i] = buf.readInt16LE(i * 2) / 32768;
  }

  if (vad) {
    // Combine remainder + incoming so we feed exact 512-sample frames into Silero VAD
    let combined;
    if (vadRemainder.length > 0) {
      combined = new Float32Array(vadRemainder.length + incoming.length);
      combined.set(vadRemainder, 0);
      combined.set(incoming, vadRemainder.length);
    } else {
      combined = incoming;
    }

    let offset = 0;
    while (offset + VAD_WINDOW <= combined.length) {
      const frame = combined.subarray(offset, offset + VAD_WINDOW);
      vad.acceptWaveform(frame);
      const detected = vad.isDetected();

      if (detected) {
        if (!speechActive) {
          speechActive = true;
          if (preRollSamples > 0) {
            for (const pr of preRollChunks) activeChunks.push(pr);
            activeSamples += preRollSamples;
            preRollChunks = [];
            preRollSamples = 0;
          }
        }
        activeChunks.push(frame);
        activeSamples += frame.length;
      } else if (speechActive) {
        activeChunks.push(frame);
        activeSamples += frame.length;
      } else {
        pushPreRoll(frame);
      }

      if (!vad.isEmpty()) {
        drainVadFinalSegments();
      }
      offset += VAD_WINDOW;
    }
    vadRemainder = offset < combined.length ? combined.slice(offset) : new Float32Array(0);
  } else {
    // Fallback if silero_vad.onnx missing: treat non-silent audio as active speech
    if (peakAmplitude(incoming) >= 0.008) {
      speechActive = true;
    }
    if (speechActive) {
      activeChunks.push(incoming);
      activeSamples += incoming.length;
    }
  }

  // Real-time live hypothesis while user is still speaking
  const now = Date.now();
  if (
    speechActive &&
    activeSamples >= HYP_MIN_SAMPLES &&
    (activeSamples - lastHypSamples >= HYP_STEP_SAMPLES || now - lastHypAt >= HYP_MIN_INTERVAL_MS)
  ) {
    const merged = mergeFloat32Chunks(activeChunks, activeSamples, MAX_ACTIVE_SAMPLES);
    const hyp = decodeSamples(merged, SAMPLE_RATE, false);
    lastHypSamples = activeSamples;
    lastHypAt = Date.now();
    if (hyp && hyp !== lastHypText) {
      lastHypText = hyp;
      send({ event: 'hypothesis', text: hyp });
    }
  }
}

function handleStreamStop(id) {
  if (!streamActive) {
    send({ id, ok: true });
    send({ event: 'ended' });
    return;
  }
  streamActive = false;

  try {
    let emittedFinal = false;
    if (vad) {
      if (vadRemainder.length > 0) {
        const padded = new Float32Array(VAD_WINDOW);
        padded.set(vadRemainder);
        vad.acceptWaveform(padded);
        vadRemainder = new Float32Array(0);
      }
      vad.flush();
      emittedFinal = drainVadFinalSegments();
    }

    if (!emittedFinal && speechActive && activeSamples >= 2400) {
      const merged = mergeFloat32Chunks(activeChunks, activeSamples, MAX_ACTIVE_SAMPLES);
      const text = decodeSamples(merged, SAMPLE_RATE, true);
      if (text) {
        send({ event: 'final', text });
      }
    }

    if (vad) {
      try {
        vad.reset();
        vad.clear();
      } catch {
        // ignore
      }
    }
  } finally {
    resetStreamBuffers();
    send({ event: 'ended' });
    send({ id, ok: true });
  }
}

/**
 * Fast in-memory RIFF PCM WAV parser (16-bit PCM mono/stereo -> Float32Array).
 */
function parsePcmWavBuffer(buf) {
  if (!buf || buf.length < 44) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }
  let offset = 12;
  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (chunkId === 'fmt ' && bodyStart + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(bodyStart);
      numChannels = buf.readUInt16LE(bodyStart + 2);
      sampleRate = buf.readUInt32LE(bodyStart + 4);
      bitsPerSample = buf.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, buf.length - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || numChannels < 1 || sampleRate < 8000 || dataOffset < 0 || dataSize < 2) {
    return null;
  }

  const bytesPerFrame = numChannels * 2;
  const frameCount = Math.floor(dataSize / bytesPerFrame);
  const samples = new Float32Array(frameCount);
  if (numChannels === 1) {
    for (let i = 0; i < frameCount; i++) {
      samples[i] = buf.readInt16LE(dataOffset + i * 2) / 32768;
    }
  } else {
    for (let i = 0; i < frameCount; i++) {
      let sum = 0;
      const base = dataOffset + i * bytesPerFrame;
      for (let ch = 0; ch < numChannels; ch++) {
        sum += buf.readInt16LE(base + ch * 2) / 32768;
      }
      samples[i] = sum / numChannels;
    }
  }
  return { samples, sampleRate };
}

function transcribeBase64Wav(audioBase64) {
  const loadMs = ensureModelsLoaded();
  const buf = Buffer.from(audioBase64, 'base64');
  if (buf.length < 400) {
    return { text: '', loadMs, decodeMs: 0 };
  }

  let parsed = parsePcmWavBuffer(buf);
  if (!parsed) {
    const tmpWav = path.join(os.tmpdir(), `pi-asr-${process.pid}-${Date.now()}.wav`);
    try {
      fs.writeFileSync(tmpWav, buf);
      parsed = sherpa.readWave(tmpWav);
    } finally {
      try {
        if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
      } catch {
        // ignore
      }
    }
  }

  const samples = parsed && parsed.samples;
  const sampleRate = (parsed && parsed.sampleRate) || SAMPLE_RATE;
  const tDecode = Date.now();
  const text = decodeSamples(samples, sampleRate, true);
  return {
    text,
    loadMs,
    decodeMs: Date.now() - tDecode,
  };
}

resetIdleTimer();

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  resetIdleTimer();

  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const id = req.id;
  try {
    if (req.type === 'shutdown') {
      if (id !== undefined) send({ id, ok: true });
      process.exit(0);
      return;
    }
    if (req.type === 'warmup') {
      const loadMs = ensureModelsLoaded();
      send({ id, ok: true, loadMs });
      return;
    }
    if (req.type === 'stream_start') {
      handleStreamStart(id);
      return;
    }
    if (req.type === 'stream_pcm') {
      handleStreamPcm(req.pcmBase64);
      return;
    }
    if (req.type === 'stream_stop') {
      handleStreamStop(id);
      return;
    }
    if (req.type === 'transcribe') {
      const out = transcribeBase64Wav(String(req.audioBase64 || ''));
      send({ id, ok: true, ...out });
      return;
    }
    if (id !== undefined) send({ id, ok: false, error: `Unknown command: ${req.type}` });
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    if (req.type === 'stream_pcm' || req.type === 'stream_start' || req.type === 'stream_stop') {
      streamActive = false;
      send({ event: 'error', message: msg });
      send({ event: 'ended' });
    }
    if (id !== undefined) send({ id, ok: false, error: msg });
  }
});

rl.on('close', () => {
  process.exit(0);
});

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const runtime = path.resolve('vendor/voice-runtime');
const addon = 'node_modules/sherpa-onnx-node';
const windows = 'node_modules/sherpa-onnx-win-x64';
const files = [
  'ONNX-RUNTIME-LICENSE.txt', 'SHERPA-ONNX-LICENSE.txt', 'SILERO-VAD-LICENSE.txt',
  'models/model.int8.onnx', 'models/tokens.txt', 'models/punctuation.int8.onnx',
  'models/silero_vad.onnx', 'models/README.md',
  ...[
    'addon-static-import.js', 'addon.js', 'audio-tagg.js', 'forced-alignment.js',
    'keyword-spotter.js', 'non-streaming-asr.js', 'non-streaming-speaker-diarization.js',
    'non-streaming-speech-denoiser.js', 'non-streaming-tts.js', 'offline-source-separation.js',
    'online-speech-denoiser.js', 'package.json', 'README.md', 'punctuation.js', 'resampler.js',
    'sherpa-onnx.js', 'speaker-identification.js', 'spoken-language-identification.js',
    'streaming-asr.js', 'types.js', 'vad.js',
  ].map((name) => `${addon}/${name}`),
  ...[
    'index.js', 'onnxruntime_providers_shared.dll', 'onnxruntime.dll', 'package.json', 'README.md',
    'sherpa-onnx-c-api.dll', 'sherpa-onnx-cxx-api.dll', 'sherpa-onnx.node',
  ].map((name) => `${windows}/${name}`),
];

for (const file of files) {
  if (!lstatSync(path.join(runtime, file)).isFile()) throw new Error(`Not a regular file: ${file}`);
}

const asset = 'sigma-desk-paraformer-zh-win-x64-v1.tar.gz';
mkdirSync('release', { recursive: true });
const archive = path.resolve('release', asset);
execFileSync(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-czf', archive, '-C', runtime, ...files], { stdio: 'inherit' });
const hash = createHash('sha256');
for await (const chunk of createReadStream(archive)) hash.update(chunk);
const metadata = { asset, size: lstatSync(archive).size, sha256: hash.digest('hex') };
writeFileSync('electron/voice-runtime-release.json', `${JSON.stringify(metadata, null, 2)}\n`);
console.log(`${metadata.sha256}  ${archive}`);

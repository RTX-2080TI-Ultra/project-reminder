'use strict';

/**
 * 生成提醒提示音：node scripts/make-sound.js
 * 纯 Node 合成 16bit PCM 单声道 wav，不依赖第三方库。
 * 声音设计：两个音的「叮-咚」（880Hz → 1174.66Hz），指数衰减，带 8ms 淡入避免爆音。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'renderer', 'assets', 'notify.wav');

const SAMPLE_RATE = 44100;
const PEAK = 0.32;

/** 单个音：正弦 + 指数衰减包络，末尾 8ms 淡出 */
function tone(startSec, durationSec, freq, decay = 7) {
  const start = Math.floor(startSec * SAMPLE_RATE);
  const length = Math.floor(durationSec * SAMPLE_RATE);
  const samples = new Float64Array(length);
  const fadeIn = Math.floor(0.008 * SAMPLE_RATE);
  for (let i = 0; i < length; i += 1) {
    const t = i / SAMPLE_RATE;
    const envelope = Math.exp(-decay * t);
    const attack = i < fadeIn ? i / fadeIn : 1;
    samples[i] = Math.sin(2 * Math.PI * freq * t) * envelope * attack;
  }
  return { start, samples };
}

function build() {
  const parts = [
    tone(0, 0.22, 880, 8),
    tone(0.16, 0.42, 1174.66, 6),
  ];

  const total = Math.max(...parts.map((p) => p.start + p.samples.length)) + Math.floor(0.05 * SAMPLE_RATE);
  const mixed = new Float64Array(total);
  for (const part of parts) {
    for (let i = 0; i < part.samples.length; i += 1) mixed[part.start + i] += part.samples[i];
  }

  // 归一化到目标峰值，并做尾部 8ms 淡出
  let max = 0;
  for (const v of mixed) max = Math.max(max, Math.abs(v));
  const gain = max > 0 ? PEAK / max : 1;
  const fadeOut = Math.floor(0.008 * SAMPLE_RATE);
  const pcm = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i += 1) {
    const tail = i > total - fadeOut ? (total - i) / fadeOut : 1;
    const v = Math.max(-1, Math.min(1, mixed[i] * gain * tail));
    pcm.writeInt16LE(Math.round(v * 32767), i * 2);
  }

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // 单声道
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, Buffer.concat([header, pcm]));

  const seconds = (total / SAMPLE_RATE).toFixed(2);
  console.log(`[sound] ${path.relative(ROOT, OUT)}  ${seconds}s  ${(header.length + pcm.length) / 1024 | 0} KB`);
}

build();

import { writeFileSync } from 'node:fs';
import { buildLsbFiles } from '../../../mobile/src/core/lsb';
import type { ReadingContent } from '../../../mobile/src/core/models';
import { alignText } from '../../../mobile/src/core/wordAligner';
import { zipStore } from '../../../mobile/src/distribution/content/lsbZip';

const target = process.argv[2];
if (!target) {
  throw new Error('Indique o caminho do .lsb de teste.');
}
const text = 'Olá.';
const durationMs = 1000;
const sampleRate = 16000;
const samples = Math.floor((sampleRate * durationMs) / 1000);
const dataBytes = samples * 2;
const audio = new Uint8Array(44 + dataBytes);
const view = new DataView(audio.buffer);
const writeAscii = (offset: number, value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    audio[offset + index] = value.charCodeAt(index);
  }
};
writeAscii(0, 'RIFF');
view.setUint32(4, 36 + dataBytes, true);
writeAscii(8, 'WAVE');
writeAscii(12, 'fmt ');
view.setUint32(16, 16, true);
view.setUint16(20, 1, true);
view.setUint16(22, 1, true);
view.setUint32(24, sampleRate, true);
view.setUint32(28, sampleRate * 2, true);
view.setUint16(32, 2, true);
view.setUint16(34, 16, true);
writeAscii(36, 'data');
view.setUint32(40, dataBytes, true);
const aligned = alignText(text, [{ text: 'olá', startMs: 100, endMs: 400, probability: 0.9 }], durationMs);
const content: ReadingContent = {
  id: '33333333-3333-4333-8333-333333333333',
  title: 'História de teste',
  text,
  audioRelativePath: 'audio.wav',
  durationMs,
  words: aligned.words,
  syncStatus: 'COMPLETED',
  createdAtEpochMs: 1_700_000_000_000,
  updatedAtEpochMs: 1_700_000_000_000,
  availableToStudents: true,
};
writeFileSync(target, zipStore(buildLsbFiles(content, audio, 'windows-test')));
console.log(target);

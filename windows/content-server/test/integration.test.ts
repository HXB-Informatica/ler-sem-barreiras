import { createHash } from 'node:crypto';
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type TLSSocket } from 'node:tls';
import { after, before, test } from 'node:test';
import { buildLsbFiles } from '../../../mobile/src/core/lsb';
import { AUDIO_PATH, MANIFEST_PATH, METADATA_PATH, TEXT_PATH, WORDS_PATH } from '../../../mobile/src/core/lsb';
import type { ReadingContent } from '../../../mobile/src/core/models';
import { sha256Bytes } from '../../../mobile/src/core/sha256';
import { alignText } from '../../../mobile/src/core/wordAligner';
import { unzipStore } from '../../../mobile/src/distribution/content/lsbZip';
import { parseLsbFiles } from '../../../mobile/src/core/lsb';
import { zipStore } from '../../../mobile/src/distribution/content/lsbZip';
import { ClientPeer } from '../../../mobile/src/distribution/protocol/peer';
import { parseQrPayload } from '../../../mobile/src/distribution/protocol/discovery';
import { ContentApp } from '../src/app';
import { loadOrCreateIdentity } from '../src/identity';

const dir = mkdtempSync(join(tmpdir(), 'lsb-win-'));
const dataDir = join(dir, 'data');
let app: ContentApp;

before(async () => {
  process.env.LSB_NO_BROWSER = '1';
  app = new ContentApp({ dataDir, openBrowser: false, uiPort: 0, distributionPort: 0 });
  await app.start();
});

after(async () => {
  await app.stop();
  rmSync(dir, { recursive: true, force: true });
});

test('a persistent identity is reused and pinned by the client', async () => {
  const first = loadOrCreateIdentity(dataDir);
  const second = loadOrCreateIdentity(dataDir);
  if (first.fingerprint !== second.fingerprint || first.deviceId !== second.deviceId) {
    throw new Error('A identidade do servidor mudou entre arranques.');
  }
  if (first.fingerprint !== app.snapshot().fingerprint) {
    throw new Error('A aplicação não está a usar a identidade gravada.');
  }
});

test('rejects a damaged package, a duplicate, and shares one valid story', async () => {
  const storyPath = join(dir, 'ola.lsb');
  writeFileSync(storyPath, zipStore(buildLsbFiles(sample().content, sample().audio, 'windows-test')));
  const damaged = join(dir, 'damaged.lsb');
  const bytes = Buffer.from(zipStore(buildLsbFiles(sample('outro-id').content, sample().audio, 'windows-test')));
  bytes[bytes.length - 20] ^= 0xff;
  writeFileSync(damaged, bytes);
  await app.library.addPaths([storyPath, damaged, storyPath]);
  const copy = join(dir, 'ola-copia.lsb');
  writeFileSync(copy, zipStore(buildLsbFiles(sample().content, sample().audio, 'windows-test')));
  await app.library.addPaths([copy]);
  const stories = app.library.list();
  const ready = stories.filter(item => item.status === 'pronta');
  const invalid = stories.filter(item => item.status === 'inválida');
  const duplicate = stories.filter(item => item.status === 'duplicada');
  if (ready.length !== 1 || invalid.length !== 1 || duplicate.length !== 1) {
    throw new Error(`Estados inesperados: ${stories.map(item => item.status).join(', ')}`);
  }
  if (ready[0].packageSha256.length !== 64) {
    throw new Error('A história pronta não tem SHA-256.');
  }
});

test('transfers a story over TLS only after the teacher authorizes it', async () => {
  await app.distribution.start(0);
  const snapshot = app.snapshot();
  const qr = parseQrPayload(app.distribution.qrText());
  if (!qr || qr.port !== snapshot.port || qr.fingerprint !== snapshot.fingerprint) {
    throw new Error('O QR não corresponde ao servidor que está à escuta.');
  }
  const wrong = await openClient(snapshot.port, 'ab'.repeat(32)).catch(error => error as Error);
  if (!(wrong instanceof Error)) {
    throw new Error('Um certificado diferente foi aceite.');
  }
  const socket = await openClient(snapshot.port, snapshot.fingerprint);
  const client = clientFor(socket, snapshot.fingerprint);
  await client.hello();
  const rejected = await client.pair('AAAAAAAA');
  if (!('status' in rejected) || rejected.status !== 'rejected') {
    throw new Error('Um código errado não foi recusado.');
  }
  client.close();

  const pendingSocket = await openClient(snapshot.port, snapshot.fingerprint);
  const pendingClient = clientFor(pendingSocket, snapshot.fingerprint);
  await pendingClient.hello();
  const first = await pendingClient.pair(snapshot.pairingCode);
  if ('status' in first) {
    throw new Error('O pedido ficou autorizado sem o professor.');
  }
  const refused = await pendingClient.catalog().then(
    () => false,
    () => true,
  );
  if (!refused) {
    throw new Error('O catálogo foi entregue sem autorização.');
  }
  pendingClient.close();

  const readySocket = await openClient(snapshot.port, snapshot.fingerprint);
  const readyClient = clientFor(readySocket, snapshot.fingerprint);
  await readyClient.hello();
  const waiting = readyClient.pair(snapshot.pairingCode);
  const result = readyClient.waitDecision();
  await waiting;
  const deviceId = app.distribution.pending[0]?.deviceId;
  if (!deviceId) {
    throw new Error('O pedido de autorização não apareceu.');
  }
  app.distribution.approve(deviceId);
  const authorized = await result;
  if (authorized.status !== 'authorized' || !authorized.sessionToken) {
    throw new Error('A autorização não devolveu um token.');
  }
  const resources = await readyClient.catalog();
  if (resources.length !== 1 || resources[0].sha256.length !== 64) {
    throw new Error('O catálogo não tem a história pronta.');
  }
  await readyClient.requestAppUpdate().then(
    () => {
      throw new Error('O servidor aceitou enviar uma aplicação.');
    },
    () => undefined,
  );
  const sink = new HashSink();
  const started = performance.now();
  const before = process.memoryUsage().heapUsed;
  const downloaded = await readyClient.download(resources[0].id, sink);
  const elapsed = performance.now() - started;
  if (downloaded.sha256 !== resources[0].sha256 || sink.digest() !== downloaded.sha256) {
    throw new Error('O SHA-256 recebido não coincide com o ficheiro.');
  }
  const bundle = parseLsbFiles(unzipStore(sink.bytes()));
  if (bundle.metadata.title !== 'História de teste') {
    throw new Error('O pacote recebido não é a história partilhada.');
  }
  if (process.memoryUsage().heapUsed - before > 32 * 1024 * 1024) {
    throw new Error('A transferência pequena reteve demasiada memória.');
  }
  if (elapsed < 0) {
    throw new Error('O tempo de transferência não foi medido.');
  }
  readyClient.close();
});

test('a large package streams without holding the file in memory', async () => {
  const largePath = join(dir, 'grande.lsb');
  const audioBytes = 90 * 1024 * 1024;
  await writeLargeStory(largePath, audioBytes);
  await app.library.addPaths([largePath]);
  const story = app.library.list().find(item => item.path === largePath && item.included);
  if (!story) {
    throw new Error('A história grande não ficou pronta para partilhar.');
  }
  const socket = await openClient(app.distribution.port, app.snapshot().fingerprint);
  const client = clientFor(socket, app.snapshot().fingerprint);
  await client.hello();
  const token = await resumeOrPair(client);
  if (!token) {
    throw new Error('Não foi possível retomar a ligação já autorizada.');
  }
  const sink = new DiscardSink();
  let peak = process.memoryUsage().heapUsed;
  const started = performance.now();
  const downloaded = await client.download(story.contentId, {
    write(_offset, data) {
      sink.write(data);
      const used = process.memoryUsage().heapUsed;
      if (used > peak) {
        peak = used;
      }
    },
    size: () => sink.size,
  });
  const seconds = (performance.now() - started) / 1000;
  if (downloaded.sha256 !== story.packageSha256 || sink.digest() !== story.packageSha256) {
    throw new Error('A história grande chegou com SHA-256 diferente.');
  }
  if (peak > 80 * 1024 * 1024) {
    throw new Error(`A transferência de 90 MiB subiu a memória para ${Math.round(peak / (1024 * 1024))} MB.`);
  }
  if (seconds <= 0) {
    throw new Error('A velocidade não foi medida.');
  }
  client.close();
});

test('stopping the server closes an active transfer', async () => {
  const socket = await openClient(app.distribution.port, app.snapshot().fingerprint);
  const client = clientFor(socket, app.snapshot().fingerprint);
  await client.hello();
  await resumeOrPair(client);
  const story = app.library.shared().find(item => item.sizeBytes > 1024 * 1024);
  if (!story) {
    throw new Error('Não há uma história grande para interromper.');
  }
  const download = client.download(story.contentId, new DiscardSink());
  await app.distribution.stop();
  const failed = await download.then(
    () => false,
    () => true,
  );
  if (!failed) {
    throw new Error('A transferência terminou como válida depois de o servidor fechar.');
  }
  if (app.distribution.running) {
    throw new Error('O servidor continuou activo.');
  }
});

function sample(id = '11111111-1111-4111-8111-111111111111') {
  const audio = pcmWav(1000);
  const text = 'Olá.';
  const aligned = alignText(text, [{ text: 'olá', startMs: 100, endMs: 400, probability: 0.9 }], 1000);
  const content: ReadingContent = {
    id,
    title: 'História de teste',
    text,
    audioRelativePath: 'audio.wav',
    durationMs: 1000,
    words: aligned.words,
    syncStatus: 'COMPLETED',
    createdAtEpochMs: 1_700_000_000_000,
    updatedAtEpochMs: 1_700_000_000_000,
    availableToStudents: true,
  };
  return { content, audio };
}

function pcmWav(durationMs: number): Uint8Array {
  const sampleRate = 16000;
  const samples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const dataBytes = samples * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  writeAscii(bytes, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(bytes, 8, 'WAVE');
  writeAscii(bytes, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(bytes, 36, 'data');
  view.setUint32(40, dataBytes, true);
  return bytes;
}

async function writeLargeStory(filePath: string, audioBytes: number): Promise<void> {
  const dataBytes = audioBytes - 44;
  const durationMs = Math.floor((dataBytes * 1000) / 32000);
  const text = 'Olá.';
  const aligned = alignText(text, [{ text: 'olá', startMs: 100, endMs: 400, probability: 0.9 }], durationMs);
  const textBytes = Buffer.from(text, 'utf8');
  const wordsBytes = Buffer.from(`${JSON.stringify(aligned.words, null, 2)}\n`, 'utf8');
  const metadata = {
    title: 'História grande de teste',
    durationMs,
    syncStatus: 'COMPLETED',
    createdAtEpochMs: 1_700_000_000_000,
    updatedAtEpochMs: 1_700_000_000_000,
    originalContentId: '22222222-2222-4222-8222-222222222222',
    source: 'windows-test',
    audioFile: AUDIO_PATH,
    textFile: TEXT_PATH,
    wordsFile: WORDS_PATH,
  };
  const metadataBytes = Buffer.from(`${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  const fd = openSync(filePath, 'w');
  let cursor = 0;
  const write = (bytes: Uint8Array) => {
    cursor += writeSync(fd, bytes);
  };
  const entries: { name: string; size: number; offset: number }[] = [];
  const writeEntry = (name: string, bytes: Uint8Array) => {
    const offset = cursor;
    write(localHeader(name, bytes.length));
    write(bytes);
    entries.push({ name, size: bytes.length, offset });
  };
  writeEntry(TEXT_PATH, textBytes);
  writeEntry(WORDS_PATH, wordsBytes);
  writeEntry(METADATA_PATH, metadataBytes);
  const audioOffset = cursor;
  write(localHeader(AUDIO_PATH, audioBytes));
  const audioHash = createHash('sha256');
  const header = wavHeader(dataBytes);
  audioHash.update(header);
  write(header);
  const block = Buffer.alloc(1024 * 1024);
  let remaining = dataBytes;
  while (remaining > 0) {
    const slice = Math.min(block.length, remaining);
    audioHash.update(block.subarray(0, slice));
    write(block.subarray(0, slice));
    remaining -= slice;
  }
  const audioSha = audioHash.digest('hex');
  const manifest = {
    format: 'lersembarreiras-lsb',
    schemaVersion: 1,
    contentId: '22222222-2222-4222-8222-222222222222',
    files: {
      [METADATA_PATH]: sha256Bytes(metadataBytes),
      [TEXT_PATH]: sha256Bytes(textBytes),
      [WORDS_PATH]: sha256Bytes(wordsBytes),
      [AUDIO_PATH]: audioSha,
    },
    createdAtEpochMs: metadata.createdAtEpochMs,
  };
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  writeEntry(MANIFEST_PATH, manifestBytes);
  entries.push({ name: AUDIO_PATH, size: audioBytes, offset: audioOffset });
  const directoryStart = cursor;
  let directory = 0;
  entries.forEach(entry => {
    const header = centralHeader(entry.name, entry.size, entry.offset);
    directory += header.length;
    write(header);
  });
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory, 12);
  end.writeUInt32LE(directoryStart, 16);
  write(end);
  closeSync(fd);
}

function localHeader(name: string, size: number): Buffer {
  const nameBytes = Buffer.from(name, 'utf8');
  const header = Buffer.alloc(30 + nameBytes.length);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6);
  header.writeUInt32LE(size, 18);
  header.writeUInt32LE(size, 22);
  header.writeUInt16LE(nameBytes.length, 26);
  nameBytes.copy(header, 30);
  return header;
}

function centralHeader(name: string, size: number, offset: number): Buffer {
  const nameBytes = Buffer.from(name, 'utf8');
  const header = Buffer.alloc(46 + nameBytes.length);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt32LE(size, 20);
  header.writeUInt32LE(size, 24);
  header.writeUInt16LE(nameBytes.length, 28);
  header.writeUInt32LE(offset, 42);
  nameBytes.copy(header, 46);
  return header;
}

function wavHeader(dataBytes: number): Buffer {
  const bytes = Buffer.alloc(44);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36 + dataBytes, 4);
  bytes.write('WAVE', 8, 'ascii');
  bytes.write('fmt ', 12, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24);
  bytes.writeUInt32LE(32000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(dataBytes, 40);
  return bytes;
}

function writeAscii(bytes: Uint8Array, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    bytes[offset + index] = text.charCodeAt(index);
  }
}

function openClient(port: number, fingerprint: string): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
      const raw = socket.getPeerCertificate().raw;
      const actual = createHash('sha256').update(raw).digest('hex');
      if (actual !== fingerprint) {
        socket.destroy();
        reject(new Error('A identidade TLS não coincide com a identidade anunciada.'));
        return;
      }
      socket.off('error', onError);
      resolve(socket);
    });
    socket.setTimeout(20_000, () => {
      socket.destroy(new Error('A ligação TLS expirou.'));
    });
    const onError = (error: Error) => reject(error);
    socket.once('error', onError);
  });
}

function clientFor(socket: TLSSocket, fingerprint: string): ClientPeer {
  const client = new ClientPeer(
    { deviceId: 'tablet-teste', deviceName: 'Tablet de teste', expectedFingerprint: fingerprint },
    {
      write(bytes) {
        if (!socket.destroyed) {
          socket.write(Buffer.from(bytes));
        }
      },
      close() {
        socket.destroy();
      },
    },
  );
  socket.on('data', data => {
    void client.pushBytes(data);
  });
  socket.on('error', () => client.close());
  socket.on('close', () => client.close());
  return client;
}

async function resumeOrPair(client: ClientPeer): Promise<string> {
  const waiting = client.pair(app.snapshot().pairingCode);
  const decision = client.waitDecision();
  const first = await waiting;
  if ('status' in first && first.status === 'authorized' && first.sessionToken) {
    return first.sessionToken;
  }
  const deviceId = app.distribution.pending[0]?.deviceId;
  if (deviceId) {
    app.distribution.approve(deviceId);
  }
  const result = await decision;
  return result.sessionToken ?? '';
}

class HashSink {
  private readonly parts: Buffer[] = [];
  private received = 0;
  write(_offset: number, data: Uint8Array): void {
    this.parts.push(Buffer.from(data));
    this.received += data.length;
  }
  size(): number {
    return this.received;
  }
  bytes(): Uint8Array {
    return Buffer.concat(this.parts);
  }
  digest(): string {
    return createHash('sha256').update(Buffer.concat(this.parts)).digest('hex');
  }
}

class DiscardSink {
  private readonly hash = createHash('sha256');
  size = 0;
  write(data: Uint8Array): void {
    this.hash.update(data);
    this.size += data.length;
  }
  digest(): string {
    return this.hash.digest('hex');
  }
}

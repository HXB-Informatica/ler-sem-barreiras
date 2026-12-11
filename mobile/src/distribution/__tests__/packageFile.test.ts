import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import { mkdtemp, open, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { buildLsbFiles, parseLsbFiles } from '../../core/lsb';
import { alignText } from '../../core/wordAligner';
import type { ReadingContent } from '../../core/models';
import { bytesFromBase64, bytesToBase64, sha256Bytes, StreamingSha256 } from '../../core/sha256';
import { ContentRepository } from '../../storage/contentRepository';
import { createMemoryBackend } from '../../storage/fileBackend';
import { importVerifiedStory } from '../content/importReceived';
import { unzipStore, zipStore } from '../content/lsbZip';
import { firstMismatch, writeVerifiedChunk, type ChunkStore } from '../packageFile';
import { DEFAULT_CHUNK_BYTES } from '../protocol/constants';
import { ClientPeer, ServerPeer, type ByteOutput } from '../protocol/peer';
import { tokenHash } from '../protocol/pairing';

const FINGERPRINT = 'ab'.repeat(32);
const TOTAL_90_MIB = 90 * 1024 * 1024;

function patternByte(index: number): number {
  return (index * 17 + (index % 251)) & 255;
}

function pcmWav(durationMs: number): Uint8Array {
  const sampleRate = 16000;
  const samples = Math.floor((sampleRate * durationMs) / 1000);
  const dataBytes = samples * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      bytes[offset + index] = text.charCodeAt(index);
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
  return bytes;
}

function testStoryPackage(): Uint8Array {
  const text = 'Olá.';
  const durationMs = 1000;
  const content: ReadingContent = {
    id: '33333333-3333-4333-8333-333333333333',
    title: 'História de teste',
    text,
    audioRelativePath: 'audio.wav',
    durationMs,
    words: alignText(text, [{ text: 'olá', startMs: 100, endMs: 400, probability: 0.9 }], durationMs).words,
    syncStatus: 'COMPLETED',
    createdAtEpochMs: 1_700_000_000_000,
    updatedAtEpochMs: 1_700_000_000_000,
    availableToStudents: true,
  };
  return zipStore(buildLsbFiles(content, pcmWav(durationMs), 'windows-test'));
}

function hashStream(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('error', reject);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function openStore(path: string): Promise<ChunkStore & { close(): Promise<void> }> {
  const handle = await open(path, 'w+');
  return {
    async writeAt(offset, data) {
      const copy = Buffer.from(data);
      await handle.write(copy, 0, copy.length, offset);
    },
    async readAt(offset, length) {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead);
    },
    async size() {
      return (await handle.stat()).size;
    },
    truncate: length => handle.truncate(length),
    async sync() {
      return undefined;
    },
    close: () => handle.close(),
  };
}

function sliceOf(bytes: Uint8Array, offset: number, length: number): Uint8Array {
  const out = new Uint8Array(length);
  out.set(bytes.subarray(offset, offset + length));
  return out;
}

function couple(bytes: Uint8Array, digest: string): { server: ServerPeer; client: ClientPeer } {
  let server!: ServerPeer;
  let client!: ClientPeer;
  const trusted = new Map<string, string>();
  const hooks = {
    deviceId: 'server-1',
    deviceName: 'Professor',
    fingerprint: FINGERPRINT,
    now: () => 5_000,
    pairingCode: () => 'AB23K7PQ',
    pairingExpiresAt: () => 5_000 + 10 * 60 * 1000,
    trustedTokenHash: (device: string) => trusted.get(device) ?? null,
    rememberTrusted: (id: string, _name: string, token: string) => {
      trusted.set(id, tokenHash(token));
    },
    catalog: () => [
      {
        type: 'story' as const,
        id: 'story-1',
        title: 'História de teste',
        version: 1,
        createdAtEpochMs: 40,
        updatedAtEpochMs: 40,
        sizeBytes: bytes.length,
        sha256: digest,
        syncStatus: 'COMPLETED',
        published: true,
        durationMs: 1000,
      },
    ],
    openResource: (_type: string, id: string) =>
      id === 'story-1'
        ? {
            sizeBytes: bytes.length,
            sha256: digest,
            read: (offset: number, length: number) => sliceOf(bytes, offset, length),
          }
        : null,
  };
  let toClient = Promise.resolve();
  let toServer = Promise.resolve();
  const serverOut: ByteOutput = {
    write(frame) {
      const bytes = frame.slice();
      toClient = toClient.then(() => client.pushBytes(bytes)).then(
        () => undefined,
        () => undefined,
      );
    },
    close() {
      client.close();
    },
  };
  const clientOut: ByteOutput = {
    write(frame) {
      const bytes = frame.slice();
      toServer = toServer.then(() => server.pushBytes(bytes)).then(
        () => undefined,
        () => undefined,
      );
    },
    close() {
      server.close();
    },
  };
  server = new ServerPeer(hooks, serverOut);
  client = new ClientPeer(
    { deviceId: 'tablet-aluno', deviceName: 'Aluno', expectedFingerprint: FINGERPRINT },
    clientOut,
  );
  return { server, client };
}

async function authorize(server: ServerPeer, client: ClientPeer): Promise<void> {
  await client.hello();
  const pending = client.pair('AB23K7PQ');
  const decision = client.waitDecision();
  await pending;
  await server.approve('tablet-aluno');
  await decision;
}

async function receiveToFile(
  bytes: Uint8Array,
  digest: string,
  store: ChunkStore,
  options: { cancelAfterChunk?: number; offset?: number } = {},
): Promise<{ sha256: string; sizeBytes: number }> {
  const { server, client } = couple(bytes, digest);
  await authorize(server, client);
  let seen = 0;
  const sink = {
    size: () => options.offset ?? 0,
    write: async (at: number, data: Uint8Array) => {
      await writeVerifiedChunk(store, at, data);
      seen += 1;
      if (options.cancelAfterChunk && seen === options.cancelAfterChunk) {
        client.cancel('Ligação interrompida.');
      }
    },
  };
  const prefix = options.offset ? sliceOf(bytes, 0, options.offset) : undefined;
  return client.download('story-1', sink, options.offset ?? 0, prefix);
}

describe('package file persistence', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'lsb-package-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('round-trips the sizes used by a real transfer, including a zero block past 32 KiB', () => {
    const story = testStoryPackage();
    expect(story.length).toBe(33749);
    expect(story[32768]).toBe(0);
    const samples = [
      new Uint8Array(),
      Uint8Array.of(0),
      Uint8Array.of(0, 255),
      Uint8Array.of(1, 2, 3),
      story,
      new Uint8Array(DEFAULT_CHUNK_BYTES),
      new Uint8Array(DEFAULT_CHUNK_BYTES + 1),
    ];
    const boundary = new Uint8Array(DEFAULT_CHUNK_BYTES + 16);
    boundary.fill(0, 32768, 32768 + 16);
    boundary[0] = 9;
    samples.push(boundary);
    for (const sample of samples) {
      const encoded = bytesToBase64(sample);
      expect(encoded).toBe(Buffer.from(sample).toString('base64'));
      expect(firstMismatch(sample, bytesFromBase64(encoded))).toBe(-1);
      expect(sha256Bytes(bytesFromBase64(encoded))).toBe(sha256Bytes(sample));
    }
  });

  it('seals a longer temporary file down to the story that was actually received', async () => {
    const story = testStoryPackage();
    const digest = sha256Bytes(story);
    const store = await openStore(join(directory, 'story.lsb.part'));
    await store.writeAt(0, new Uint8Array(80_000).fill(0xff));
    expect(await store.size()).toBe(80_000);
    await writeVerifiedChunk(store, 0, story);
    expect(await store.size()).toBe(story.length);
    expect(await hashStream(join(directory, 'story.lsb.part'))).toBe(digest);
    await store.close();
  });

  it('writes the 33749-byte story, exact blocks and several blocks through the real chunk size', async () => {
    const story = testStoryPackage();
    const files = [
      story,
      new Uint8Array(DEFAULT_CHUNK_BYTES).map((_, index) => index & 255),
      new Uint8Array(DEFAULT_CHUNK_BYTES + 1).map((_, index) => (index + 7) & 255),
      new Uint8Array(DEFAULT_CHUNK_BYTES * 3 + 20).map((_, index) => patternByte(index)),
    ];
    for (const [index, bytes] of files.entries()) {
      const digest = sha256Bytes(bytes);
      const path = join(directory, `transfer-${index}.bin`);
      const store = await openStore(path);
      const received = await receiveToFile(bytes, digest, store);
      expect(received.sha256).toBe(digest);
      expect(await store.size()).toBe(bytes.length);
      expect(await hashStream(path)).toBe(digest);
      await store.close();
    }
    const saved = new Uint8Array(await readFile(join(directory, 'transfer-0.bin')));
    const bundle = parseLsbFiles(unzipStore(saved));
    expect(bundle.text).toBe('Olá.');
    expect(bundle.metadata.title).toBe('História de teste');
    expect(sha256Bytes(saved)).toBe(sha256Bytes(story));
  });

  it('keeps an existing story when the saved file is corrupt or duplicated', async () => {
    const story = testStoryPackage();
    const digest = sha256Bytes(story);
    const path = join(directory, 'library.lsb.part');
    const store = await openStore(path);
    await receiveToFile(story, digest, store);
    await store.close();
    const repository = new ContentRepository(createMemoryBackend());
    const keeper: ReadingContent = {
      id: 'keeper',
      title: 'Já estava no tablet',
      text: 'Uma história antiga.',
      audioRelativePath: null,
      durationMs: 0,
      words: [],
      syncStatus: 'NONE',
      createdAtEpochMs: 1,
      updatedAtEpochMs: 1,
    };
    await repository.save(keeper, null);
    const saved = new Uint8Array(await readFile(path));
    expect(await hashStream(path)).toBe(digest);
    const first = await importVerifiedStory({
      bytes: saved,
      expectedSha256: digest,
      published: true,
      repository,
    });
    expect(first.duplicate).toBe(false);
    const second = await importVerifiedStory({
      bytes: saved,
      expectedSha256: digest,
      published: true,
      repository,
    });
    expect(second.duplicate).toBe(true);
    saved[saved.length - 1] ^= 0xff;
    const handle = await open(path, 'r+');
    await handle.write(Buffer.from([saved[saved.length - 1]]), 0, 1, saved.length - 1);
    await handle.close();
    expect(await hashStream(path)).not.toBe(digest);
    const damaged = new Uint8Array(await readFile(path));
    await expect(
      importVerifiedStory({
        bytes: damaged,
        expectedSha256: digest,
        published: true,
        repository,
      }),
    ).rejects.toThrow(/não coincide/);
    expect((await repository.list()).map(item => item.id).sort()).toEqual(['33333333-3333-4333-8333-333333333333', 'keeper']);
  });

  it('resumes a file after the first block and rejects the partial hash', async () => {
    const bytes = new Uint8Array(DEFAULT_CHUNK_BYTES * 2 + 5).map((_, index) => patternByte(index));
    const digest = sha256Bytes(bytes);
    const path = join(directory, 'resume.bin');
    const store = await openStore(path);
    await expect(receiveToFile(bytes, digest, store, { cancelAfterChunk: 1 })).rejects.toThrow(/interrompid/i);
    expect(await store.size()).toBe(DEFAULT_CHUNK_BYTES);
    expect(await hashStream(path)).not.toBe(digest);
    const done = await receiveToFile(bytes, digest, store, { offset: DEFAULT_CHUNK_BYTES });
    expect(done.sha256).toBe(digest);
    expect(await store.size()).toBe(bytes.length);
    expect(await hashStream(path)).toBe(digest);
    await store.close();
  });

  it('streams 90 MiB to disk, resumes after an interruption, and hashes the file', async () => {
    const digest = hashPattern(TOTAL_90_MIB);
    const path = join(directory, 'large.bin');
    const store = await openStore(path);
    await expect(receiveGenerated(store, { cancelAfterChunk: 1 })).rejects.toThrow(/interrompid/i);
    expect(await store.size()).toBe(DEFAULT_CHUNK_BYTES);
    expect(await hashStream(path)).not.toBe(digest);
    const done = await receiveGenerated(store, { offset: DEFAULT_CHUNK_BYTES });
    expect(done.sha256).toBe(digest);
    expect(await store.size()).toBe(TOTAL_90_MIB);
    expect(await hashStream(path)).toBe(digest);
    await store.close();
  }, 180_000);
});

function hashPattern(total: number): string {
  const hasher = new StreamingSha256();
  const chunk = new Uint8Array(DEFAULT_CHUNK_BYTES);
  for (let offset = 0; offset < total; offset += DEFAULT_CHUNK_BYTES) {
    const length = Math.min(DEFAULT_CHUNK_BYTES, total - offset);
    for (let index = 0; index < length; index += 1) {
      chunk[index] = patternByte(offset + index);
    }
    hasher.update(length === chunk.length ? chunk : chunk.subarray(0, length));
  }
  return hasher.digest();
}

async function receiveGenerated(
  store: ChunkStore,
  options: { cancelAfterChunk?: number; offset?: number } = {},
): Promise<{ sha256: string; sizeBytes: number }> {
  const digest = hashPattern(TOTAL_90_MIB);
  let server!: ServerPeer;
  let client!: ClientPeer;
  const trusted = new Map<string, string>();
  const hooks = {
    deviceId: 'server-1',
    deviceName: 'Professor',
    fingerprint: FINGERPRINT,
    now: () => 5_000,
    pairingCode: () => 'AB23K7PQ',
    pairingExpiresAt: () => 5_000 + 10 * 60 * 1000,
    trustedTokenHash: (device: string) => trusted.get(device) ?? null,
    rememberTrusted: (id: string, _name: string, token: string) => {
      trusted.set(id, tokenHash(token));
    },
    catalog: () => [
      {
        type: 'story' as const,
        id: 'story-1',
        title: 'Pacote grande',
        version: 1,
        createdAtEpochMs: 40,
        updatedAtEpochMs: 40,
        sizeBytes: TOTAL_90_MIB,
        sha256: digest,
        syncStatus: 'COMPLETED',
        published: true,
        durationMs: 1000,
      },
    ],
    openResource: (_type: string, id: string) =>
      id === 'story-1'
        ? {
            sizeBytes: TOTAL_90_MIB,
            sha256: digest,
            read: (offset: number, length: number) => {
              const out = new Uint8Array(length);
              for (let index = 0; index < length; index += 1) {
                out[index] = patternByte(offset + index);
              }
              return out;
            },
          }
        : null,
  };
  let toClient = Promise.resolve();
  let toServer = Promise.resolve();
  const serverOut: ByteOutput = {
    write(frame) {
      const bytes = frame.slice();
      toClient = toClient.then(() => client.pushBytes(bytes)).then(
        () => undefined,
        () => undefined,
      );
    },
    close() {
      client.close();
    },
  };
  const clientOut: ByteOutput = {
    write(frame) {
      const bytes = frame.slice();
      toServer = toServer.then(() => server.pushBytes(bytes)).then(
        () => undefined,
        () => undefined,
      );
    },
    close() {
      server.close();
    },
  };
  server = new ServerPeer(hooks, serverOut);
  client = new ClientPeer(
    { deviceId: 'tablet-aluno', deviceName: 'Aluno', expectedFingerprint: FINGERPRINT },
    clientOut,
  );
  await authorize(server, client);
  let seen = 0;
  const offset = options.offset ?? 0;
  const sink = {
    size: () => offset,
    write: async (at: number, data: Uint8Array) => {
      await writeVerifiedChunk(store, at, data);
      seen += 1;
      if (options.cancelAfterChunk && seen === options.cancelAfterChunk) {
        client.cancel('Ligação interrompida.');
      }
    },
  };
  const prefix = offset > 0 ? generatedPrefix(offset) : undefined;
  return client.download('story-1', sink, offset, prefix);
}

function generatedPrefix(length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    out[index] = patternByte(index);
  }
  return out;
}

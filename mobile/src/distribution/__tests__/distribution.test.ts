import { createServer, connect, type Server, type Socket } from 'net';
import { buildLsbFiles, parseLsbFiles } from '../../core/lsb';
import { alignText } from '../../core/wordAligner';
import type { ReadingContent } from '../../core/models';
import { sha256Bytes, StreamingSha256 } from '../../core/sha256';
import { ContentRepository } from '../../storage/contentRepository';
import { createMemoryBackend } from '../../storage/fileBackend';
import { importVerifiedStory } from '../content/importReceived';
import { unzipStore, zipStore } from '../content/lsbZip';
import { classifyCatalog } from '../protocol/catalog';
import { ErrorCode, FrameType, MAX_RESOURCE_BYTES, MAX_UPDATE_BYTES, RESOURCE_APP_UPDATE } from '../protocol/constants';
import { advertisementTxt, encodeQrPayload, parseQrPayload, serverFromDiscovery } from '../protocol/discovery';
import { FrameParser, ProtocolError, encodeJsonFrame } from '../protocol/frame';
import { ClientPeer, ServerPeer, type ByteOutput, type ResourceBody } from '../protocol/peer';
import { createPairingChallenge, fingerprintsMatch, pairingCodeValid, tokenHash } from '../protocol/pairing';

const FINGERPRINT = 'ab'.repeat(32);

function pcmWav(durationMs: number): Uint8Array {
  const sampleRate = 16000;
  const samples = Math.floor((sampleRate * durationMs) / 1000);
  const dataBytes = samples * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      bytes[offset + i] = text.charCodeAt(i);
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

function story(id: string, text: string, title: string, createdAt: number): { content: ReadingContent; audio: Uint8Array } {
  const audio = pcmWav(1000);
  const aligned = alignText(
    text,
    text.split(/\s+/).map((word, index) => ({
      text: word.toLowerCase(),
      startMs: 100 + index * 200,
      endMs: 280 + index * 200,
      probability: 0.9,
    })),
    1000,
  );
  return {
    audio,
    content: {
      id,
      title,
      text,
      audioRelativePath: 'audio.wav',
      durationMs: 1000,
      words: aligned.words,
      syncStatus: 'COMPLETED',
      createdAtEpochMs: createdAt,
      updatedAtEpochMs: createdAt,
      availableToStudents: true,
    },
  };
}

class MemorySink {
  private readonly parts: { offset: number; data: Uint8Array }[] = [];
  private end = 0;
  onWrite: ((offset: number, data: Uint8Array) => void) | null = null;

  write(offset: number, data: Uint8Array): void {
    this.parts.push({ offset, data: data.slice() });
    this.end = Math.max(this.end, offset + data.length);
    this.onWrite?.(offset, data);
  }

  size(): number {
    return this.end;
  }

  toUint8(): Uint8Array {
    const out = new Uint8Array(this.end);
    this.parts.forEach(part => out.set(part.data, part.offset));
    return out;
  }
}

function couple(hooks: ConstructorParameters<typeof ServerPeer>[0], clientOptions: ConstructorParameters<typeof ClientPeer>[1] extends never ? never : {
  deviceId: string;
  deviceName: string;
  expectedFingerprint: string;
}): { server: ServerPeer; client: ClientPeer } {
  let server!: ServerPeer;
  let client!: ClientPeer;
  const serverOut: ByteOutput = {
    write(bytes) {
      client.pushBytes(bytes);
    },
    close() {
      client.close();
    },
  };
  const clientOut: ByteOutput = {
    write(bytes) {
      server.pushBytes(bytes);
    },
    close() {
      server.close();
    },
  };
  server = new ServerPeer(hooks, serverOut);
  client = new ClientPeer(clientOptions, clientOut);
  return { server, client };
}

describe('offline distribution protocol', () => {
  it('hashes a stream the same way as a whole buffer', () => {
    const bytes = utf8('abc');
    const streaming = new StreamingSha256();
    streaming.update(bytes.subarray(0, 1));
    streaming.update(bytes.subarray(1));
    expect(streaming.digest()).toBe(sha256Bytes(bytes));
  });

  it('parses frames that arrive one byte at a time', () => {
    const frame = encodeJsonFrame(FrameType.PING, { ok: true });
    const parser = new FrameParser();
    const found = [];
    for (const byte of frame) {
      found.push(...parser.push(Uint8Array.of(byte)));
    }
    expect(found).toHaveLength(1);
    expect(found[0].type).toBe(FrameType.PING);
  });

  it('describes a server without putting the pairing code on the network advertisement', () => {
    const txt = advertisementTxt('device-1', FINGERPRINT);
    expect(txt).toEqual({ v: '1', id: 'device-1', fp: FINGERPRINT });
    expect(JSON.stringify(txt)).not.toContain('code');
    const found = serverFromDiscovery('Sala 2', '192.168.1.20', 43210, txt);
    expect(found?.deviceId).toBe('device-1');
    expect(serverFromDiscovery('Sala 2', '192.168.1.20', 43210, { v: '1', id: 'device-1' })).toBeNull();
  });

  it('reads a QR payload and rejects a fingerprint that does not match', () => {
    const qr = encodeQrPayload({
      v: 1,
      name: 'Professor',
      host: '192.168.49.1',
      port: 40000,
      deviceId: 'server-1',
      code: 'AB23K7PQ',
      fingerprint: FINGERPRINT,
      expiresAtEpochMs: 50,
      ssid: 'LSB-AULA',
      passphrase: 'segredo-local',
    });
    const parsed = parseQrPayload(qr);
    expect(parsed?.host).toBe('192.168.49.1');
    expect(parsed?.ssid).toBe('LSB-AULA');
    expect(parseQrPayload('nao-json')).toBeNull();
    expect(fingerprintsMatch(FINGERPRINT, FINGERPRINT.toUpperCase())).toBe(true);
    expect(fingerprintsMatch(FINGERPRINT, 'ff'.repeat(32))).toBe(false);
    const challenge = createPairingChallenge(1_000, () => 1);
    expect(pairingCodeValid(challenge.code, challenge.code, 1_000, challenge.expiresAtEpochMs)).toBe('ok');
    expect(pairingCodeValid('WRONG123', challenge.code, 1_000, challenge.expiresAtEpochMs)).toBe('rejected');
    expect(pairingCodeValid(challenge.code, challenge.code, challenge.expiresAtEpochMs + 1, challenge.expiresAtEpochMs)).toBe(
      'expired',
    );
  });

  it('authorizes, rejects, expires and blocks strangers', async () => {
    const trusted = new Map<string, string>();
    let now = 5_000;
    const pending: string[] = [];
    const { server, client } = session(trusted, () => now, pending);
    await client.hello();
    await expect(client.catalog()).rejects.toMatchObject({ code: ErrorCode.UNAUTHORIZED });

    now = 50_000_000;
    const expired = await client.pair('AB23K7PQ');
    expect('status' in expired && expired.status).toBe('expired');
    expect(pending).toHaveLength(0);

    now = 5_000;
    const wrong = await client.pair('WRONG123');
    expect('status' in wrong && wrong.status).toBe('rejected');

    const waiting = client.pair('AB23K7PQ');
    const decision = client.waitDecision();
    const pendingResult = await waiting;
    expect(pendingResult).toMatchObject({ deviceId: 'tablet-aluno' });
    expect(pending).toEqual(['tablet-aluno']);
    server.reject('tablet-aluno');
    const rejected = await decision;
    expect(rejected.status).toBe('rejected');
    await expect(client.catalog()).rejects.toMatchObject({ code: ErrorCode.UNAUTHORIZED });

    const again = client.pair('AB23K7PQ');
    const approved = client.waitDecision();
    await again;
    await server.approve('tablet-aluno');
    const result = await approved;
    expect(result.status).toBe('authorized');
    expect(result.sessionToken).toBeTruthy();
    const resources = await client.catalog();
    expect(resources.map(item => item.id)).toEqual(['story-1']);

    const stranger = session(trusted, () => now, pending, 'outro-tablet');
    await stranger.client.hello();
    const resumed = await stranger.client.resume('token-falso');
    expect(resumed.status).toBe('rejected');
    await expect(stranger.client.catalog()).rejects.toMatchObject({ code: ErrorCode.UNAUTHORIZED });

    trusted.delete('tablet-aluno');
    const revoked = session(trusted, () => now, pending);
    await revoked.client.hello();
    const afterRevoke = await revoked.client.resume(result.sessionToken ?? '');
    expect(afterRevoke.status).toBe('rejected');
  });

  it('transfers an .lsb, verifies SHA-256 and imports without running recognition again', async () => {
    const made = story('story-1', 'Olá um dois três', 'Saudação', 1_700_000_000_000);
    const packed = zipStore(buildLsbFiles(made.content, made.audio, 'android'));
    const digest = sha256Bytes(packed);
    const reads: number[] = [];
    const repository = new ContentRepository(createMemoryBackend());
    const existing = story('story-keep', 'Já estava aqui', 'Antiga', 20);
    await repository.save(existing.content, null);
    const { server, client } = couple(hooksFor(packed, digest, reads), {
      deviceId: 'tablet-aluno',
      deviceName: 'Aluno',
      expectedFingerprint: FINGERPRINT,
    });
    await client.hello();
    const pending = client.pair('AB23K7PQ');
    const decision = client.waitDecision();
    await pending;
    await server.approve('tablet-aluno');
    await decision;
    await expect(client.requestAppUpdate()).rejects.toThrow(/atualização/i);

    const sink = new MemorySink();
    const received = await client.download('story-1', sink);
    expect(received.sha256).toBe(digest);
    expect(reads.length).toBeGreaterThan(1);
    expect(Math.max(...reads)).toBeLessThanOrEqual(1024);
    expect(client.largestChunk()).toBeLessThanOrEqual(1024);
    const files = unzipStore(sink.toUint8());
    const bundle = parseLsbFiles(files);
    expect(bundle.words.map(word => word.startMs)).toEqual(made.content.words.map(word => word.startMs));

    const imported = await importVerifiedStory({
      bytes: sink.toUint8(),
      expectedSha256: digest,
      published: true,
      repository,
    });
    expect(imported.duplicate).toBe(false);
    expect(imported.content.syncStatus).toBe('COMPLETED');
    expect(imported.content.createdAtEpochMs).toBe(made.content.createdAtEpochMs);
    expect(imported.content.words.map(word => [word.startMs, word.endMs])).toEqual(
      made.content.words.map(word => [word.startMs, word.endMs]),
    );
    expect((await repository.listReadyForStudent()).map(item => item.id)).toContain('story-1');

    const hidden = new ContentRepository(createMemoryBackend());
    const unpublished = await importVerifiedStory({
      bytes: sink.toUint8(),
      expectedSha256: digest,
      published: false,
      repository: hidden,
    });
    expect(unpublished.content.availableToStudents).toBe(false);
    expect(await hidden.listReadyForStudent()).toEqual([]);
    expect(unpublished.content.words[0].startMs).toBe(made.content.words[0].startMs);

    const again = await importVerifiedStory({
      bytes: sink.toUint8(),
      expectedSha256: digest,
      published: true,
      repository,
    });
    expect(again.duplicate).toBe(true);
    expect(await repository.list()).toHaveLength(2);

    const classified = classifyCatalog(
      [
        {
          type: 'story',
          id: 'story-1',
          title: 'Saudação',
          version: 1,
          createdAtEpochMs: made.content.createdAtEpochMs,
          updatedAtEpochMs: made.content.updatedAtEpochMs,
          sizeBytes: packed.length,
          sha256: digest,
          syncStatus: 'COMPLETED',
          published: true,
          durationMs: 1000,
        },
      ],
      [{ id: 'story-1', title: 'Saudação', updatedAtEpochMs: 123 }],
      { 'story-1': digest },
    );
    expect(classified[0].presence).toBe('present');
    expect(classifyCatalog(classified, [{ id: 'story-1', title: 'Saudação', updatedAtEpochMs: 123 }])[0].presence).toBe(
      'changed',
    );
  });

  it('rejects a corrupt package and an interrupted transfer without touching the library', async () => {
    const repository = new ContentRepository(createMemoryBackend());
    const kept = story('story-keep', 'Fica', 'Fica', 30);
    await repository.save(kept.content, null);
    const before = await repository.get('story-keep');
    const made = story('story-1', 'Olá um dois três', 'Saudação', 40);
    const packed = zipStore(buildLsbFiles(made.content, made.audio, 'android'));
    const bad = packed.slice();
    bad[80] ^= 0xff;
    await expect(
      importVerifiedStory({
        bytes: bad,
        expectedSha256: sha256Bytes(packed),
        published: true,
        repository,
      }),
    ).rejects.toThrow(/SHA-256/);
    expect(await repository.get('story-keep')).toEqual(before);

    const garbage = utf8('isto nao e um pacote');
    await expect(
      importVerifiedStory({
        bytes: garbage,
        expectedSha256: sha256Bytes(garbage),
        published: true,
        repository,
      }),
    ).rejects.toThrow(/danificado|não contém|não é um pacote|manifest/i);
    expect((await repository.list()).map(item => item.id)).toEqual(['story-keep']);

    const digest = sha256Bytes(packed);
    let server!: ServerPeer;
    let client!: ClientPeer;
    const serverOut: ByteOutput = {
      write(bytes) {
        client.pushBytes(bytes);
      },
      close() {
        client.close();
      },
    };
    const clientOut: ByteOutput = {
      write(bytes) {
        server.pushBytes(bytes);
      },
      close() {
        server.close();
      },
    };
    server = new ServerPeer(hooksFor(packed, 'ff'.repeat(32)), serverOut);
    client = new ClientPeer(
      { deviceId: 'tablet-aluno', deviceName: 'Aluno', expectedFingerprint: FINGERPRINT },
      clientOut,
    );
    await client.hello();
    const pending = client.pair('AB23K7PQ');
    const decision = client.waitDecision();
    await pending;
    await server.approve('tablet-aluno');
    await decision;
    const sink = new MemorySink();
    await expect(client.download('story-1', sink)).rejects.toMatchObject({ code: ErrorCode.INTEGRITY });
    expect(await repository.list()).toHaveLength(1);

    const trusted = new Map<string, string>();
    const first = couple(hooksFor(packed, digest, [], trusted), {
      deviceId: 'tablet-aluno',
      deviceName: 'Aluno',
      expectedFingerprint: FINGERPRINT,
    });
    await first.client.hello();
    const pair = first.client.pair('AB23K7PQ');
    const approved = first.client.waitDecision();
    await pair;
    await first.server.approve('tablet-aluno');
    const token = (await approved).sessionToken ?? '';
    const partial = new MemorySink();
    partial.onWrite = () => first.client.cancel('Ligação interrompida.');
    await expect(first.client.download('story-1', partial)).rejects.toMatchObject({ code: ErrorCode.CANCELLED });
    expect(partial.size()).toBeGreaterThan(0);
    expect(partial.size()).toBeLessThan(packed.length);
    expect(await repository.list()).toHaveLength(1);

    const second = couple(hooksFor(packed, digest, [], trusted), {
      deviceId: 'tablet-aluno',
      deviceName: 'Aluno',
      expectedFingerprint: FINGERPRINT,
    });
    await second.client.hello();
    const resumed = await second.client.resume(token);
    expect(resumed.status).toBe('authorized');
    const prefix = partial.toUint8().slice(0, partial.size());
    const tail = new MemorySink();
    const done = await second.client.download('story-1', tail, prefix.length, prefix);
    expect(done.sha256).toBe(digest);
    const full = new Uint8Array(packed.length);
    full.set(prefix, 0);
    full.set(tail.toUint8().subarray(prefix.length), prefix.length);
    expect(sha256Bytes(full)).toBe(digest);
    const imported = await importVerifiedStory({
      bytes: full,
      expectedSha256: digest,
      published: true,
      repository,
    });
    expect(imported.content.words.map(word => word.endMs)).toEqual(made.content.words.map(word => word.endMs));
    expect((await repository.list()).map(item => item.id).sort()).toEqual(['story-1', 'story-keep']);
  });

  it('transfers two stories in sequence and refuses a second transfer on the same link', async () => {
    const first = story('story-1', 'Olá um dois três', 'Saudação', 70);
    const secondStory = story('story-2', 'Quatro cinco seis', 'Números', 80);
    const packedA = zipStore(buildLsbFiles(first.content, first.audio, 'android'));
    const packedB = zipStore(buildLsbFiles(secondStory.content, secondStory.audio, 'android'));
    const digestA = sha256Bytes(packedA);
    const digestB = sha256Bytes(packedB);
    let releaseRead: () => void = () => undefined;
    let reads = 0;
    const blocked = new Promise<void>(resolve => {
      releaseRead = resolve;
    });
    const bodies = new Map<string, Uint8Array>([
      ['story-1', packedA],
      ['story-2', packedB],
    ]);
    const digests = new Map<string, string>([
      ['story-1', digestA],
      ['story-2', digestB],
    ]);
    const { server, client } = couple(
      {
        ...hooksFor(packedA, digestA),
        catalog: () =>
          ['story-1', 'story-2'].map(id => ({
            type: 'story' as const,
            id,
            title: id,
            version: 1,
            createdAtEpochMs: 70,
            updatedAtEpochMs: 70,
            sizeBytes: bodies.get(id)?.length ?? 0,
            sha256: digests.get(id) ?? '',
            syncStatus: 'COMPLETED',
            published: true,
            durationMs: 1000,
          })),
        openResource: (_type, id) => {
          const bytes = bodies.get(id);
          const digest = digests.get(id);
          if (!bytes || !digest) {
            return null;
          }
          return {
            sizeBytes: bytes.length,
            sha256: digest,
            read(offset, length) {
              reads += 1;
              const slice = bytes.subarray(offset, offset + length);
              if (id === 'story-1' && reads === 1) {
                return blocked.then(() => slice);
              }
              return slice;
            },
          };
        },
      },
      { deviceId: 'tablet-aluno', deviceName: 'Aluno', expectedFingerprint: FINGERPRINT },
    );
    await client.hello();
    const pending = client.pair('AB23K7PQ');
    const decision = client.waitDecision();
    await pending;
    await server.approve('tablet-aluno');
    await decision;
    const catalog = await client.catalog();
    expect(catalog.map(item => item.id).sort()).toEqual(['story-1', 'story-2']);

    const firstSink = new MemorySink();
    const downloading = client.download('story-1', firstSink);
    await new Promise(resolve => setTimeout(resolve, 30));
    const overlap = new MemorySink();
    await expect(client.download('story-2', overlap)).rejects.toThrow(/curso/i);
    expect(server.activeTransferId()).toBeTruthy();
    releaseRead();
    const firstDone = await downloading;
    expect(firstDone.sha256).toBe(digestA);
    expect(sha256Bytes(firstSink.toUint8())).toBe(digestA);

    const secondSink = new MemorySink();
    const secondDone = await client.download('story-2', secondSink);
    expect(secondDone.sha256).toBe(digestB);
    expect(sha256Bytes(secondSink.toUint8())).toBe(digestB);
    const repository = new ContentRepository(createMemoryBackend());
    await importVerifiedStory({ bytes: firstSink.toUint8(), expectedSha256: digestA, published: true, repository });
    await importVerifiedStory({ bytes: secondSink.toUint8(), expectedSha256: digestB, published: true, repository });
    expect((await repository.list()).map(item => item.id).sort()).toEqual(['story-1', 'story-2']);
    expect((await repository.get('story-1'))?.words.map(word => word.startMs)).toEqual(first.content.words.map(word => word.startMs));
    expect((await repository.get('story-2'))?.words.map(word => word.startMs)).toEqual(
      secondStory.content.words.map(word => word.startMs),
    );
  });

  it('moves an .lsb across a real TCP loopback', async () => {
    const made = story('story-1', 'Olá um dois três', 'Saudação', 90);
    const packed = zipStore(buildLsbFiles(made.content, made.audio, 'android'));
    const digest = sha256Bytes(packed);
    const trusted = new Map<string, string>();
    const serverPeerBox: { current?: ServerPeer } = {};
    const clientPeerBox: { current?: ClientPeer } = {};
    const tcp = await listen(socket => {
      const peer = new ServerPeer(hooksFor(packed, digest, [], trusted), socketOutput(socket));
      serverPeerBox.current = peer;
      socket.on('data', data => peer.pushBytes(data));
      socket.on('close', () => peer.close());
    });
    const socket = connect(tcp.port, '127.0.0.1');
    await once(socket, 'connect');
    const client = new ClientPeer(
      { deviceId: 'tablet-aluno', deviceName: 'Aluno', expectedFingerprint: FINGERPRINT },
      socketOutput(socket),
    );
    clientPeerBox.current = client;
    socket.on('data', data => client.pushBytes(data));
    await client.hello();
    const pending = client.pair('AB23K7PQ');
    const decision = client.waitDecision();
    await pending;
    await serverPeerBox.current?.approve('tablet-aluno');
    await decision;
    const sink = new MemorySink();
    const received = await client.download('story-1', sink);
    expect(received.sha256).toBe(digest);
    expect(sha256Bytes(sink.toUint8())).toBe(digest);
    socket.destroy();
    await new Promise<void>(resolve => tcp.server.close(() => resolve()));
    expect(clientPeerBox.current).toBe(client);
  });

  it('keeps the story size limit and streams a larger application update', async () => {
    let reads = 0;
    let announced = 0;
    const overStory = MAX_RESOURCE_BYTES + 1;
    const bodyFor = (size: number): ResourceBody => ({
      sizeBytes: size,
      sha256: 'cd'.repeat(32),
      read() {
        reads += 1;
        if (reads > 1) {
          throw new Error('leitura interrompida de propósito');
        }
        return new Uint8Array(32);
      },
    });
    const { server, client } = couple(
      {
        ...hooksFor(new Uint8Array([1, 2, 3]), 'ab'.repeat(32)),
        openResource: (type, id) => {
          if (id !== 'app-9' && id !== 'story-1') {
            return null;
          }
          if (type === RESOURCE_APP_UPDATE) {
            return bodyFor(announced);
          }
          return bodyFor(announced);
        },
      },
      { deviceId: 'tablet-aluno', deviceName: 'Aluno', expectedFingerprint: FINGERPRINT },
    );
    await client.hello();
    const pending = client.pair('AB23K7PQ');
    const decision = client.waitDecision();
    await pending;
    await server.approve('tablet-aluno');
    await decision;

    announced = MAX_UPDATE_BYTES + 1;
    reads = 0;
    await expect(client.download('app-9', new MemorySink(), 0, undefined, RESOURCE_APP_UPDATE)).rejects.toThrow(/atualização excede/i);
    expect(reads).toBe(0);

    announced = overStory;
    reads = 0;
    await expect(client.download('story-1', new MemorySink(), 0, undefined, 'story')).rejects.toThrow(/história excede/i);
    expect(reads).toBe(0);

    announced = overStory;
    reads = 0;
    await expect(client.download('app-9', new MemorySink(), 0, undefined, RESOURCE_APP_UPDATE)).rejects.toThrow(/interrompida de propósito/i);
    expect(reads).toBe(2);
  });
});

function session(
  trusted: Map<string, string>,
  now: () => number,
  pending: string[],
  deviceId = 'tablet-aluno',
): { server: ServerPeer; client: ClientPeer } {
  const empty = new Uint8Array();
  return couple(
    {
      deviceId: 'server-1',
      deviceName: 'Professor',
      fingerprint: FINGERPRINT,
      now,
      pairingCode: () => 'AB23K7PQ',
      pairingExpiresAt: () => 5_000 + 10 * 60 * 1000,
      chunkSize: 1024,
      trustedTokenHash: device => trusted.get(device) ?? null,
      rememberTrusted: (id, _name, token) => {
        trusted.set(id, tokenHash(token));
      },
      catalog: () => [
        {
          type: 'story',
          id: 'story-1',
          title: 'Saudação',
          version: 1,
          createdAtEpochMs: 1,
          updatedAtEpochMs: 1,
          sizeBytes: empty.length,
          sha256: sha256Bytes(empty),
          syncStatus: 'COMPLETED',
          published: true,
          durationMs: 1000,
        },
      ],
      openResource: () => null,
      onPending: device => pending.push(device.deviceId),
    },
    { deviceId, deviceName: 'Aluno', expectedFingerprint: FINGERPRINT },
  );
}

function hooksFor(
  bytes: Uint8Array,
  digest: string,
  reads: number[] = [],
  trusted = new Map<string, string>(),
): ConstructorParameters<typeof ServerPeer>[0] {
  const body: ResourceBody = {
    sizeBytes: bytes.length,
    sha256: digest,
    read(offset, length) {
      reads.push(length);
      return bytes.subarray(offset, offset + length);
    },
  };
  return {
    deviceId: 'server-1',
    deviceName: 'Professor',
    fingerprint: FINGERPRINT,
    now: () => 5_000,
    pairingCode: () => 'AB23K7PQ',
    pairingExpiresAt: () => 5_000 + 10 * 60 * 1000,
    chunkSize: 1024,
    trustedTokenHash: device => trusted.get(device) ?? null,
    rememberTrusted: (id, _name, token) => {
      trusted.set(id, tokenHash(token));
    },
    catalog: () => [
      {
        type: 'story',
        id: 'story-1',
        title: 'Saudação',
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
    openResource: (_type, id) => (id === 'story-1' ? body : null),
  };
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function socketOutput(socket: Socket): ByteOutput {
  return {
    write(bytes) {
      if (!socket.destroyed) {
        socket.write(Buffer.from(bytes));
      }
    },
    close() {
      socket.destroy();
    },
  };
}

function listen(onSocket: (socket: Socket) => void): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer(onSocket);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Porta TCP indisponível.'));
        return;
      }
      resolve({ server, port: address.port });
    });
  });
}

function once(socket: Socket, event: 'connect'): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once(event, () => resolve());
    socket.once('error', reject);
  });
}

void ProtocolError;

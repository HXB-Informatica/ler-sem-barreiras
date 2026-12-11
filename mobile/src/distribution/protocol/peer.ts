import { StreamingSha256 } from '../../core/sha256';
import { randomUuid } from '../../core/uuid';
import {
  DEFAULT_CHUNK_BYTES,
  ErrorCode,
  FrameType,
  MAX_RESOURCE_BYTES,
  MAX_UPDATE_BYTES,
  PROTOCOL_VERSION,
  RESOURCE_APP_UPDATE,
  RESOURCE_STORY,
} from './constants';
import { isServedType } from './catalog';
import { decodeJson, encodeFrame, encodeJsonFrame, FrameParser, ProtocolError } from './frame';
import {
  decodeChunk,
  encodeChunk,
  type CancelMessage,
  type CatalogMessage,
  type CatalogResource,
  type ErrorMessage,
  type HelloAckMessage,
  type HelloMessage,
  type PairPendingMessage,
  type PairRequestMessage,
  type PairResultMessage,
  type ResumeMessage,
  type TransferDoneMessage,
  type TransferReadyMessage,
  type TransferRequestMessage,
} from './messages';
import { fingerprintsMatch, newSessionToken, pairingCodeValid, tokenMatches } from './pairing';

export type ByteOutput = {
  write(bytes: Uint8Array): void | Promise<void>;
  close(): void;
};

export type ResourceBody = {
  sizeBytes: number;
  sha256: string;
  read(offset: number, length: number): Promise<Uint8Array> | Uint8Array;
};

export type ServerHooks = {
  deviceId: string;
  deviceName: string;
  fingerprint: string;
  now: () => number;
  pairingCode: () => string;
  pairingExpiresAt: () => number;
  chunkSize?: number;
  trustedTokenHash(deviceId: string): Promise<string | null> | string | null;
  rememberTrusted(deviceId: string, name: string, token: string): Promise<void> | void;
  forgetTrusted?(deviceId: string): Promise<void> | void;
  catalog(): Promise<CatalogResource[]> | CatalogResource[];
  openResource(type: string, id: string): Promise<ResourceBody | null> | ResourceBody | null;
  onPending?(device: { deviceId: string; deviceName: string }): void;
  onAuthorized?(device: { deviceId: string; deviceName: string }): void;
  onRejected?(device: { deviceId: string; deviceName: string; reason: string }): void;
  onProgress?(event: { transferId: string; id: string; sent: number; total: number }): void;
  onTransferFinished?(event: { transferId: string; id: string; ok: boolean; message: string }): void;
};

export type ClientOptions = {
  deviceId: string;
  deviceName: string;
  expectedFingerprint: string;
};

export type DownloadSink = {
  write(offset: number, data: Uint8Array): Promise<void> | void;
  size(): number;
};

type Waiter = {
  types: number[];
  resolve: (frame: { type: number; payload: Uint8Array }) => void;
  reject: (error: Error) => void;
};

export class ServerPeer {
  private readonly parser = new FrameParser();
  private readonly queue: Uint8Array[] = [];
  private pumping = false;
  private inflight: Promise<void> | null = null;
  private authed = false;
  private helloSeen = false;
  private pending: { deviceId: string; deviceName: string } | null = null;
  private remote: { deviceId: string; deviceName: string } | null = null;
  private stopStream = false;
  private closed = false;
  private busy = false;
  private activeTransfer: string | null = null;

  constructor(
    private readonly hooks: ServerHooks,
    private readonly output: ByteOutput,
  ) {}

  pushBytes(bytes: Uint8Array): Promise<void> {
    if (this.closed || bytes.length === 0) {
      return this.inflight ?? Promise.resolve();
    }
    this.queue.push(bytes);
    if (this.pumping) {
      return this.inflight ?? Promise.resolve();
    }
    this.inflight = this.drain();
    return this.inflight;
  }

  async approve(deviceId: string): Promise<void> {
    if (!this.pending || this.pending.deviceId !== deviceId) {
      return;
    }
    const token = newSessionToken();
    const device = this.pending;
    this.pending = null;
    this.authed = true;
    await this.hooks.rememberTrusted(device.deviceId, device.deviceName, token);
    this.send(FrameType.PAIR_RESULT, {
      status: 'authorized',
      sessionToken: token,
      message: 'Dispositivo autorizado.',
    } satisfies PairResultMessage);
    this.hooks.onAuthorized?.(device);
  }

  reject(deviceId: string): void {
    if (!this.pending || this.pending.deviceId !== deviceId) {
      return;
    }
    const device = this.pending;
    this.pending = null;
    this.send(FrameType.PAIR_RESULT, {
      status: 'rejected',
      message: 'O professor recusou este tablet.',
    } satisfies PairResultMessage);
    this.hooks.onRejected?.({ ...device, reason: 'rejected' });
  }

  remoteDeviceId(): string | null {
    return this.remote?.deviceId ?? this.pending?.deviceId ?? null;
  }

  activeTransferId(): string | null {
    return this.activeTransfer;
  }

  cancelActive(reason = 'O professor interrompeu a transferência.', transferId?: string): void {
    if (transferId && this.activeTransfer !== transferId) {
      return;
    }
    this.stopStream = true;
    if (this.activeTransfer) {
      this.send(FrameType.CANCEL, { transferId: this.activeTransfer, reason } satisfies CancelMessage);
    }
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.stopStream = true;
    try {
      this.send(FrameType.BYE, {});
    } catch {
      // The socket may already be gone.
    }
    this.output.close();
  }

  private async drain(): Promise<void> {
    this.pumping = true;
    try {
      while (this.queue.length > 0 && !this.closed) {
        const chunk = this.queue.shift();
        if (!chunk) {
          break;
        }
        let frames;
        try {
          frames = this.parser.push(chunk);
        } catch (error) {
          this.fail(ErrorCode.PROTOCOL, messageOf(error));
          return;
        }
        for (const frame of frames) {
          await this.dispatch(frame.type, frame.payload);
        }
      }
    } finally {
      this.pumping = false;
      this.inflight = null;
      if (this.queue.length > 0 && !this.closed) {
        this.inflight = this.drain();
      }
    }
  }

  private async dispatch(type: number, payload: Uint8Array): Promise<void> {
    try {
      if (type === FrameType.HELLO) {
        const hello = decodeJson<HelloMessage>(payload);
        this.helloSeen = true;
        this.remote = { deviceId: hello.deviceId, deviceName: hello.deviceName };
        this.send(FrameType.HELLO_ACK, {
          role: 'server',
          deviceId: this.hooks.deviceId,
          deviceName: this.hooks.deviceName,
          protocol: PROTOCOL_VERSION,
          fingerprint: this.hooks.fingerprint,
        } satisfies HelloAckMessage);
        return;
      }
      if (type === FrameType.PAIR_REQUEST) {
        await this.onPair(decodeJson<PairRequestMessage>(payload));
        return;
      }
      if (type === FrameType.RESUME) {
        await this.onResume(decodeJson<ResumeMessage>(payload));
        return;
      }
      if (type === FrameType.PING) {
        this.send(FrameType.PONG, {});
        return;
      }
      if (type === FrameType.BYE) {
        this.closed = true;
        this.stopStream = true;
        this.output.close();
        return;
      }
      if (type === FrameType.CANCEL) {
        this.stopStream = true;
        return;
      }
      if (type === FrameType.TRANSFER_DONE || type === FrameType.ERROR) {
        return;
      }
      if (!this.authed) {
        this.sendError(ErrorCode.UNAUTHORIZED, 'Este tablet ainda não foi autorizado pelo professor.');
        return;
      }
      if (type === FrameType.CATALOG_REQUEST) {
        const resources = await this.hooks.catalog();
        this.send(FrameType.CATALOG, { resources: resources.filter(item => isServedType(item.type)) } satisfies CatalogMessage);
        return;
      }
      if (type === FrameType.TRANSFER_REQUEST) {
        const request = decodeJson<TransferRequestMessage>(payload);
        if (this.busy) {
          this.sendError(ErrorCode.BUSY, 'Já existe uma transferência em curso nesta ligação.');
          return;
        }
        this.busy = true;
        this.stopStream = false;
        void Promise.resolve()
          .then(() => this.stream(request))
          .finally(() => {
            this.busy = false;
          });
      }
    } catch (error) {
      this.fail(ErrorCode.PROTOCOL, messageOf(error));
    }
  }

  private async onPair(request: PairRequestMessage): Promise<void> {
    if (!this.helloSeen) {
      this.sendError(ErrorCode.PROTOCOL, 'A ligação ainda não se apresentou.');
      return;
    }
    const verdict = pairingCodeValid(
      request.code,
      this.hooks.pairingCode(),
      this.hooks.now(),
      this.hooks.pairingExpiresAt(),
    );
    this.remote = { deviceId: request.deviceId, deviceName: request.deviceName };
    if (verdict !== 'ok') {
      const status = verdict === 'expired' ? 'expired' : 'rejected';
      this.send(FrameType.PAIR_RESULT, {
        status,
        message: status === 'expired' ? 'O código de emparelhamento expirou.' : 'O código de emparelhamento não coincide.',
      } satisfies PairResultMessage);
      this.hooks.onRejected?.({ deviceId: request.deviceId, deviceName: request.deviceName, reason: status });
      return;
    }
    this.pending = { deviceId: request.deviceId, deviceName: request.deviceName };
    this.send(FrameType.PAIR_PENDING, this.pending satisfies PairPendingMessage);
    this.hooks.onPending?.(this.pending);
  }

  private async onResume(request: ResumeMessage): Promise<void> {
    const hash = await this.hooks.trustedTokenHash(request.deviceId);
    if (!tokenMatches(request.token, hash)) {
      this.send(FrameType.PAIR_RESULT, {
        status: 'rejected',
        message: 'Este tablet já não está autorizado. Emparelhe outra vez.',
      } satisfies PairResultMessage);
      return;
    }
    this.remote = { deviceId: request.deviceId, deviceName: request.deviceName };
    this.authed = true;
    this.helloSeen = true;
    this.send(FrameType.PAIR_RESULT, {
      status: 'authorized',
      sessionToken: request.token,
      message: 'Tablet reconhecido.',
    } satisfies PairResultMessage);
    this.hooks.onAuthorized?.(this.remote);
  }

  private async stream(request: TransferRequestMessage): Promise<void> {
    if (!this.authed || this.closed) {
      this.sendError(ErrorCode.UNAUTHORIZED, 'Este tablet ainda não foi autorizado pelo professor.');
      return;
    }
    if (request.type !== RESOURCE_STORY && request.type !== RESOURCE_APP_UPDATE) {
      this.sendError(ErrorCode.UNSUPPORTED, 'Este tipo de conteúdo não pode ser transferido.');
      return;
    }
    const body = await this.hooks.openResource(request.type, request.id);
    if (!body) {
      this.sendError(
        ErrorCode.NOT_FOUND,
        request.type === RESOURCE_APP_UPDATE
          ? 'Não há uma atualização da aplicação para enviar.'
          : 'Essa história não está a ser partilhada.',
      );
      return;
    }
    const limit = request.type === RESOURCE_APP_UPDATE ? MAX_UPDATE_BYTES : MAX_RESOURCE_BYTES;
    if (body.sizeBytes > limit || body.sizeBytes < 0) {
      this.sendError(
        ErrorCode.PROTOCOL,
        request.type === RESOURCE_APP_UPDATE
          ? 'A atualização excede o tamanho máximo permitido.'
          : 'A história excede o tamanho máximo permitido.',
      );
      return;
    }
    const offset = Math.max(0, request.offset | 0);
    if (offset > body.sizeBytes) {
      this.sendError(ErrorCode.PROTOCOL, 'O ponto de retoma é inválido.');
      return;
    }
    const chunkSize = this.hooks.chunkSize ?? DEFAULT_CHUNK_BYTES;
    this.activeTransfer = request.transferId;
    this.send(FrameType.TRANSFER_READY, {
      transferId: request.transferId,
      sizeBytes: body.sizeBytes,
      sha256: body.sha256,
      chunkSize,
    } satisfies TransferReadyMessage);
    let cursor = offset;
    try {
      while (cursor < body.sizeBytes) {
        if (this.stopStream || this.closed) {
          this.hooks.onTransferFinished?.({
            transferId: request.transferId,
            id: request.id,
            ok: false,
            message: 'Transferência interrompida.',
          });
          return;
        }
        const slice = await body.read(cursor, Math.min(chunkSize, body.sizeBytes - cursor));
        if (slice.length === 0 || slice.length > chunkSize) {
          throw new ProtocolError(ErrorCode.PROTOCOL, 'A leitura da história devolveu um bloco inválido.');
        }
        await this.output.write(encodeFrame(FrameType.CHUNK, encodeChunk(request.transferId, cursor, slice)));
        cursor += slice.length;
        this.hooks.onProgress?.({
          transferId: request.transferId,
          id: request.id,
          sent: cursor,
          total: body.sizeBytes,
        });
        await this.drain();
      }
      this.hooks.onTransferFinished?.({
        transferId: request.transferId,
        id: request.id,
        ok: true,
        message: 'Envio concluído.',
      });
    } catch (error) {
      if (!this.closed) {
        this.sendError(ErrorCode.INTERRUPTED, messageOf(error));
      }
      this.hooks.onTransferFinished?.({
        transferId: request.transferId,
        id: request.id,
        ok: false,
        message: messageOf(error),
      });
    } finally {
      this.activeTransfer = null;
    }
  }

  private send(type: number, value: unknown): void {
    if (this.closed && type !== FrameType.BYE) {
      return;
    }
    this.output.write(encodeJsonFrame(type, value));
  }

  private sendError(code: string, message: string): void {
    this.send(FrameType.ERROR, { code, message } satisfies ErrorMessage);
  }

  private fail(code: string, message: string): void {
    this.sendError(code, message);
    this.close();
  }
}

type ActiveDownload = {
  transferId: string;
  expectedSize: number;
  expectedSha: string;
  hasher: StreamingSha256;
  sink: DownloadSink;
  received: number;
  resolve: (value: { sha256: string; sizeBytes: number }) => void;
  reject: (error: Error) => void;
};

export class ClientPeer {
  private readonly parser = new FrameParser();
  private readonly queue: Uint8Array[] = [];
  private readonly waiters: Waiter[] = [];
  private readonly inbox: { type: number; payload: Uint8Array }[] = [];
  private readonly earlyChunks: Uint8Array[] = [];
  private pumping = false;
  private inflight: Promise<void> | null = null;
  private closed = false;
  private activeDownload: ActiveDownload | null = null;
  private settled: { sha256: string; sizeBytes: number } | null = null;
  private maxRead = 0;

  constructor(
    private readonly options: ClientOptions,
    private readonly output: ByteOutput,
  ) {}

  /** Largest chunk accepted during the current download. Tests use this to prove streaming. */
  largestChunk(): number {
    return this.maxRead;
  }

  pushBytes(bytes: Uint8Array): Promise<void> {
    if (this.closed || bytes.length === 0) {
      return this.inflight ?? Promise.resolve();
    }
    this.queue.push(bytes);
    if (this.pumping) {
      return this.inflight ?? Promise.resolve();
    }
    this.inflight = this.drain();
    return this.inflight;
  }

  hello(): Promise<HelloAckMessage> {
    const pending = this.waitJson<HelloAckMessage>([FrameType.HELLO_ACK, FrameType.ERROR]);
    this.send(FrameType.HELLO, {
      role: 'client',
      deviceId: this.options.deviceId,
      deviceName: this.options.deviceName,
      protocol: PROTOCOL_VERSION,
    } satisfies HelloMessage);
    return pending.then(ack => {
      if (!fingerprintsMatch(ack.fingerprint, this.options.expectedFingerprint)) {
        throw new ProtocolError(ErrorCode.PROTOCOL, 'A identidade do servidor não coincide com o emparelhamento.');
      }
      return ack;
    });
  }

  pair(code: string): Promise<PairResultMessage | PairPendingMessage> {
    const pending = this.waitAny([FrameType.PAIR_PENDING, FrameType.PAIR_RESULT, FrameType.ERROR]);
    this.send(FrameType.PAIR_REQUEST, {
      deviceId: this.options.deviceId,
      deviceName: this.options.deviceName,
      code,
    } satisfies PairRequestMessage);
    return pending.then(frame => {
      if (frame.type === FrameType.ERROR) {
        throw errorOf(decodeJson<ErrorMessage>(frame.payload));
      }
      if (frame.type === FrameType.PAIR_PENDING) {
        return decodeJson<PairPendingMessage>(frame.payload);
      }
      return decodeJson<PairResultMessage>(frame.payload);
    });
  }

  waitDecision(): Promise<PairResultMessage> {
    return this.waitJson<PairResultMessage>([FrameType.PAIR_RESULT, FrameType.ERROR]);
  }

  resume(token: string): Promise<PairResultMessage> {
    const pending = this.waitJson<PairResultMessage>([FrameType.PAIR_RESULT, FrameType.ERROR]);
    this.send(FrameType.RESUME, {
      deviceId: this.options.deviceId,
      deviceName: this.options.deviceName,
      token,
    } satisfies ResumeMessage);
    return pending;
  }

  catalog(): Promise<CatalogResource[]> {
    const pending = this.waitJson<CatalogMessage>([FrameType.CATALOG, FrameType.ERROR]);
    this.send(FrameType.CATALOG_REQUEST, {});
    return pending.then(message => message.resources);
  }

  requestAppUpdate(): Promise<void> {
    const pending = this.waitJson<TransferReadyMessage>([FrameType.TRANSFER_READY, FrameType.ERROR]);
    this.send(FrameType.TRANSFER_REQUEST, {
      transferId: randomUuid(),
      type: RESOURCE_APP_UPDATE,
      id: 'apk',
      offset: 0,
    } satisfies TransferRequestMessage);
    return pending.then(() => undefined);
  }

  download(
    resourceId: string,
    sink: DownloadSink,
    offset = 0,
    prefix?: Uint8Array | ((hasher: StreamingSha256) => Promise<void> | void),
    type: 'story' | 'app-update' = 'story',
  ): Promise<{ sha256: string; sizeBytes: number }> {
    const transferId = randomUuid();
    const hasher = new StreamingSha256();
    const prepared =
      typeof prefix === 'function'
        ? Promise.resolve(prefix(hasher))
        : Promise.resolve(prefix && prefix.length > 0 ? primeHasher(hasher, prefix) : undefined);
    return prepared.then(() => this.requestDownload(resourceId, sink, offset, hasher, transferId, type));
  }

  private requestDownload(
    resourceId: string,
    sink: DownloadSink,
    offset: number,
    hasher: StreamingSha256,
    transferId: string,
    type: 'story' | 'app-update',
  ): Promise<{ sha256: string; sizeBytes: number }> {
    this.maxRead = 0;
    this.settled = null;
    this.earlyChunks.length = 0;
    const pending = this.waitJson<TransferReadyMessage>([FrameType.TRANSFER_READY, FrameType.ERROR]);
    this.send(FrameType.TRANSFER_REQUEST, {
      transferId,
      type,
      id: resourceId,
      offset,
    } satisfies TransferRequestMessage);
    return pending.then(ready => {
      if (offset > ready.sizeBytes) {
        throw new ProtocolError(ErrorCode.PROTOCOL, 'O ponto de retoma é inválido.');
      }
      const done = defer<{ sha256: string; sizeBytes: number }>();
      this.activeDownload = {
        transferId,
        expectedSize: ready.sizeBytes,
        expectedSha: ready.sha256.toLowerCase(),
        hasher,
        sink,
        received: offset,
        resolve: done.resolve,
        reject: done.reject,
      };
      const queued = this.earlyChunks.splice(0, this.earlyChunks.length);
      return this.consumeChunks(queued).then(() => {
        if (this.settled) {
          return this.settled;
        }
        if (offset === ready.sizeBytes) {
          return this.finishDownload();
        }
        return done.promise;
      });
    });
  }

  cancel(reason = 'Transferência interrompida.'): void {
    const active = this.activeDownload;
    if (!active) {
      return;
    }
    this.send(FrameType.CANCEL, { transferId: active.transferId, reason } satisfies CancelMessage);
    this.activeDownload = null;
    active.reject(new ProtocolError(ErrorCode.CANCELLED, reason));
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      this.send(FrameType.BYE, {});
    } catch {
      // ignore
    }
    this.rejectAll(new ProtocolError(ErrorCode.INTERRUPTED, 'A ligação foi fechada.'));
    this.output.close();
  }

  private async drain(): Promise<void> {
    this.pumping = true;
    try {
      while (this.queue.length > 0 && !this.closed) {
        const chunk = this.queue.shift();
        if (!chunk) {
          break;
        }
        let frames;
        try {
          frames = this.parser.push(chunk);
        } catch (error) {
          this.fail(messageOf(error));
          return;
        }
        for (const frame of frames) {
          await this.dispatch(frame.type, frame.payload);
        }
      }
    } finally {
      this.pumping = false;
      this.inflight = null;
      if (this.queue.length > 0 && !this.closed) {
        this.inflight = this.drain();
      }
    }
  }

  private async dispatch(type: number, payload: Uint8Array): Promise<void> {
    if (type === FrameType.CHUNK) {
      await this.onChunk(payload);
      return;
    }
    if (type === FrameType.CANCEL) {
      const message = decodeJson<CancelMessage>(payload);
      const active = this.activeDownload;
      if (active && active.transferId === message.transferId) {
        this.activeDownload = null;
        active.reject(new ProtocolError(ErrorCode.CANCELLED, message.reason || 'Transferência interrompida.'));
      }
      return;
    }
    const waiter = this.waiters.find(item => item.types.includes(type));
    if (waiter) {
      this.removeWaiter(waiter);
      if (type === FrameType.ERROR) {
        waiter.reject(errorOf(decodeJson<ErrorMessage>(payload)));
        return;
      }
      waiter.resolve({ type, payload });
      return;
    }
    if (type === FrameType.ERROR) {
      const parsed = decodeJson<ErrorMessage>(payload);
      if (this.activeDownload) {
        const active = this.activeDownload;
        this.activeDownload = null;
        active.reject(errorOf(parsed));
      } else {
        this.inbox.push({ type, payload });
      }
      return;
    }
    this.inbox.push({ type, payload });
  }

  private async consumeChunks(chunks: Uint8Array[]): Promise<void> {
    for (const payload of chunks) {
      await this.onChunk(payload);
    }
  }

  private async onChunk(payload: Uint8Array): Promise<void> {
    const active = this.activeDownload;
    if (!active || active.expectedSize < 0) {
      this.earlyChunks.push(payload);
      return;
    }
    const chunk = decodeChunk(payload);
    if (chunk.transferId !== active.transferId) {
      return;
    }
    if (chunk.offset !== active.received) {
      this.failDownload(active, new ProtocolError(ErrorCode.INTERRUPTED, 'A transferência chegou fora de ordem.'));
      return;
    }
    if (chunk.data.length === 0 || active.received + chunk.data.length > active.expectedSize) {
      this.failDownload(active, new ProtocolError(ErrorCode.PROTOCOL, 'O bloco recebido não cabe na história.'));
      return;
    }
    this.maxRead = Math.max(this.maxRead, chunk.data.length);
    await active.sink.write(chunk.offset, chunk.data);
    if (active.received === 0 || chunk.offset === 0) {
      // hasher starts at the beginning; resume re-hashes the prefix before download()
    }
    active.hasher.update(chunk.data);
    active.received += chunk.data.length;
    if (active.received === active.expectedSize) {
      try {
        const value = this.finishDownload();
        active.resolve(value);
      } catch (error) {
        this.failDownload(active, error instanceof Error ? error : new ProtocolError(ErrorCode.INTEGRITY, messageOf(error)));
      }
    }
  }

  private finishDownload(): { sha256: string; sizeBytes: number } {
    const active = this.activeDownload;
    if (!active) {
      throw new ProtocolError(ErrorCode.PROTOCOL, 'Não há transferência activa.');
    }
    const sha256 = active.hasher.digest();
    if (sha256 !== active.expectedSha) {
      throw new ProtocolError(ErrorCode.INTEGRITY, 'A soma SHA-256 da história recebida não coincide.');
    }
    const value = { sha256, sizeBytes: active.expectedSize };
    this.settled = value;
    this.activeDownload = null;
    this.send(FrameType.TRANSFER_DONE, {
      transferId: active.transferId,
      sha256,
      ok: true,
    } satisfies TransferDoneMessage);
    return value;
  }

  private failDownload(active: ActiveDownload, error: Error): void {
    if (this.activeDownload === active) {
      this.activeDownload = null;
    }
    active.reject(error);
  }

  private fail(message: string): void {
    const error = new ProtocolError(ErrorCode.PROTOCOL, message);
    if (this.activeDownload) {
      const active = this.activeDownload;
      this.activeDownload = null;
      active.reject(error);
    }
    this.rejectAll(error);
    this.close();
  }

  private waitJson<T>(types: number[]): Promise<T> {
    return this.waitAny(types).then(frame => {
      if (frame.type === FrameType.ERROR) {
        throw errorOf(decodeJson<ErrorMessage>(frame.payload));
      }
      return decodeJson<T>(frame.payload);
    });
  }

  private waitAny(types: number[]): Promise<{ type: number; payload: Uint8Array }> {
    const index = this.inbox.findIndex(frame => types.includes(frame.type));
    if (index >= 0) {
      const [frame] = this.inbox.splice(index, 1);
      if (frame.type === FrameType.ERROR) {
        return Promise.reject(errorOf(decodeJson<ErrorMessage>(frame.payload)));
      }
      return Promise.resolve(frame);
    }
    return new Promise((resolve, reject) => {
      this.waiters.push({ types, resolve, reject });
    });
  }

  private removeWaiter(waiter: Waiter): void {
    const index = this.waiters.indexOf(waiter);
    if (index >= 0) {
      this.waiters.splice(index, 1);
    }
  }

  private rejectAll(error: Error): void {
    const pending = this.waiters.splice(0, this.waiters.length);
    pending.forEach(waiter => waiter.reject(error));
    if (this.activeDownload) {
      const active = this.activeDownload;
      this.activeDownload = null;
      active.reject(error);
    }
  }

  private send(type: number, value: unknown): void {
    this.output.write(encodeJsonFrame(type, value));
  }
}

export function primeHasher(hasher: StreamingSha256, prefix: Uint8Array): void {
  const step = 64 * 1024;
  for (let offset = 0; offset < prefix.length; offset += step) {
    hasher.update(prefix.subarray(offset, offset + step));
  }
}

function defer<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function errorOf(message: ErrorMessage): ProtocolError {
  return new ProtocolError(message.code || ErrorCode.PROTOCOL, message.message || 'A ligação falhou.');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'A ligação falhou.';
}

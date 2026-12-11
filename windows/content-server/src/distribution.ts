import { createServer as createTlsServer, type TLSSocket } from 'node:tls';
import { networkInterfaces } from 'node:os';
import { MAX_CLIENTS, RESOURCE_APP_UPDATE, RESOURCE_STORY } from '../../../mobile/src/distribution/protocol/constants';
import type { CatalogResource } from '../../../mobile/src/distribution/protocol/messages';
import { ServerPeer } from '../../../mobile/src/distribution/protocol/peer';
import { createPairingChallenge, tokenHash, type PairingChallenge } from '../../../mobile/src/distribution/protocol/pairing';
import { advertisementTxt, encodeQrPayload } from '../../../mobile/src/distribution/protocol/discovery';
import { announce } from './advertise';
import type { ServerIdentity } from './identity';
import { computerLabel } from './identity';
import type { StoryLibrary } from './library';
import type { UpdateLibrary } from './updates';
import { readFileSlice } from './zipLsb';

export type PendingDevice = { deviceId: string; deviceName: string };
export type ConnectedDevice = { deviceId: string; deviceName: string };
export type TrustedDevice = { deviceId: string; name: string; revoked: boolean };
export type TransferView = {
  transferId: string;
  title: string;
  deviceName: string;
  sent: number;
  total: number;
  status: string;
  bytesPerSec: number;
  startedAt?: number;
};

type TrustFile = { deviceId: string; name: string; tokenHash: string; revoked: boolean };

type Session = {
  peer: ServerPeer;
  socket: TLSSocket;
  deviceName: string;
};

export class DistributionServer {
  private server: ReturnType<typeof createTlsServer> | null = null;
  private announcement: { stop: () => void; detail: string } | null = null;
  private challenge: PairingChallenge | null = null;
  private readonly sessions = new Map<string, Session>();
  private readonly byDevice = new Map<string, string>();
  private trust: TrustFile[] = [];
  readonly pending: PendingDevice[] = [];
  readonly connected: ConnectedDevice[] = [];
  readonly transfers: TransferView[] = [];
  port = 0;
  mdnsDetail = 'Desligado';
  onChange: () => void = () => undefined;

  constructor(
    private readonly identity: ServerIdentity,
    private readonly library: StoryLibrary,
    private readonly updates: UpdateLibrary,
    private readonly loadTrust: () => TrustFile[],
    private readonly saveTrust: (records: TrustFile[]) => void,
  ) {
    this.trust = loadTrust();
  }

  get running(): boolean {
    return this.server !== null;
  }

  get pairingCode(): string {
    this.rotateIfExpired();
    return this.challenge?.code ?? '';
  }

  get fingerprint(): string {
    return this.identity.fingerprint;
  }

  addresses(): string[] {
    return privateAddresses();
  }

  qrText(): string {
    const host = this.addresses()[0] ?? '';
    if (!this.running || !host || !this.challenge) {
      return '';
    }
    return encodeQrPayload({
      v: 1,
      name: computerLabel(),
      host,
      port: this.port,
      deviceId: this.identity.deviceId,
      code: this.pairingCode,
      fingerprint: this.identity.fingerprint,
      expiresAtEpochMs: this.challenge.expiresAtEpochMs,
    });
  }

  async start(preferredPort = 47123): Promise<void> {
    if (this.server) {
      return;
    }
    this.trust = this.loadTrust();
    this.challenge = createPairingChallenge(Date.now());
    const server = createTlsServer(
      {
        cert: this.identity.certificatePem,
        key: this.identity.privateKeyPem,
        minVersion: 'TLSv1.2',
        maxVersion: 'TLSv1.3',
      },
      socket => this.accept(socket),
    );
    await listenOnFreePort(server, preferredPort);
    const address = server.address();
    this.port = address && typeof address === 'object' ? address.port : preferredPort;
    this.server = server;
    const host = this.addresses()[0];
    if (host) {
      this.announcement = announce({
        name: 'Ler sem Barreiras',
        port: this.port,
        address: host,
        txt: advertisementTxt(this.identity.deviceId, this.identity.fingerprint),
      });
      this.mdnsDetail = this.announcement.detail;
    } else {
      this.mdnsDetail = 'Não há um endereço de rede privada. Ligue o computador à rede da sala.';
    }
    this.onChange();
  }

  async stop(): Promise<void> {
    this.announcement?.stop();
    this.announcement = null;
    this.mdnsDetail = 'Desligado';
    const sessions = [...this.sessions.values()];
    sessions.forEach(session => {
      try {
        session.peer.close();
      } catch {
        session.socket.destroy();
      }
    });
    this.sessions.clear();
    this.byDevice.clear();
    this.pending.length = 0;
    this.connected.length = 0;
    const listening = this.server;
    this.server = null;
    this.challenge = null;
    this.port = 0;
    if (listening) {
      await new Promise<void>(resolve => listening.close(() => resolve()));
    }
    this.onChange();
  }

  refreshCode(): void {
    if (!this.running) {
      return;
    }
    this.challenge = createPairingChallenge(Date.now());
    this.onChange();
  }

  approve(deviceId: string): void {
    const session = this.sessionFor(deviceId);
    void session?.peer.approve(deviceId);
  }

  reject(deviceId: string): void {
    this.sessionFor(deviceId)?.peer.reject(deviceId);
    this.pending.splice(0, this.pending.length, ...this.pending.filter(item => item.deviceId !== deviceId));
    this.onChange();
  }

  endConnection(deviceId: string): void {
    this.disconnect(deviceId);
  }

  revoke(deviceId: string): void {
    this.trust = this.trust.map(item => (item.deviceId === deviceId ? { ...item, revoked: true, tokenHash: '' } : item));
    this.saveTrust(this.trust);
    this.disconnect(deviceId);
  }

  revokeAll(): void {
    this.trust = this.trust.map(item => ({ ...item, revoked: true, tokenHash: '' }));
    this.saveTrust(this.trust);
    [...this.connected.map(item => item.deviceId), ...this.pending.map(item => item.deviceId)].forEach(id => this.disconnect(id));
  }

  cancel(transferId: string): void {
    this.sessions.forEach(session => session.peer.cancelActive('O professor interrompeu a transferência.', transferId));
  }

  trusted(): TrustedDevice[] {
    return this.trust.map(item => ({ deviceId: item.deviceId, name: item.name, revoked: item.revoked }));
  }

  private accept(socket: TLSSocket): void {
    if (this.sessions.size >= MAX_CLIENTS) {
      socket.destroy();
      return;
    }
    socket.setNoDelay(true);
    const peer = new ServerPeer(this.hooks(), {
      write: bytes => this.writeSocket(socket, bytes),
      close: () => socket.destroy(),
    });
    const id = `${socket.remoteAddress ?? ''}:${socket.remotePort ?? 0}:${Date.now()}`;
    this.sessions.set(id, { peer, socket, deviceName: 'Tablet' });
    socket.on('data', data => {
      void peer.pushBytes(data);
    });
    const finish = () => {
      this.sessions.delete(id);
      const deviceId = peer.remoteDeviceId();
      if (deviceId) {
        this.byDevice.delete(deviceId);
        this.removeDevice(deviceId);
      }
      this.onChange();
    };
    socket.on('close', finish);
    socket.on('error', () => {
      try {
        peer.close();
      } catch {
        socket.destroy();
      }
    });
  }

  private writeSocket(socket: TLSSocket, bytes: Uint8Array): Promise<void> {
    const record = socket as TLSSocket & { lsbChain?: Promise<void> };
    const previous = record.lsbChain ?? Promise.resolve();
    const next = previous.then(
      () =>
        new Promise<void>((resolve, reject) => {
          if (socket.destroyed) {
            reject(new Error('A ligação já não existe.'));
            return;
          }
          const ok = socket.write(Buffer.from(bytes), error => {
            if (error) {
              reject(error);
              return;
            }
            resolve();
          });
          if (!ok) {
            socket.once('drain', () => undefined);
          }
        }),
    );
    record.lsbChain = next.catch(() => undefined);
    return next;
  }

  private hooks() {
    return {
      deviceId: this.identity.deviceId,
      deviceName: computerLabel(),
      fingerprint: this.identity.fingerprint,
      now: () => Date.now(),
      pairingCode: () => this.pairingCode,
      pairingExpiresAt: () => this.challenge?.expiresAtEpochMs ?? 0,
      trustedTokenHash: (deviceId: string) => {
        const record = this.trust.find(item => item.deviceId === deviceId && !item.revoked);
        return record?.tokenHash ?? null;
      },
      rememberTrusted: (deviceId: string, name: string, token: string) => {
        const next = { deviceId, name, tokenHash: tokenHash(token), revoked: false };
        this.trust = [...this.trust.filter(item => item.deviceId !== deviceId), next];
        this.saveTrust(this.trust);
      },
      catalog: (): CatalogResource[] => {
        const stories = this.library.shared().map(item => ({
          type: RESOURCE_STORY,
          id: item.contentId,
          title: item.title,
          version: 1,
          createdAtEpochMs: item.createdAtEpochMs,
          updatedAtEpochMs: item.updatedAtEpochMs,
          sizeBytes: item.sizeBytes,
          sha256: item.packageSha256,
          syncStatus: item.syncStatus,
          published: item.published,
          durationMs: item.durationMs,
        }));
        const update = this.updates.offered();
        if (!update) {
          return stories;
        }
        return [
          ...stories,
          {
            type: RESOURCE_APP_UPDATE,
            id: update.id,
            title: `${update.applicationName} ${update.versionName}`,
            version: update.versionCode,
            createdAtEpochMs: update.publishedAtEpochMs,
            updatedAtEpochMs: update.publishedAtEpochMs,
            sizeBytes: update.sizeBytes,
            sha256: update.sha256,
            syncStatus: 'UPDATE',
            published: true,
            durationMs: 0,
            update: {
              applicationName: update.applicationName,
              applicationId: update.applicationId,
              versionCode: update.versionCode,
              versionName: update.versionName,
              sizeBytes: update.sizeBytes,
              sha256: update.sha256,
              signatureSha256: update.signatureSha256,
              minSdk: update.minSdk,
              abis: update.abis,
              publishedAtEpochMs: update.publishedAtEpochMs,
              notes: update.notes,
            },
          },
        ];
      },
      openResource: async (type: string, id: string) => {
        if (type === RESOURCE_APP_UPDATE) {
          const update = this.updates.offered();
          if (!update || update.id !== id) {
            return null;
          }
          return {
            sizeBytes: update.sizeBytes,
            sha256: update.sha256,
            read: (offset: number, length: number) => readFileSlice(update.path, offset, length),
          };
        }
        const story = this.library.findShared(id);
        if (!story) {
          return null;
        }
        return {
          sizeBytes: story.sizeBytes,
          sha256: story.packageSha256,
          read: (offset: number, length: number) => readFileSlice(story.path, offset, length),
        };
      },
      onPending: (device: PendingDevice) => {
        this.rememberSession(device.deviceId, device.deviceName);
        this.pending.splice(0, this.pending.length, ...this.pending.filter(item => item.deviceId !== device.deviceId), device);
        this.onChange();
      },
      onAuthorized: (device: ConnectedDevice) => {
        this.rememberSession(device.deviceId, device.deviceName);
        this.pending.splice(0, this.pending.length, ...this.pending.filter(item => item.deviceId !== device.deviceId));
        this.connected.splice(0, this.connected.length, ...this.connected.filter(item => item.deviceId !== device.deviceId), device);
        this.onChange();
      },
      onRejected: (device: { deviceId: string }) => {
        this.pending.splice(0, this.pending.length, ...this.pending.filter(item => item.deviceId !== device.deviceId));
        this.onChange();
      },
      onProgress: (event: { transferId: string; id: string; sent: number; total: number }) => {
        this.upsertTransfer(event.transferId, event.id, event.sent, event.total, 'Em curso');
      },
      onTransferFinished: (event: { transferId: string; id: string; ok: boolean; message: string }) => {
        const current = this.transfers.find(item => item.transferId === event.transferId);
        const sent = event.ok ? current?.total || current?.sent || 0 : current?.sent ?? 0;
        this.upsertTransfer(event.transferId, event.id, sent, current?.total ?? 0, event.ok ? 'Concluída' : event.message);
      },
    };
  }

  private upsertTransfer(transferId: string, storyId: string, sent: number, total: number, status: string): void {
    const story = this.library.shared().find(item => item.contentId === storyId);
    const update = this.updates.offered();
    const deviceName = this.deviceNameForStory(transferId);
    const existing = this.transfers.find(item => item.transferId === transferId);
    const started = existing?.startedAt ?? Date.now();
    const elapsed = Math.max(0.001, (Date.now() - started) / 1000);
    const view: TransferView & { startedAt: number } = {
      transferId,
      title: story?.title ?? (update && update.id === storyId ? `Atualização ${update.versionName}` : 'História'),
      deviceName,
      sent: status === 'Concluída' && total > 0 ? total : sent,
      total,
      status,
      bytesPerSec: sent > 0 ? sent / elapsed : 0,
      startedAt: started,
    };
    const index = this.transfers.findIndex(item => item.transferId === transferId);
    if (index >= 0) {
      this.transfers[index] = view;
    } else {
      this.transfers.unshift(view);
    }
    if (this.transfers.length > 12) {
      this.transfers.length = 12;
    }
    this.onChange();
  }

  private deviceNameForStory(transferId: string): string {
    for (const session of this.sessions.values()) {
      if (session.peer.activeTransferId() === transferId) {
        return session.deviceName;
      }
    }
    return 'Tablet';
  }

  private rememberSession(deviceId: string, deviceName: string): void {
    for (const [id, session] of this.sessions) {
      if (session.peer.remoteDeviceId() === deviceId) {
        session.deviceName = deviceName;
        this.byDevice.set(deviceId, id);
      }
    }
  }

  private sessionFor(deviceId: string): Session | undefined {
    const id = this.byDevice.get(deviceId);
    if (id && this.sessions.has(id)) {
      return this.sessions.get(id);
    }
    for (const session of this.sessions.values()) {
      if (session.peer.remoteDeviceId() === deviceId) {
        return session;
      }
    }
    return undefined;
  }

  private disconnect(deviceId: string): void {
    const session = this.sessionFor(deviceId);
    try {
      session?.peer.close();
    } catch {
      session?.socket.destroy();
    }
    this.removeDevice(deviceId);
    this.onChange();
  }

  private removeDevice(deviceId: string): void {
    this.pending.splice(0, this.pending.length, ...this.pending.filter(item => item.deviceId !== deviceId));
    this.connected.splice(0, this.connected.length, ...this.connected.filter(item => item.deviceId !== deviceId));
  }

  private rotateIfExpired(): void {
    if (!this.challenge || Date.now() <= this.challenge.expiresAtEpochMs) {
      return;
    }
    this.challenge = createPairingChallenge(Date.now());
    this.onChange();
  }
}

export function privateAddresses(): string[] {
  const found: string[] = [];
  const interfaces = networkInterfaces();
  Object.values(interfaces).forEach(entries => {
    entries?.forEach(entry => {
      if (entry.family === 'IPv4' && !entry.internal && isPrivate(entry.address)) {
        found.push(entry.address);
      }
    });
  });
  return found;
}

function listenOnFreePort(server: ReturnType<typeof createTlsServer>, preferredPort: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const tryPort = (port: number) => {
      const onError = (error: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        if (error.code === 'EADDRINUSE' && port < preferredPort + 20) {
          tryPort(port + 1);
          return;
        }
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '0.0.0.0');
    };
    tryPort(preferredPort);
  });
}

function isPrivate(address: string): boolean {
  if (address.startsWith('10.') || address.startsWith('192.168.') || address.startsWith('169.254.')) {
    return true;
  }
  const parts = address.split('.').map(Number);
  return parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31;
}

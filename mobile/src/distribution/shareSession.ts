import { buildLsbFiles } from '../core/lsb';
import { isReadyForStudent, type ContentSummary } from '../core/models';
import { bytesFromBase64, sha256Bytes } from '../core/sha256';
import type { ContentRepository } from '../storage/contentRepository';
import {
  distributionAvailable,
  onDistribution,
  peerOutput,
  readPackageChunk,
  requestLocalPermissions,
  requireDistribution,
  writePackage,
  type DirectLinkResult,
  type SocketEvent,
} from './androidLink';
import { zipStore } from './content/lsbZip';
import { storyResource } from './protocol/catalog';
import { MAX_CLIENTS, PROTOCOL_VERSION } from './protocol/constants';
import { encodeQrPayload } from './protocol/discovery';
import type { CatalogResource } from './protocol/messages';
import { createPairingChallenge, type PairingChallenge } from './protocol/pairing';
import { ServerPeer } from './protocol/peer';
import { loadDeviceId, TrustedDeviceStore } from './stores';
import type { FileBackend } from '../storage/fileBackend';

export type SharePhase = 'off' | 'starting' | 'available' | 'error';

export type ShareSnapshot = {
  phase: SharePhase;
  message: string;
  pairingCode: string;
  expiresAtEpochMs: number;
  fingerprint: string;
  port: number;
  addresses: string[];
  qrPng: string;
  linkMode: string;
  linkDetail: string;
  stories: Array<{ id: string; title: string; selected: boolean; hasAudio: boolean }>;
  pending: Array<{ deviceId: string; deviceName: string }>;
  connected: Array<{ deviceId: string; deviceName: string }>;
  trusted: Array<{ deviceId: string; name: string; revoked: boolean }>;
  transfers: Array<{ transferId: string; title: string; sent: number; total: number; status: string }>;
};

type Packed = { path: string; sha256: string; size: number; resource: CatalogResource };

const empty: ShareSnapshot = {
  phase: 'off',
  message: 'O servidor está desligado. Nada é partilhado até o activar.',
  pairingCode: '',
  expiresAtEpochMs: 0,
  fingerprint: '',
  port: 0,
  addresses: [],
  qrPng: '',
  linkMode: 'off',
  linkDetail: '',
  stories: [],
  pending: [],
  connected: [],
  trusted: [],
  transfers: [],
};

export class ShareSession {
  private snapshot: ShareSnapshot = empty;
  private readonly listeners = new Set<() => void>();
  private readonly peers = new Map<string, ServerPeer>();
  private readonly packed = new Map<string, Packed>();
  private selected = new Set<string>();
  private challenge: PairingChallenge | null = null;
  private directCredentials: { ssid?: string; passphrase?: string } = {};
  private deviceId = '';
  private deviceName = 'Tablet';
  private stopEvents: Array<() => void> = [];
  private titles = new Map<string, string>();

  constructor(
    private readonly repository: ContentRepository,
    private readonly files: FileBackend,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ShareSnapshot => this.snapshot;

  async load(): Promise<void> {
    if (!distributionAvailable()) {
      this.publish({ ...empty, phase: 'error', message: 'A distribuição entre tablets não está neste APK.' });
      return;
    }
    this.deviceName = await requireDistribution().deviceLabel();
    this.deviceId = await loadDeviceId(this.files);
    const summaries = await this.repository.listSummaries();
    const trusted = await new TrustedDeviceStore(this.files).list();
    this.publish({
      ...empty,
      stories: summaries.map(item => this.row(item)),
      trusted: trusted.map(item => ({ deviceId: item.deviceId, name: item.name, revoked: item.revoked })),
    });
  }

  toggle(id: string): void {
    if (this.snapshot.phase === 'available' || this.snapshot.phase === 'starting') {
      return;
    }
    if (this.selected.has(id)) {
      this.selected.delete(id);
    } else {
      this.selected.add(id);
    }
    this.publish({
      ...this.snapshot,
      stories: this.snapshot.stories.map(item => ({ ...item, selected: this.selected.has(item.id) })),
    });
  }

  async start(direct: boolean): Promise<void> {
    if (!distributionAvailable()) {
      return;
    }
    const chosen = this.snapshot.stories.filter(item => item.selected && item.hasAudio);
    if (chosen.length === 0) {
      this.publish({ ...this.snapshot, phase: 'error', message: 'Escolha pelo menos uma história com narração.' });
      return;
    }
    this.directCredentials = {};
    this.publish({ ...this.snapshot, phase: 'starting', message: 'A preparar as histórias e a abrir o servidor…' });
    try {
      await requestLocalPermissions();
      await this.pack(chosen.map(item => item.id));
      const started = await requireDistribution().startServer();
      const challenge = createPairingChallenge(Date.now());
      this.challenge = challenge;
      this.deviceId = await loadDeviceId(this.files);
      this.listen();
      let linkMode = 'lan';
      let linkDetail = 'Os tablets têm de estar na mesma rede Wi-Fi. A internet não é necessária.';
      let addresses = started.addresses ?? [];
      let ssid: string | undefined;
      let passphrase: string | undefined;
      if (direct) {
        const linked = await this.openDirect();
        linkMode = linked.mode === 'hotspot' || linked.mode === 'direct' ? linked.mode : 'lan';
        linkDetail = linked.message;
        ssid = linked.ssid ?? undefined;
        passphrase = linked.passphrase ?? undefined;
        this.directCredentials = ssid && passphrase ? { ssid, passphrase } : {};
        if (linked.address) {
          addresses = [linked.address, ...addresses.filter(item => item !== linked.address)];
        } else {
          const refreshed = await requireDistribution().localAddresses();
          if (refreshed.length > 0) {
            addresses = refreshed;
          }
        }
      }
      await requireDistribution().advertise(this.deviceName, started.port, this.deviceId, started.fingerprint);
      const qrPayload = encodeQrPayload({
        v: PROTOCOL_VERSION,
        name: this.deviceName,
        host: addresses[0] ?? '',
        port: started.port,
        deviceId: this.deviceId,
        code: challenge.code,
        fingerprint: started.fingerprint,
        expiresAtEpochMs: challenge.expiresAtEpochMs,
        ...(ssid && passphrase ? { ssid, passphrase } : {}),
      });
      let qrPng = '';
      try {
        qrPng = await requireDistribution().qrPng(qrPayload);
      } catch {
        qrPng = '';
      }
      this.publish({
        ...this.snapshot,
        phase: 'available',
        message: 'Disponível para ligação. Autorize cada tablet antes de enviar histórias.',
        pairingCode: challenge.code,
        expiresAtEpochMs: challenge.expiresAtEpochMs,
        fingerprint: started.fingerprint,
        port: started.port,
        addresses,
        qrPng,
        linkMode,
        linkDetail,
      });
    } catch (error) {
      this.publish({ ...this.snapshot, phase: 'error', message: messageOf(error) });
    }
  }

  async refreshCode(): Promise<void> {
    this.challenge = createPairingChallenge(Date.now());
    this.publish({
      ...this.snapshot,
      pairingCode: this.challenge.code,
      expiresAtEpochMs: this.challenge.expiresAtEpochMs,
      message: 'Código novo. Os tablets ainda não ligados precisam deste código.',
    });
    await this.refreshQr();
  }

  async approve(deviceId: string): Promise<void> {
    for (const peer of this.peers.values()) {
      await peer.approve(deviceId);
    }
    this.snapshot = {
      ...this.snapshot,
      pending: this.snapshot.pending.filter(item => item.deviceId !== deviceId),
    };
    await this.reloadTrusted();
    this.publish({ ...this.snapshot, message: 'Dispositivo autorizado.' });
  }

  reject(deviceId: string): void {
    this.peers.forEach(peer => peer.reject(deviceId));
    this.publish({
      ...this.snapshot,
      pending: this.snapshot.pending.filter(item => item.deviceId !== deviceId),
      message: 'Ligação recusada.',
    });
  }

  async revoke(deviceId: string): Promise<void> {
    await new TrustedDeviceStore(this.files).revoke(deviceId);
    await this.dropDevice(deviceId);
    await this.reloadTrusted();
    this.publish({
      ...this.snapshot,
      pending: this.snapshot.pending.filter(item => item.deviceId !== deviceId),
      connected: this.snapshot.connected.filter(item => item.deviceId !== deviceId),
      message: 'Autorização revogada. Esse tablet tem de emparelhar outra vez.',
    });
  }

  async disconnect(deviceId: string): Promise<void> {
    await this.dropDevice(deviceId);
    this.publish({
      ...this.snapshot,
      pending: this.snapshot.pending.filter(item => item.deviceId !== deviceId),
      connected: this.snapshot.connected.filter(item => item.deviceId !== deviceId),
      message: 'Ligação terminada.',
    });
  }

  async requireNewPairing(): Promise<void> {
    await new TrustedDeviceStore(this.files).revokeAll();
    const ids = [...this.peers.keys()];
    this.peers.forEach(peer => peer.close());
    this.peers.clear();
    if (distributionAvailable()) {
      await Promise.all(ids.map(id => requireDistribution().close(id).catch(() => undefined)));
    }
    await this.refreshCode();
    await this.reloadTrusted();
    this.publish({
      ...this.snapshot,
      pending: [],
      connected: [],
      message: 'Todos os tablets conhecidos têm de emparelhar outra vez.',
    });
  }

  cancelTransfer(transferId: string): void {
    this.peers.forEach(peer => peer.cancelActive('O professor interrompeu a transferência.', transferId));
    this.publish({
      ...this.snapshot,
      transfers: this.snapshot.transfers.map(item =>
        item.transferId === transferId ? { ...item, status: 'Transferência interrompida.' } : item,
      ),
      message: 'Transferência interrompida.',
    });
  }

  async stop(): Promise<void> {
    this.stopEvents.forEach(stop => stop());
    this.stopEvents = [];
    this.peers.forEach(peer => peer.close());
    this.peers.clear();
    if (distributionAvailable()) {
      await requireDistribution().stopServer().catch(() => undefined);
    }
    for (const item of this.packed.values()) {
      await this.files.deletePath(item.path).catch(() => undefined);
    }
    this.packed.clear();
    this.publish({
      ...this.snapshot,
      phase: 'off',
      message: 'Sessão terminada. O servidor não fica ligado em segundo plano.',
      pairingCode: '',
      fingerprint: '',
      port: 0,
      qrPng: '',
      pending: [],
      connected: [],
      transfers: [],
      linkMode: 'off',
    });
    this.directCredentials = {};
  }

  private listen(): void {
    this.stopEvents.push(
      onDistribution('lsb-open', event => {
        if (event.role === 'server') {
          void this.accept(event);
        }
      }),
      onDistribution('lsb-data', event => {
        const peer = event.connectionId ? this.peers.get(event.connectionId) : undefined;
        if (!peer || !event.data || !event.connectionId) {
          return;
        }
        void peer.pushBytes(bytesFromBase64(event.data)).finally(() => {
          void requireDistribution().releaseRead(event.connectionId).catch(() => undefined);
        });
      }),
      onDistribution('lsb-close', event => {
        if (!event.connectionId) {
          return;
        }
        const peer = this.peers.get(event.connectionId);
        const deviceId = peer?.remoteDeviceId();
        this.peers.delete(event.connectionId);
        if (!deviceId) {
          return;
        }
        this.publish({
          ...this.snapshot,
          pending: this.snapshot.pending.filter(item => item.deviceId !== deviceId),
          connected: this.snapshot.connected.filter(item => item.deviceId !== deviceId),
          message: 'A ligação terminou.',
        });
      }),
    );
  }

  private async accept(event: SocketEvent): Promise<void> {
    if (!event.connectionId || this.peers.has(event.connectionId)) {
      return;
    }
    if (this.peers.size >= MAX_CLIENTS) {
      await requireDistribution().close(event.connectionId);
      return;
    }
    const trust = new TrustedDeviceStore(this.files);
    const peer = new ServerPeer(
      {
        deviceId: this.deviceId,
        deviceName: this.deviceName,
        fingerprint: this.snapshot.fingerprint,
        now: () => Date.now(),
        pairingCode: () => this.challenge?.code ?? '',
        pairingExpiresAt: () => this.challenge?.expiresAtEpochMs ?? 0,
        trustedTokenHash: deviceId => trust.hashFor(deviceId),
        rememberTrusted: (deviceId, name, token) => trust.remember(deviceId, name, token),
        catalog: () => Array.from(this.packed.values()).map(item => item.resource),
        openResource: (_type, id) => {
          const item = this.packed.get(id);
          if (!item) {
            return null;
          }
          return {
            sizeBytes: item.size,
            sha256: item.sha256,
            read: (offset, length) => readPackageChunk(item.path, offset, length),
          };
        },
        onPending: device => {
          this.publish({
            ...this.snapshot,
            pending: [...this.snapshot.pending.filter(item => item.deviceId !== device.deviceId), device],
            message: 'A aguardar autorização.',
          });
        },
        onAuthorized: device => {
          this.publish({
            ...this.snapshot,
            pending: this.snapshot.pending.filter(item => item.deviceId !== device.deviceId),
            connected: [...this.snapshot.connected.filter(item => item.deviceId !== device.deviceId), device],
            message: 'Dispositivo ligado.',
          });
          void this.reloadTrusted();
        },
        onProgress: event => {
          this.publish({
            ...this.snapshot,
            transfers: upsertTransfer(this.snapshot.transfers, {
              transferId: event.transferId,
              title: this.titles.get(event.id) ?? 'História',
              sent: event.sent,
              total: event.total,
              status: 'Transferência em curso.',
            }),
          });
        },
        onTransferFinished: event => {
          this.publish({
            ...this.snapshot,
            transfers: upsertTransfer(this.snapshot.transfers, {
              transferId: event.transferId,
              title: this.titles.get(event.id) ?? 'História',
              sent: event.ok ? this.packed.get(event.id)?.size ?? 0 : 0,
              total: this.packed.get(event.id)?.size ?? 0,
              status: event.ok ? 'Transferência concluída.' : event.message,
            }),
            message: event.ok ? 'Transferência concluída.' : event.message,
          });
        },
      },
      peerOutput(event.connectionId),
    );
    this.peers.set(event.connectionId, peer);
    await requireDistribution().arm(event.connectionId);
  }

  private async pack(ids: string[]): Promise<void> {
    this.packed.clear();
    for (const id of ids) {
      const content = await this.repository.get(id);
      const audioBase64 = await this.repository.readAudioBase64(id);
      if (!content || !audioBase64) {
        throw new Error(`A história «${id}» não tem narração para partilhar.`);
      }
      const packed = zipStore(buildLsbFiles(content, bytesFromBase64(audioBase64), 'android'));
      const path = `distribution/packages/${id}.lsb`;
      await writePackage(path, packed);
      const sha256 = sha256Bytes(packed);
      this.titles.set(id, content.title);
      this.packed.set(id, {
        path,
        sha256,
        size: packed.length,
        resource: storyResource({
          id: content.id,
          title: content.title,
          createdAtEpochMs: content.createdAtEpochMs,
          updatedAtEpochMs: content.updatedAtEpochMs,
          sizeBytes: packed.length,
          sha256,
          syncStatus: content.syncStatus,
          published: isReadyForStudent(content),
          durationMs: content.durationMs,
        }),
      });
    }
  }

  private async openDirect(): Promise<DirectLinkResult> {
    const hotspot = await requireDistribution().startHotspot();
    if (hotspot.mode === 'hotspot' && hotspot.ssid && hotspot.passphrase) {
      await this.waitForAddress();
      return hotspot;
    }
    const direct = await requireDistribution().startDirect();
    if (direct.mode === 'direct' && direct.passphrase) {
      await this.waitForAddress();
      return direct;
    }
    return {
      mode: 'lan',
      message: `${hotspot.message} ${direct.message} Use a mesma rede Wi-Fi nos dois tablets.`,
    };
  }

  private async waitForAddress(): Promise<void> {
    await new Promise<void>(resolve => {
      setTimeout(() => resolve(), 1200);
    });
  }

  private async refreshQr(): Promise<void> {
    if (!this.snapshot.fingerprint || !this.challenge) {
      return;
    }
    const payload = encodeQrPayload({
      v: PROTOCOL_VERSION,
      name: this.deviceName,
      host: this.snapshot.addresses[0] ?? '',
      port: this.snapshot.port,
      deviceId: this.deviceId,
      code: this.challenge.code,
      fingerprint: this.snapshot.fingerprint,
      expiresAtEpochMs: this.challenge.expiresAtEpochMs,
      ...(this.directCredentials.ssid && this.directCredentials.passphrase
        ? { ssid: this.directCredentials.ssid, passphrase: this.directCredentials.passphrase }
        : {}),
    });
    try {
      const qrPng = await requireDistribution().qrPng(payload);
      this.publish({ ...this.snapshot, qrPng });
    } catch {
      // The pairing code remains usable when the QR cannot be drawn.
    }
  }

  private async dropDevice(deviceId: string): Promise<void> {
    const closing: string[] = [];
    this.peers.forEach((peer, id) => {
      if (peer.remoteDeviceId() === deviceId) {
        peer.close();
        closing.push(id);
      }
    });
    closing.forEach(id => this.peers.delete(id));
    if (distributionAvailable()) {
      await Promise.all(closing.map(id => requireDistribution().close(id).catch(() => undefined)));
    }
  }

  private async reloadTrusted(): Promise<void> {
    const trusted = await new TrustedDeviceStore(this.files).list();
    this.snapshot = {
      ...this.snapshot,
      trusted: trusted.map(item => ({ deviceId: item.deviceId, name: item.name, revoked: item.revoked })),
    };
  }

  private row(item: ContentSummary): ShareSnapshot['stories'][number] {
    return {
      id: item.id,
      title: item.title || 'Sem título',
      selected: this.selected.has(item.id),
      hasAudio: Boolean(item.audioRelativePath),
    };
  }

  private publish(next: ShareSnapshot): void {
    this.snapshot = next;
    this.listeners.forEach(listener => listener());
  }
}

function upsertTransfer(items: ShareSnapshot['transfers'], next: ShareSnapshot['transfers'][number]): ShareSnapshot['transfers'] {
  return [next, ...items.filter(item => item.transferId !== next.transferId)].slice(0, 12);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Não foi possível iniciar a distribuição.';
}

import { StreamingSha256 } from '../core/sha256';
import { bytesFromBase64 } from '../core/sha256';
import { unzipWhitelistedFile } from '../native/bridge';
import type { ContentRepository } from '../storage/contentRepository';
import type { FileBackend } from '../storage/fileBackend';
import {
  distributionAvailable,
  onDistribution,
  onFound,
  peerOutput,
  readPackageChunk,
  requestLocalPermissions,
  requireDistribution,
  writePackageChunk,
  type FoundEvent,
} from './androidLink';
import { classifyCatalog, type ClassifiedResource } from './protocol/catalog';
import { manualEndpoint, parseQrPayload, serverFromDiscovery, type DiscoveredServer } from './protocol/discovery';
import { ClientPeer } from './protocol/peer';
import { loadDeviceId, ReceivedIndex, ServerTokenStore } from './stores';

export type ReceivePhase =
  | 'idle'
  | 'searching'
  | 'connecting'
  | 'awaiting-approval'
  | 'ready'
  | 'transferring'
  | 'done'
  | 'interrupted'
  | 'error';

export type ReceiveSnapshot = {
  phase: ReceivePhase;
  message: string;
  servers: DiscoveredServer[];
  host: string;
  port: string;
  code: string;
  fingerprint: string;
  resources: ClassifiedResource[];
  selected: string[];
  progress: Array<{ id: string; title: string; received: number; total: number; status: string }>;
};

const empty: ReceiveSnapshot = {
  phase: 'idle',
  message: 'Procure o tablet do professor ou introduza o endereço mostrado no ecrã dele.',
  servers: [],
  host: '',
  port: '',
  code: '',
  fingerprint: '',
  resources: [],
  selected: [],
  progress: [],
};

export class ReceiveSession {
  private snapshot: ReceiveSnapshot = empty;
  private readonly listeners = new Set<() => void>();
  private client: ClientPeer | null = null;
  private connectionId = '';
  private deviceId = '';
  private deviceName = 'Tablet';
  private server: DiscoveredServer | null = null;
  private stopEvents: Array<() => void> = [];
  private partial: { id: string; path: string; offset: number } | null = null;

  constructor(
    private readonly repository: ContentRepository,
    private readonly files: FileBackend,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ReceiveSnapshot => this.snapshot;

  setField(field: 'host' | 'port' | 'code' | 'fingerprint', value: string): void {
    this.publish({ ...this.snapshot, [field]: value });
  }

  async prepare(): Promise<void> {
    if (!distributionAvailable()) {
      this.publish({ ...empty, phase: 'error', message: 'A recepção de histórias não está neste APK.' });
      return;
    }
    this.deviceId = await loadDeviceId(this.files);
    this.deviceName = await requireDistribution().deviceLabel();
  }

  async search(): Promise<void> {
    if (!distributionAvailable()) {
      return;
    }
    this.publish({ ...this.snapshot, phase: 'searching', message: 'A procurar servidores Ler sem Barreiras nesta rede…', servers: [] });
    await requestLocalPermissions();
    this.stopEvents.forEach(stop => stop());
    this.stopEvents = [
      onFound(event => {
        const found = serverFromFound(event);
        if (!found) {
          return;
        }
        const servers = [...this.snapshot.servers.filter(item => item.deviceId !== found.deviceId), found];
        this.publish({ ...this.snapshot, servers, phase: 'searching', message: 'Servidor encontrado.' });
      }),
    ];
    await requireDistribution().discover();
  }

  async connectDiscovered(server: DiscoveredServer): Promise<void> {
    this.publish({
      ...this.snapshot,
      host: server.host,
      port: String(server.port),
      fingerprint: server.fingerprint,
    });
    await this.connect(server, this.snapshot.code);
  }

  async connectManual(): Promise<void> {
    const server = manualEndpoint(this.snapshot.host, this.snapshot.port, this.snapshot.fingerprint);
    if (!server) {
      this.publish({ ...this.snapshot, phase: 'error', message: 'Endereço, porta ou identidade incompletos.' });
      return;
    }
    await this.connect(server, this.snapshot.code);
  }

  async connectQr(raw: string): Promise<void> {
    const payload = parseQrPayload(raw);
    if (!payload) {
      this.publish({ ...this.snapshot, phase: 'error', message: 'O código não é um emparelhamento do Ler sem Barreiras.' });
      return;
    }
    if (payload.ssid && payload.passphrase) {
      this.publish({ ...this.snapshot, phase: 'connecting', message: 'O Android vai pedir para ligar à rede do professor.' });
      try {
        await requireDistribution().joinWifi(payload.ssid, payload.passphrase);
      } catch (error) {
        this.publish({
          ...this.snapshot,
          phase: 'error',
          message: `${messageOf(error)} Pode ligar a rede nas definições e voltar a tentar.`,
        });
        return;
      }
    }
    const server = serverFromDiscovery(payload.name, payload.host, payload.port, {
      v: '1',
      id: payload.deviceId,
      fp: payload.fingerprint,
    });
    if (!server) {
      this.publish({ ...this.snapshot, phase: 'error', message: 'O código não tem um endereço utilizável.' });
      return;
    }
    this.publish({
      ...this.snapshot,
      host: server.host,
      port: String(server.port),
      code: payload.code,
      fingerprint: server.fingerprint,
    });
    await this.connect(server, payload.code);
  }

  async scan(): Promise<void> {
    try {
      const text = await requireDistribution().scanQr();
      if (!text) {
        return;
      }
      await this.connectQr(text);
    } catch (error) {
      this.publish({ ...this.snapshot, phase: 'error', message: messageOf(error) });
    }
  }

  toggle(id: string): void {
    const selected = new Set(this.snapshot.selected);
    if (selected.has(id)) {
      selected.delete(id);
    } else {
      selected.add(id);
    }
    this.publish({ ...this.snapshot, selected: [...selected] });
  }

  async receive(): Promise<void> {
    const client = this.client;
    if (!client) {
      return;
    }
    const chosen = this.snapshot.resources.filter(item => this.snapshot.selected.includes(item.id));
    if (chosen.length === 0) {
      this.publish({ ...this.snapshot, message: 'Escolha pelo menos uma história.' });
      return;
    }
    this.publish({ ...this.snapshot, phase: 'transferring', message: 'Transferência em curso.' });
    for (const resource of chosen) {
      const path = `distribution/incoming/${resource.id}.lsb.part`;
      const offset = this.partial?.id === resource.id ? this.partial.offset : 0;
      try {
        const sink = {
          size: () => offset,
          write: async (at: number, data: Uint8Array) => {
            await writePackageChunk(path, at, data);
            this.partial = { id: resource.id, path, offset: at + data.length };
            this.publish({
              ...this.snapshot,
              progress: upsert(this.snapshot.progress, {
                id: resource.id,
                title: resource.title,
                received: at + data.length,
                total: resource.sizeBytes,
                status: 'Transferência em curso.',
              }),
            });
          },
        };
        const prime =
          offset > 0
            ? async (hasher: StreamingSha256) => {
                let cursor = 0;
                while (cursor < offset) {
                  const slice = await readPackageChunk(path, cursor, Math.min(48 * 1024, offset - cursor));
                  if (slice.length === 0) {
                    break;
                  }
                  hasher.update(slice);
                  cursor += slice.length;
                }
              }
            : undefined;
        const received = await client.download(resource.id, sink, offset, prime);
        const storedSize = Number(await requireDistribution().fileSize(path));
        if (storedSize !== resource.sizeBytes) {
          throw new Error(
            `O ficheiro guardado tem ${storedSize} bytes e o original tem ${resource.sizeBytes}. Nada foi importado.`,
          );
        }
        const actual = await requireDistribution().sha256File(path);
        if (actual.toLowerCase() !== received.sha256.toLowerCase()) {
          throw new Error('A soma SHA-256 da história recebida não coincide. Nada foi importado.');
        }
        const encoded = await unzipWhitelistedFile(path);
        const imported = await this.repository.importLsbBase64Map(encoded);
        if (!imported.duplicate && resource.published === false) {
          const current = await this.repository.get(imported.content.id);
          if (current) {
            await this.repository.save({ ...current, availableToStudents: false });
          }
        }
        if (!imported.duplicate) {
          await new ReceivedIndex(this.files).remember(resource.id, received.sha256);
        }
        await this.files.deletePath(path);
        this.partial = null;
        this.publish({
          ...this.snapshot,
          progress: upsert(this.snapshot.progress, {
            id: resource.id,
            title: resource.title,
            received: resource.sizeBytes,
            total: resource.sizeBytes,
            status: imported.duplicate ? 'Já estava neste tablet.' : 'Importação concluída.',
          }),
          message: imported.duplicate ? 'Essa história já existia e não foi duplicada.' : 'História importada.',
        });
      } catch (error) {
        const interrupted = error instanceof Error && /interrompid|caiu|fechada/i.test(error.message);
        this.publish({
          ...this.snapshot,
          phase: interrupted ? 'interrupted' : 'error',
          message: interrupted
            ? 'A ligação caiu. As histórias que já estavam no tablet mantêm-se. Pode retomar esta.'
            : messageOf(error),
          progress: upsert(this.snapshot.progress, {
            id: resource.id,
            title: resource.title,
            received: this.partial?.id === resource.id ? this.partial.offset : 0,
            total: resource.sizeBytes,
            status: interrupted ? 'Transferência interrompida.' : messageOf(error),
          }),
        });
        if (!interrupted) {
          await this.files.deletePath(path).catch(() => undefined);
          this.partial = null;
        }
        return;
      }
    }
    await this.reloadCatalog();
    this.publish({ ...this.snapshot, phase: 'done', message: 'Recepção concluída. O Modo Aluno mostra o que estiver publicado.' });
  }

  async stop(): Promise<void> {
    this.stopEvents.forEach(stop => stop());
    this.stopEvents = [];
    this.client?.close();
    this.client = null;
    if (distributionAvailable()) {
      await requireDistribution().stopDiscovery().catch(() => undefined);
      if (this.connectionId) {
        await requireDistribution().close(this.connectionId).catch(() => undefined);
      }
      await requireDistribution().stopLink().catch(() => undefined);
    }
    this.connectionId = '';
    this.publish({ ...this.snapshot, phase: 'idle', message: 'Recepção terminada.' });
  }

  private async connect(server: DiscoveredServer, code: string): Promise<void> {
    if (!code.trim()) {
      this.publish({ ...this.snapshot, phase: 'error', message: 'Falta o código de emparelhamento mostrado pelo professor.' });
      return;
    }
    this.publish({ ...this.snapshot, phase: 'connecting', message: 'A ligar ao tablet do professor…' });
    try {
      await this.prepare();
      const connectionId = await requireDistribution().connect(server.host, server.port, server.fingerprint);
      this.connectionId = connectionId;
      this.server = server;
      const client = new ClientPeer(
        { deviceId: this.deviceId, deviceName: this.deviceName, expectedFingerprint: server.fingerprint },
        peerOutput(connectionId),
      );
      this.client = client;
      this.stopEvents.push(
        onDistribution('lsb-data', event => {
          if (event.connectionId === connectionId && event.data) {
            void client.pushBytes(bytesFromBase64(event.data)).finally(() => {
              void requireDistribution().releaseRead(connectionId).catch(() => undefined);
            });
          }
        }),
        onDistribution('lsb-close', event => {
          if (event.connectionId === connectionId) {
            client.close();
          }
        }),
      );
      await requireDistribution().arm(connectionId);
      await client.hello();
      const saved = await new ServerTokenStore(this.files).tokenFor(server.deviceId, server.fingerprint);
      if (saved) {
        const resumed = await client.resume(saved);
        if (resumed.status === 'authorized') {
          await this.reloadCatalog();
          this.publish({ ...this.snapshot, phase: 'ready', message: 'Tablet reconhecido. Escolha as histórias a receber.' });
          return;
        }
      }
      const first = await client.pair(code.trim());
      if ('status' in first && first.status === 'authorized' && first.sessionToken) {
        await new ServerTokenStore(this.files).remember(server.deviceId, server.fingerprint, server.name, first.sessionToken);
        await this.reloadCatalog();
        this.publish({ ...this.snapshot, phase: 'ready', message: 'Emparelhado. Escolha as histórias a receber.' });
        return;
      }
      if ('status' in first && first.status !== 'authorized') {
        this.publish({ ...this.snapshot, phase: 'error', message: first.message });
        return;
      }
      this.publish({ ...this.snapshot, phase: 'awaiting-approval', message: 'A aguardar autorização do professor.' });
      const decision = await client.waitDecision();
      if (decision.status !== 'authorized' || !decision.sessionToken) {
        this.publish({ ...this.snapshot, phase: 'error', message: decision.message });
        return;
      }
      await new ServerTokenStore(this.files).remember(server.deviceId, server.fingerprint, server.name, decision.sessionToken);
      await this.reloadCatalog();
      this.publish({ ...this.snapshot, phase: 'ready', message: 'Emparelhado. Escolha as histórias a receber.' });
    } catch (error) {
      this.publish({ ...this.snapshot, phase: 'error', message: messageOf(error) });
    }
  }

  private async reloadCatalog(): Promise<void> {
    if (!this.client) {
      return;
    }
    const resources = await this.client.catalog();
    const local = await this.repository.listSummaries();
    const sha = await new ReceivedIndex(this.files).all();
    const classified = classifyCatalog(
      resources,
      local.map(item => ({ id: item.id, title: item.title, updatedAtEpochMs: item.updatedAtEpochMs })),
      sha,
    );
    this.snapshot = {
      ...this.snapshot,
      resources: classified,
      selected: classified.filter(item => item.presence !== 'present').map(item => item.id),
    };
    this.publish(this.snapshot);
  }

  private publish(next: ReceiveSnapshot): void {
    this.snapshot = next;
    this.listeners.forEach(listener => listener());
  }
}

function serverFromFound(event: FoundEvent): DiscoveredServer | null {
  return serverFromDiscovery(event.name, event.host, event.port, {
    v: event.v || '1',
    id: event.deviceId,
    fp: event.fingerprint,
  });
}

function upsert(items: ReceiveSnapshot['progress'], next: ReceiveSnapshot['progress'][number]): ReceiveSnapshot['progress'] {
  return [next, ...items.filter(item => item.id !== next.id)];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'A comunicação falhou.';
}

import { bytesFromBase64 } from '../core/sha256';
import { StreamingSha256 } from '../core/sha256';
import {
  distributionAvailable,
  onDistribution,
  onFound,
  peerOutput,
  readPackageChunk,
  requestLocalPermissions,
  requireDistribution,
  writePackageChunk,
} from './androidLink';
import { manualEndpoint, serverFromDiscovery, type DiscoveredServer } from './protocol/discovery';
import type { AppUpdateManifest } from './protocol/messages';
import { ClientPeer } from './protocol/peer';
import { RESOURCE_APP_UPDATE } from './protocol/constants';
import { loadDeviceId, ServerTokenStore } from './stores';
import { decideUpdate, type InstalledApp, type UpdateDecision } from './updatePolicy';

export type UpdatePhase = 'idle' | 'connecting' | 'awaiting-approval' | 'ready' | 'transferring' | 'ready-to-install' | 'installing' | 'interrupted' | 'error' | 'done';

export type UpdateSnapshot = {
  phase: UpdatePhase;
  message: string;
  host: string;
  port: string;
  code: string;
  fingerprint: string;
  installed: InstalledApp | null;
  offered: AppUpdateManifest | null;
  received: number;
  total: number;
  decision: UpdateDecision | null;
};

const empty: UpdateSnapshot = {
  phase: 'idle',
  message: 'Ligue ao computador do professor para ver se há uma atualização.',
  host: '',
  port: '',
  code: '',
  fingerprint: '',
  installed: null,
  offered: null,
  received: 0,
  total: 0,
  decision: null,
};

const PART = 'distribution/incoming/app-update.apk.part';

export class UpdateSession {
  private snapshot: UpdateSnapshot = empty;
  private readonly listeners = new Set<() => void>();
  private client: ClientPeer | null = null;
  private connectionId = '';
  private deviceId = '';
  private deviceName = 'Tablet';
  private stopEvents: Array<() => void> = [];
  private partialOffset = 0;

  constructor(private readonly files: { readText(path: string): Promise<string | null>; writeText(path: string, text: string): Promise<void>; deletePath(path: string): Promise<void> }) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): UpdateSnapshot => this.snapshot;

  setField(field: 'host' | 'port' | 'code' | 'fingerprint', value: string): void {
    this.publish({ ...this.snapshot, [field]: value });
  }

  async refreshInstallResult(): Promise<void> {
    if (!distributionAvailable()) {
      return;
    }
    const pending = await requireDistribution().consumeInstallResult();
    if (!pending) {
      return;
    }
    const installed = await requireDistribution().installedIdentity();
    this.publish({
      ...this.snapshot,
      installed,
      phase: pending.status === 0 ? 'done' : 'error',
      message: pending.status === 0
        ? `A instalação terminou. Versão actual: ${installed.versionName}.`
        : pending.message || 'A instalação não foi concluída. As histórias não foram apagadas.',
    });
  }

  async prepare(): Promise<void> {
    if (!distributionAvailable()) {
      this.publish({ ...empty, phase: 'error', message: 'A atualização da aplicação não está neste APK.' });
      return;
    }
    this.deviceId = await loadDeviceId(this.files);
    this.deviceName = await requireDistribution().deviceLabel();
    const installed = await requireDistribution().installedIdentity();
    const pending = await requireDistribution().consumeInstallResult();
    const message = pending
      ? pending.status === 0
        ? `A instalação anterior terminou. Versão actual: ${installed.versionName}.`
        : pending.message || 'A instalação anterior não foi concluída.'
      : this.snapshot.message;
    this.publish({ ...this.snapshot, installed, message, phase: pending?.status === 0 ? 'done' : this.snapshot.phase });
  }

  async connectManual(): Promise<void> {
    const endpoint = manualEndpoint(this.snapshot.host, Number(this.snapshot.port), this.snapshot.fingerprint);
    if (!endpoint) {
      this.publish({ ...this.snapshot, phase: 'error', message: 'Endereço, porta ou identidade incompletos.' });
      return;
    }
    await this.connect(endpoint, this.snapshot.code);
  }

  async connectDiscovered(server: DiscoveredServer): Promise<void> {
    await this.connect(server, this.snapshot.code);
  }

  async search(): Promise<void> {
    if (!distributionAvailable()) {
      return;
    }
    await requestLocalPermissions();
    await requireDistribution().discover();
    this.stopEvents.push(
      onFound(found => {
        const server = serverFromDiscovery(found.name, found.host, found.port, { v: found.v || '1', id: found.deviceId, fp: found.fingerprint });
        if (server) {
          void this.connect(server, this.snapshot.code);
        }
      }),
    );
  }

  async download(): Promise<void> {
    const client = this.client;
    const offered = this.snapshot.offered;
    const installed = this.snapshot.installed;
    if (!client || !offered || !installed) {
      return;
    }
    const facts = await requireDistribution().deviceFacts();
    const preview = decideUpdate(installed, offered, { sdk: facts.sdk, abis: facts.abis, freeBytes: facts.freeBytes }, offered.sha256, 'download');
    if (!preview.ok && preview.code !== 'integrity') {
      this.publish({ ...this.snapshot, phase: 'error', decision: preview, message: preview.message });
      return;
    }
    this.publish({ ...this.snapshot, phase: 'transferring', message: 'Transferência da atualização em curso.', total: offered.sizeBytes });
    try {
      const received = await client.download(
        `app-${offered.versionCode}`,
        {
          size: () => this.partialOffset,
          write: async (at, data) => {
            await writePackageChunk(PART, at, data);
            this.partialOffset = at + data.length;
            this.publish({ ...this.snapshot, received: this.partialOffset, total: offered.sizeBytes, phase: 'transferring' });
          },
        },
        this.partialOffset,
        this.partialOffset > 0
          ? async (hasher: StreamingSha256) => {
              let cursor = 0;
              while (cursor < this.partialOffset) {
                const slice = await readPackageChunk(PART, cursor, Math.min(48 * 1024, this.partialOffset - cursor));
                if (slice.length === 0) {
                  break;
                }
                hasher.update(slice);
                cursor += slice.length;
              }
            }
          : undefined,
        RESOURCE_APP_UPDATE,
      );
      const stored = Number(await requireDistribution().fileSize(PART));
      if (stored !== offered.sizeBytes) {
        throw new Error(`O ficheiro guardado tem ${stored} bytes e a atualização tem ${offered.sizeBytes}.`);
      }
      const actual = await requireDistribution().sha256File(PART);
      const inspected = await requireDistribution().inspectApk(PART);
      const confirmed: AppUpdateManifest = {
        ...offered,
        applicationId: inspected.applicationId,
        versionCode: Number(inspected.versionCode),
        versionName: inspected.versionName,
        signatureSha256: inspected.signatureSha256,
        minSdk: Number(inspected.minSdk),
        abis: inspected.abis ?? offered.abis,
        sha256: actual,
        sizeBytes: stored,
      };
      const fresh = await requireDistribution().deviceFacts();
      const decision = decideUpdate(installed, confirmed, { sdk: fresh.sdk, abis: fresh.abis, freeBytes: fresh.freeBytes }, actual, 'install');
      if (!decision.ok) {
        await this.files.deletePath(PART).catch(() => undefined);
        this.partialOffset = 0;
        this.publish({ ...this.snapshot, phase: 'error', decision, offered: confirmed, message: decision.message, received: 0 });
        return;
      }
      if (received.sha256.toLowerCase() !== actual.toLowerCase()) {
        throw new Error('A soma SHA-256 da atualização não coincide. Nada foi instalado.');
      }
      this.publish({
        ...this.snapshot,
        phase: 'ready-to-install',
        offered: confirmed,
        decision,
        message: 'A atualização foi recebida e verificada. A instalação pede a confirmação do Android.',
      });
    } catch (error) {
      const interrupted = error instanceof Error && /interrompid|caiu|fechada/i.test(error.message);
      this.publish({
        ...this.snapshot,
        phase: interrupted ? 'interrupted' : 'error',
        message: error instanceof Error ? error.message : 'A atualização falhou.',
      });
      if (!interrupted) {
        await this.files.deletePath(PART).catch(() => undefined);
        this.partialOffset = 0;
      }
    }
  }

  async install(): Promise<void> {
    if (!(await requireDistribution().canInstallPackages())) {
      await requireDistribution().openInstallSettings();
      this.publish({ ...this.snapshot, phase: 'ready-to-install', message: 'Autorize esta aplicação a pedir instalações e volte a carregar em Instalar.' });
      return;
    }
    this.publish({ ...this.snapshot, phase: 'installing', message: 'O Android vai pedir confirmação para instalar.' });
    await requireDistribution().installApk(PART);
  }

  async exportCopy(): Promise<void> {
    const count = await requireDistribution().exportLibraryCopy();
    this.publish({ ...this.snapshot, message: `Foram guardados ${count} ficheiros em Transferências/LerSemBarreiras. A aplicação instalada não foi removida.` });
  }

  async cancel(): Promise<void> {
    this.client?.close();
    await this.files.deletePath(PART).catch(() => undefined);
    this.partialOffset = 0;
    this.publish({ ...this.snapshot, phase: 'ready', received: 0, message: 'A transferência foi cancelada. O ficheiro temporário foi apagado.' });
  }

  async stop(): Promise<void> {
    this.stopEvents.forEach(stop => stop());
    this.stopEvents = [];
    this.client?.close();
    this.client = null;
    if (this.connectionId && distributionAvailable()) {
      await requireDistribution().close(this.connectionId).catch(() => undefined);
    }
    this.connectionId = '';
  }

  private async connect(server: DiscoveredServer, code: string): Promise<void> {
    try {
      await this.prepare();
      const connectionId = await requireDistribution().connect(server.host, server.port, server.fingerprint);
      this.connectionId = connectionId;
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
          await this.loadOffer();
          return;
        }
      }
      if (!code.trim()) {
        this.publish({ ...this.snapshot, phase: 'error', message: 'Falta o código de emparelhamento mostrado pelo professor.' });
        return;
      }
      const first = await client.pair(code.trim());
      if ('status' in first && first.status === 'authorized' && first.sessionToken) {
        await new ServerTokenStore(this.files).remember(server.deviceId, server.fingerprint, server.name, first.sessionToken);
        await this.loadOffer();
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
      await this.loadOffer();
    } catch (error) {
      this.publish({ ...this.snapshot, phase: 'error', message: error instanceof Error ? error.message : 'A ligação falhou.' });
    }
  }

  private async loadOffer(): Promise<void> {
    const resources = await this.client?.catalog();
    const offered = resources?.find(item => item.type === RESOURCE_APP_UPDATE)?.update ?? null;
    this.publish({
      ...this.snapshot,
      phase: 'ready',
      offered,
      message: offered
        ? `Há a versão ${offered.versionName}. A transferência só começa quando a pedir.`
        : 'O servidor não tem uma atualização para este tablet.',
    });
  }

  private publish(next: UpdateSnapshot): void {
    this.snapshot = next;
    this.listeners.forEach(listener => listener());
  }
}

import { sha256Utf8 } from '../core/sha256';
import { randomUuid } from '../core/uuid';
import type { FileBackend } from '../storage/fileBackend';

const DEVICE_PATH = 'distribution/device.json';
const TRUST_PATH = 'distribution/trusted.json';
const RECEIVED_PATH = 'distribution/received-sha.json';
const TOKENS_PATH = 'distribution/server-tokens.json';

export type TrustedRecord = {
  deviceId: string;
  name: string;
  tokenSha256: string;
  authorizedAtEpochMs: number;
  revoked: boolean;
};

type TrustFile = { devices: TrustedRecord[] };
type ReceivedFile = { shaById: Record<string, string> };
type TokenFile = { servers: Record<string, { token: string; fingerprint: string; name: string }> };

export async function loadDeviceId(files: FileBackend): Promise<string> {
  const raw = await files.readText(DEVICE_PATH);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { deviceId?: string };
      if (parsed.deviceId && parsed.deviceId.length > 8) {
        return parsed.deviceId;
      }
    } catch {
      // A damaged identity file is replaced below.
    }
  }
  const deviceId = randomUuid();
  await files.writeText(DEVICE_PATH, `${JSON.stringify({ deviceId }, null, 2)}\n`);
  return deviceId;
}

export class TrustedDeviceStore {
  constructor(private readonly files: FileBackend) {}

  async list(): Promise<TrustedRecord[]> {
    return (await this.read()).devices;
  }

  async hashFor(deviceId: string): Promise<string | null> {
    const found = (await this.read()).devices.find(item => item.deviceId === deviceId && !item.revoked);
    return found?.tokenSha256 ?? null;
  }

  async remember(deviceId: string, name: string, token: string): Promise<void> {
    const file = await this.read();
    const next: TrustedRecord = {
      deviceId,
      name,
      tokenSha256: sha256Utf8(token),
      authorizedAtEpochMs: Date.now(),
      revoked: false,
    };
    file.devices = [next, ...file.devices.filter(item => item.deviceId !== deviceId)];
    await this.write(file);
  }

  async revoke(deviceId: string): Promise<void> {
    const file = await this.read();
    file.devices = file.devices.map(item => (item.deviceId === deviceId ? { ...item, revoked: true } : item));
    await this.write(file);
  }

  async revokeAll(): Promise<void> {
    const file = await this.read();
    file.devices = file.devices.map(item => ({ ...item, revoked: true }));
    await this.write(file);
  }

  private async read(): Promise<TrustFile> {
    const raw = await this.files.readText(TRUST_PATH);
    if (!raw) {
      return { devices: [] };
    }
    try {
      const parsed = JSON.parse(raw) as TrustFile;
      return { devices: Array.isArray(parsed.devices) ? parsed.devices : [] };
    } catch {
      return { devices: [] };
    }
  }

  private async write(file: TrustFile): Promise<void> {
    await this.files.writeText(TRUST_PATH, `${JSON.stringify(file, null, 2)}\n`);
  }
}

export class ReceivedIndex {
  constructor(private readonly files: FileBackend) {}

  async all(): Promise<Record<string, string>> {
    const raw = await this.files.readText(RECEIVED_PATH);
    if (!raw) {
      return {};
    }
    try {
      const parsed = JSON.parse(raw) as ReceivedFile;
      return parsed.shaById ?? {};
    } catch {
      return {};
    }
  }

  async remember(contentId: string, sha256: string): Promise<void> {
    const shaById = await this.all();
    shaById[contentId] = sha256.toLowerCase();
    await this.files.writeText(RECEIVED_PATH, `${JSON.stringify({ shaById }, null, 2)}\n`);
  }
}

export class ServerTokenStore {
  constructor(private readonly files: FileBackend) {}

  async tokenFor(serverId: string, fingerprint: string): Promise<string | null> {
    const file = await this.read();
    const saved = file.servers[serverId];
    if (!saved || saved.fingerprint.toLowerCase() !== fingerprint.toLowerCase()) {
      return null;
    }
    return saved.token;
  }

  async remember(serverId: string, fingerprint: string, name: string, token: string): Promise<void> {
    const file = await this.read();
    file.servers[serverId] = { token, fingerprint: fingerprint.toLowerCase(), name };
    await this.write(file);
  }

  private async read(): Promise<TokenFile> {
    const raw = await this.files.readText(TOKENS_PATH);
    if (!raw) {
      return { servers: {} };
    }
    try {
      const parsed = JSON.parse(raw) as TokenFile;
      return { servers: parsed.servers ?? {} };
    } catch {
      return { servers: {} };
    }
  }

  private async write(file: TokenFile): Promise<void> {
    await this.files.writeText(TOKENS_PATH, `${JSON.stringify(file, null, 2)}\n`);
  }
}

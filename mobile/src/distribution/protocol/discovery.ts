import { NSD_SERVICE_TYPE, PROTOCOL_VERSION } from './constants';
import { fingerprintsMatch } from './pairing';

export type DiscoveredServer = {
  name: string;
  host: string;
  port: number;
  deviceId: string;
  fingerprint: string;
  protocol: number;
};

export type QrJoinPayload = {
  v: number;
  name: string;
  host: string;
  port: number;
  deviceId: string;
  code: string;
  fingerprint: string;
  expiresAtEpochMs: number;
  ssid?: string;
  passphrase?: string;
};

export function serviceType(): string {
  return NSD_SERVICE_TYPE;
}

export function advertisementTxt(deviceId: string, fingerprint: string): Record<string, string> {
  return {
    v: String(PROTOCOL_VERSION),
    id: deviceId,
    fp: fingerprint.toLowerCase(),
  };
}

export function serverFromDiscovery(
  name: string,
  host: string,
  port: number,
  txt: Record<string, string | undefined>,
): DiscoveredServer | null {
  const deviceId = txt.id?.trim() ?? '';
  const fingerprint = (txt.fp ?? '').trim().toLowerCase();
  const protocol = Number(txt.v ?? '0');
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return null;
  }
  if (!deviceId || fingerprint.length < 32 || protocol !== PROTOCOL_VERSION) {
    return null;
  }
  return { name: name || 'Ler sem Barreiras', host, port, deviceId, fingerprint, protocol };
}

export function manualEndpoint(host: string, portText: string, fingerprint: string, deviceId = 'manual'): DiscoveredServer | null {
  const port = Number(portText.trim());
  return serverFromDiscovery('Manual', host.trim(), port, {
    v: String(PROTOCOL_VERSION),
    id: deviceId,
    fp: fingerprint.trim(),
  });
}

export function encodeQrPayload(payload: QrJoinPayload): string {
  return JSON.stringify({
    v: payload.v,
    n: payload.name,
    h: payload.host,
    p: payload.port,
    d: payload.deviceId,
    c: payload.code,
    f: payload.fingerprint.toLowerCase(),
    e: payload.expiresAtEpochMs,
    ...(payload.ssid ? { s: payload.ssid } : {}),
    ...(payload.passphrase ? { w: payload.passphrase } : {}),
  });
}

export function parseQrPayload(raw: string): QrJoinPayload | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const port = Number(parsed.p);
    const fingerprint = String(parsed.f ?? '');
    const host = String(parsed.h ?? '').trim();
    const code = String(parsed.c ?? '').trim();
    const deviceId = String(parsed.d ?? '').trim();
    if (Number(parsed.v) !== PROTOCOL_VERSION || !host || !code || !deviceId || !Number.isInteger(port)) {
      return null;
    }
    if (!serverFromDiscovery(String(parsed.n ?? ''), host, port, { v: '1', id: deviceId, fp: fingerprint })) {
      return null;
    }
    return {
      v: PROTOCOL_VERSION,
      name: String(parsed.n ?? 'Ler sem Barreiras'),
      host,
      port,
      deviceId,
      code,
      fingerprint: fingerprint.toLowerCase(),
      expiresAtEpochMs: Number(parsed.e) || 0,
      ...(typeof parsed.s === 'string' && parsed.s ? { ssid: parsed.s } : {}),
      ...(typeof parsed.w === 'string' && parsed.w ? { passphrase: parsed.w } : {}),
    };
  } catch {
    return null;
  }
}

export function sameServer(left: DiscoveredServer, right: DiscoveredServer): boolean {
  return left.deviceId === right.deviceId && left.port === right.port && fingerprintsMatch(left.fingerprint, right.fingerprint);
}

import { NativeEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { bytesFromBase64, bytesToBase64 } from '../core/sha256';
import { writeVerifiedChunk } from './packageFile';
import type { ByteOutput } from './protocol/peer';

type NativeDistribution = {
  deviceLabel: () => Promise<string>;
  startServer: () => Promise<{ port: number; fingerprint: string; addresses: string[] }>;
  stopServer: () => Promise<void>;
  connect: (host: string, port: number, fingerprint: string) => Promise<string>;
  arm: (connectionId: string) => Promise<void>;
  releaseRead: (connectionId: string) => Promise<void>;
  writeBase64: (connectionId: string, data: string) => Promise<void>;
  close: (connectionId: string) => Promise<void>;
  localAddresses: () => Promise<string[]>;
  advertise: (name: string, port: number, deviceId: string, fingerprint: string) => Promise<void>;
  discover: () => Promise<void>;
  stopDiscovery: () => Promise<void>;
  startHotspot: () => Promise<DirectLinkResult>;
  startDirect: () => Promise<DirectLinkResult>;
  joinWifi: (ssid: string, passphrase: string) => Promise<void>;
  stopLink: () => Promise<void>;
  qrPng: (text: string) => Promise<string>;
  scanQr: () => Promise<string | null>;
  readChunk: (path: string, offset: number, length: number) => Promise<string>;
  writeChunk: (path: string, offset: number, data: string) => Promise<void>;
  truncate: (path: string, length: number) => Promise<void>;
  syncFile: (path: string) => Promise<void>;
  fileSize: (path: string) => Promise<number>;
  sha256File: (path: string) => Promise<string>;
  deviceFacts: () => Promise<{ sdk: number; abis: string[]; freeBytes: number }>;
  installedIdentity: () => Promise<{ applicationId: string; versionCode: number; versionName: string; signatureSha256: string }>;
  inspectApk: (path: string) => Promise<{ applicationId: string; versionCode: number; versionName: string; signatureSha256: string; minSdk: number; abis: string[] }>;
  freeBytes: () => Promise<number>;
  canInstallPackages: () => Promise<boolean>;
  openInstallSettings: () => Promise<void>;
  installApk: (path: string) => Promise<string>;
  consumeInstallResult: () => Promise<{ status: number; message: string } | null>;
  exportLibraryCopy: () => Promise<number>;
  deleteRelative: (path: string) => Promise<void>;
  addListener: (event: string) => void;
  removeListeners: (count: number) => void;
};

export type DirectLinkResult = {
  mode: string;
  ssid?: string | null;
  passphrase?: string | null;
  address?: string | null;
  message: string;
};

export type SocketEvent = { connectionId: string; role?: string; data?: string; reason?: string };
export type FoundEvent = { name: string; host: string; port: number; deviceId: string; fingerprint: string; v?: string };

const native = NativeModules.LsbDistribution as NativeDistribution | undefined;

export function distributionAvailable(): boolean {
  return Boolean(native);
}

export function requireDistribution(): NativeDistribution {
  if (!native) {
    throw new Error('A distribuição entre tablets não está disponível neste APK.');
  }
  return native;
}

const emitter = native ? new NativeEventEmitter(NativeModules.LsbDistribution) : null;

export function onDistribution(event: 'lsb-open' | 'lsb-data' | 'lsb-close', handler: (payload: SocketEvent) => void): () => void {
  if (!emitter) {
    return () => undefined;
  }
  const subscription = emitter.addListener(event, handler as unknown as (value: Object) => void);
  return () => subscription.remove();
}

export function onFound(handler: (payload: FoundEvent) => void): () => void {
  if (!emitter) {
    return () => undefined;
  }
  const subscription = emitter.addListener('lsb-found', handler as unknown as (value: Object) => void);
  return () => subscription.remove();
}

export async function requestLocalPermissions(): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  const version = Number(Platform.Version);
  const fine = PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
  const nearby = 'android.permission.NEARBY_WIFI_DEVICES' as typeof fine;
  const permissions = version >= 33 ? [nearby, fine] : [fine];
  await PermissionsAndroid.requestMultiple(permissions);
}

export function peerOutput(connectionId: string): ByteOutput {
  const link = requireDistribution();
  let chain: Promise<void> = Promise.resolve();
  return {
    write(bytes) {
      const copy = bytes.slice();
      chain = chain
        .then(() => link.writeBase64(connectionId, bytesToBase64(copy)))
        .catch(() => undefined);
    },
    close() {
      void link.close(connectionId).catch(() => undefined);
    },
  };
}

export async function readPackageChunk(path: string, offset: number, length: number): Promise<Uint8Array> {
  const encoded = await requireDistribution().readChunk(path, offset, length);
  if (!encoded) {
    return new Uint8Array();
  }
  return bytesFromBase64(encoded);
}

export async function writePackageChunk(path: string, offset: number, data: Uint8Array): Promise<void> {
  const link = requireDistribution();
  await writeVerifiedChunk(
    {
      writeAt: (at, bytes) => link.writeChunk(path, at, bytesToBase64(bytes)),
      readAt: (at, length) => readPackageChunk(path, at, length),
      size: async () => Number(await link.fileSize(path)),
      truncate: length => link.truncate(path, length),
      sync: () => link.syncFile(path),
    },
    offset,
    data,
  );
}

export async function writePackage(path: string, bytes: Uint8Array): Promise<void> {
  const step = 256 * 1024;
  for (let offset = 0; offset < bytes.length; offset += step) {
    await writePackageChunk(path, offset, bytes.subarray(offset, offset + step));
  }
}

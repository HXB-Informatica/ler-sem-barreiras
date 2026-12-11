import { MAX_UPDATE_BYTES } from './protocol/constants';
import type { AppUpdateManifest } from './protocol/messages';

export const APPLICATION_ID = 'pt.lersembarreiras.mobile';
export const UPDATE_FREE_MARGIN_BYTES = 32 * 1024 * 1024;

export type InstalledApp = {
  applicationId: string;
  versionCode: number;
  versionName: string;
  signatureSha256: string;
};

export type DeviceFacts = {
  sdk: number;
  abis: string[];
  freeBytes: number;
};

export type UpdateDecision =
  | { ok: true }
  | { ok: false; code: 'identity' | 'signature' | 'version' | 'sdk' | 'abi' | 'size' | 'space' | 'integrity'; message: string };

export function decideUpdate(
  installed: InstalledApp,
  offered: AppUpdateManifest,
  device: DeviceFacts,
  fileSha256: string,
  stage: 'download' | 'install' = 'download',
): UpdateDecision {
  if (offered.applicationId !== APPLICATION_ID || offered.applicationId !== installed.applicationId) {
    return { ok: false, code: 'identity', message: 'Este ficheiro não é o Ler sem Barreiras. Nada foi instalado.' };
  }
  if (offered.signatureSha256.toLowerCase() !== installed.signatureSha256.toLowerCase()) {
    return {
      ok: false,
      code: 'signature',
      message:
        'A assinatura não coincide com a aplicação já instalada. A atualização foi interrompida para não apagar as histórias, as gravações e as configurações.',
    };
  }
  if (!Number.isInteger(offered.versionCode) || offered.versionCode <= installed.versionCode) {
    return { ok: false, code: 'version', message: 'Esta versão já está instalada ou é mais antiga.' };
  }
  if (offered.minSdk > device.sdk) {
    return { ok: false, code: 'sdk', message: 'Esta atualização pede uma versão de Android mais recente do que a deste tablet.' };
  }
  if (offered.abis.length > 0 && !offered.abis.some(abi => device.abis.includes(abi))) {
    return { ok: false, code: 'abi', message: 'Esta atualização não inclui a arquitetura deste tablet.' };
  }
  if (offered.sizeBytes <= 0 || offered.sizeBytes > MAX_UPDATE_BYTES || offered.sizeBytes !== offered.sizeBytes) {
    return { ok: false, code: 'size', message: 'O tamanho da atualização não é aceite.' };
  }
  if (fileSha256.toLowerCase() !== offered.sha256.toLowerCase()) {
    return { ok: false, code: 'integrity', message: 'A soma SHA-256 da atualização não coincide. Nada foi instalado.' };
  }
  const needed = (stage === 'download' ? offered.sizeBytes * 2 : offered.sizeBytes) + UPDATE_FREE_MARGIN_BYTES;
  if (device.freeBytes < needed) {
    return { ok: false, code: 'space', message: 'Não há espaço livre suficiente para receber e instalar esta atualização.' };
  }
  return { ok: true };
}

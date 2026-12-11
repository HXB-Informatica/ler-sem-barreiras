import { decideUpdate, UPDATE_FREE_MARGIN_BYTES } from '../updatePolicy';
import { MAX_UPDATE_BYTES } from '../protocol/constants';
import type { AppUpdateManifest } from '../protocol/messages';

const installed = {
  applicationId: 'pt.lersembarreiras.mobile',
  versionCode: 4,
  versionName: '0.2.3-experimental',
  signatureSha256: 'aa'.repeat(32),
};

const device = { sdk: 34, abis: ['arm64-v8a'], freeBytes: 2 * 1024 * 1024 * 1024 };

function offer(patch: Partial<AppUpdateManifest> = {}): AppUpdateManifest {
  return {
    applicationName: 'Ler sem Barreiras',
    applicationId: installed.applicationId,
    versionCode: 5,
    versionName: '0.2.4-test',
    sizeBytes: 748_000_000,
    sha256: 'bb'.repeat(32),
    signatureSha256: installed.signatureSha256,
    minSdk: 24,
    abis: ['arm64-v8a'],
    publishedAtEpochMs: 1,
    notes: '',
    ...patch,
  };
}

describe('decideUpdate', () => {
  it('accepts a newer build with the same identity and signature', () => {
    const next = offer();
    expect(decideUpdate(installed, next, device, next.sha256)).toEqual({ ok: true });
  });

  it('rejects another application, another signature, and an older or equal version', () => {
    expect(decideUpdate(installed, offer({ applicationId: 'com.other' }), device, offer().sha256).ok).toBe(false);
    expect(decideUpdate(installed, offer({ signatureSha256: 'cc'.repeat(32) }), device, offer().sha256).code).toBe('signature');
    expect(decideUpdate(installed, offer({ versionCode: 4 }), device, offer().sha256).code).toBe('version');
    expect(decideUpdate(installed, offer({ versionCode: 3 }), device, offer().sha256).code).toBe('version');
  });

  it('rejects the wrong Android version, architecture, hash, or free space', () => {
    const next = offer();
    expect(decideUpdate(installed, offer({ minSdk: 35 }), device, next.sha256).code).toBe('sdk');
    expect(decideUpdate(installed, offer({ abis: ['x86'] }), device, next.sha256).code).toBe('abi');
    expect(decideUpdate(installed, next, device, 'dd'.repeat(32)).code).toBe('integrity');
    expect(decideUpdate(installed, next, { ...device, freeBytes: next.sizeBytes * 2 }, next.sha256).code).toBe('space');
    expect(decideUpdate(installed, offer({ sizeBytes: MAX_UPDATE_BYTES + 1 }), device, next.sha256).code).toBe('size');
    expect(
      decideUpdate(installed, next, { ...device, freeBytes: next.sizeBytes + UPDATE_FREE_MARGIN_BYTES }, next.sha256, 'install').ok,
    ).toBe(true);
    expect(
      decideUpdate(installed, next, { ...device, freeBytes: next.sizeBytes * 2 + UPDATE_FREE_MARGIN_BYTES }, next.sha256, 'download').ok,
    ).toBe(true);
  });
});

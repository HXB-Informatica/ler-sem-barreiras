import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inspectApk } from './apkInspect';
import type { AppUpdateManifest } from '../../../mobile/src/distribution/protocol/messages';

export type UpdateRecord = AppUpdateManifest & {
  path: string;
  id: string;
  included: boolean;
  message: string;
};

type Saved = { path: string; notes: string };

export class UpdateLibrary {
  private readonly updates: UpdateRecord[] = [];

  constructor(private readonly dataDir: string) {}

  async load(): Promise<void> {
    this.updates.length = 0;
    let saved: Saved[] = [];
    try {
      saved = JSON.parse(readFileSync(join(this.dataDir, 'updates.json'), 'utf8')) as Saved[];
    } catch {
      saved = [];
    }
    for (const item of saved) {
      if (item?.path) {
        this.updates.push(await this.inspect(item.path, item.notes ?? ''));
      }
    }
  }

  list(): UpdateRecord[] {
    return this.updates.map(item => ({ ...item, abis: [...item.abis] }));
  }

  offered(): UpdateRecord | null {
    const ready = this.updates.filter(item => item.included);
    ready.sort((left, right) => right.versionCode - left.versionCode);
    return ready[0] ?? null;
  }

  async addPaths(paths: string[], notes = ''): Promise<string[]> {
    const messages: string[] = [];
    for (const filePath of paths) {
      const absolute = resolve(filePath);
      if (!absolute.toLowerCase().endsWith('.apk')) {
        messages.push('Só é possível adicionar um ficheiro .apk.');
        continue;
      }
      if (this.updates.some(item => item.path.toLowerCase() === absolute.toLowerCase())) {
        messages.push('Esse APK já está na lista.');
        continue;
      }
      const record = await this.inspect(absolute, notes);
      this.updates.push(record);
      messages.push(record.message);
    }
    this.persist();
    return messages;
  }

  remove(filePath: string): void {
    const absolute = resolve(filePath);
    const index = this.updates.findIndex(item => item.path.toLowerCase() === absolute.toLowerCase());
    if (index >= 0) {
      this.updates.splice(index, 1);
      this.persist();
    }
  }

  private async inspect(filePath: string, notes: string): Promise<UpdateRecord> {
    try {
      const info = await inspectApk(filePath, notes);
      return {
        ...info,
        path: filePath,
        id: `app-${info.versionCode}`,
        included: true,
        message: `Versão ${info.versionName} pronta para os tablets. O ficheiro original não foi alterado.`,
      };
    } catch (error) {
      return {
        applicationName: filePath.split(/[/\\]/).pop() || 'APK',
        applicationId: '',
        versionCode: 0,
        versionName: '',
        sizeBytes: 0,
        sha256: '',
        signatureSha256: '',
        minSdk: 0,
        abis: [],
        publishedAtEpochMs: 0,
        notes,
        path: filePath,
        id: `invalid-${filePath.toLowerCase()}`,
        included: false,
        message: error instanceof Error ? error.message : 'Não foi possível validar este APK.',
      };
    }
  }

  private persist(): void {
    const saved: Saved[] = this.updates.map(item => ({ path: item.path, notes: item.notes }));
    writeFileSync(join(this.dataDir, 'updates.json'), JSON.stringify(saved), { mode: 0o600 });
  }
}

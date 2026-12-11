import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inspectLsbFile, type InspectedStory } from './zipLsb';

export type StoryRecord = InspectedStory & {
  path: string;
  included: boolean;
  status: 'pronta' | 'duplicada' | 'inválida' | 'não publicada';
  message: string;
};

type SavedStory = { path: string };

export class StoryLibrary {
  private readonly stories: StoryRecord[] = [];

  constructor(private readonly dataDir: string) {}

  async load(): Promise<void> {
    this.stories.length = 0;
    let saved: SavedStory[] = [];
    try {
      saved = JSON.parse(readFileSync(join(this.dataDir, 'library.json'), 'utf8')) as SavedStory[];
    } catch {
      saved = [];
    }
    for (const item of saved) {
      if (item?.path) {
        this.stories.push(await this.inspect(item.path));
      }
    }
    this.markDuplicates();
  }

  list(): StoryRecord[] {
    return this.stories.map(item => ({ ...item }));
  }

  shared(): StoryRecord[] {
    return this.stories.filter(item => item.included);
  }

  async addPaths(paths: string[]): Promise<string[]> {
    const notes: string[] = [];
    for (const filePath of paths) {
      const absolute = resolve(filePath);
      if (this.stories.some(item => item.path.toLowerCase() === absolute.toLowerCase())) {
        notes.push('Esse ficheiro já está na lista.');
        continue;
      }
      const record = await this.inspect(absolute);
      this.stories.push(record);
      notes.push(record.message);
    }
    this.markDuplicates();
    this.persist();
    return notes;
  }

  async addFolder(folder: string): Promise<string[]> {
    const absolute = resolve(folder);
    const names = readdirSync(absolute, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.lsb'))
      .map(entry => join(absolute, entry.name));
    if (names.length === 0) {
      return ['Esta pasta não tem ficheiros .lsb.'];
    }
    return this.addPaths(names);
  }

  remove(filePath: string): void {
    const absolute = resolve(filePath);
    const chosen = this.stories.findIndex(item => item.path.toLowerCase() === absolute.toLowerCase());
    if (chosen < 0) {
      return;
    }
    this.stories.splice(chosen, 1);
    this.markDuplicates();
    this.persist();
  }

  findShared(id: string): StoryRecord | null {
    return this.stories.find(item => item.included && item.contentId === id) ?? null;
  }

  private async inspect(filePath: string): Promise<StoryRecord> {
    try {
      const info = await inspectLsbFile(filePath);
      return {
        ...info,
        path: filePath,
        included: info.published,
        status: info.published ? 'pronta' : 'não publicada',
        message: info.published
          ? 'Pronta para partilhar. O ficheiro original não foi alterado.'
          : 'O pacote é válido, mas ainda não está pronto para os alunos. Não será enviado.',
      };
    } catch (error) {
      return {
        contentId: `invalid-${filePath.toLowerCase()}`,
        title: filePath.split(/[/\\]/).pop() || 'Ficheiro',
        packageSha256: '',
        sizeBytes: safeSize(filePath),
        durationMs: 0,
        syncStatus: '',
        createdAtEpochMs: 0,
        updatedAtEpochMs: 0,
        published: false,
        path: filePath,
        included: false,
        status: 'inválida',
        message: error instanceof Error ? error.message : 'Não foi possível ler este ficheiro.',
      };
    }
  }

  private markDuplicates(): void {
    const seenHash = new Set<string>();
    const seenId = new Set<string>();
    this.stories.forEach(item => {
      if (item.status === 'inválida' || item.status === 'não publicada') {
        return;
      }
      const hash = item.packageSha256.toLowerCase();
      const duplicate = (hash && seenHash.has(hash)) || seenId.has(item.contentId);
      if (hash) {
        seenHash.add(hash);
      }
      seenId.add(item.contentId);
      if (!duplicate) {
        item.included = item.published;
        item.status = item.published ? 'pronta' : 'não publicada';
        return;
      }
      item.included = false;
      item.status = 'duplicada';
      item.message = 'Esta história já está na lista. O ficheiro original mantém-se onde estava.';
    });
  }

  private persist(): void {
    const saved: SavedStory[] = this.stories.filter(item => item.status !== 'inválida').map(item => ({ path: item.path }));
    writeFileSync(join(this.dataDir, 'library.json'), JSON.stringify(saved, null, 2), 'utf8');
  }
}

function safeSize(filePath: string): number {
  try {
    return statSync(filePath).size;
  } catch {
    return 0;
  }
}

import { LsbException } from '../core/lsbErrors';
import {
  AUDIO_PATH,
  bundleToContent,
  identicalContent,
  parseLsbFiles,
  type LsbFileMap,
} from '../core/lsb';
import { assertCoverImage, coverFileName } from '../core/imageProbe';
import {
  isReadyForStudent,
  requiresReview,
  summaryIsReady,
  toContentSummary,
  type ContentPackage,
  type ContentSummary,
  type ReadingContent,
  type SyncStatus,
} from '../core/models';
import { decodeContent, encodeContent, fromPackage } from '../core/packageFormat';
import { bytesFromBase64, bytesToBase64 } from '../core/sha256';
import { randomUuid } from '../core/uuid';
import type { FileBackend } from './fileBackend';

const INDEX_PATH = 'index.json';
const CATALOG_PATH = 'catalog.json';

type CatalogFile = {
  ids: string[];
  items: ContentSummary[];
};

function contentDir(id: string): string {
  return `contents/${id}`;
}

function contentPath(id: string): string {
  return `${contentDir(id)}/content.json`;
}

function audioPath(id: string): string {
  return `${contentDir(id)}/audio.wav`;
}

function coverPath(id: string, fileName = 'cover.jpg'): string {
  return `${contentDir(id)}/${fileName}`;
}

async function existingCoverPath(files: FileBackend, id: string): Promise<string | null> {
  for (const name of ['cover.jpg', 'cover.jpeg', 'cover.png']) {
    const path = coverPath(id, name);
    if (await files.exists(path)) {
      return path;
    }
  }
  return null;
}

export class ContentRepository {
  private summaryCache: ContentSummary[] | null = null;

  constructor(
    private readonly files: FileBackend,
    private readonly loadSummaries?: () => Promise<ContentSummary[]>,
  ) {}

  /** Already-built library, so a second visit can paint before the next file read. */
  peekSummaries(): readonly ContentSummary[] | null {
    return this.summaryCache;
  }

  async list(): Promise<ReadingContent[]> {
    const ids = await this.readIndex();
    const loaded = await Promise.all(ids.map(id => this.get(id)));
    return loaded
      .filter((item): item is ReadingContent => item != null)
      .sort((a, b) => b.updatedAtEpochMs - a.updatedAtEpochMs);
  }

  async listReadyForStudent(): Promise<ReadingContent[]> {
    const all = await this.list();
    return all.filter(isReadyForStudent);
  }

  async listSummaries(): Promise<ContentSummary[]> {
    if (this.summaryCache) {
      return this.summaryCache;
    }
    let ids = await this.readIndex();
    const catalog = await this.readCatalog();
    if (catalog && sameIdSet(catalog.ids, ids)) {
      this.summaryCache = sortSummaries(catalog.items);
      return this.summaryCache;
    }
    let built = sortSummaries(await this.buildSummaries(ids));
    const latest = await this.readIndex();
    if (!sameIdSet(latest, ids)) {
      ids = latest;
      built = sortSummaries(await this.buildSummaries(ids));
    }
    this.summaryCache = built;
    await this.writeCatalog(ids, this.summaryCache);
    return this.summaryCache;
  }

  async listReadySummaries(): Promise<ContentSummary[]> {
    const all = await this.listSummaries();
    return all.filter(summaryIsReady);
  }

  async get(id: string): Promise<ReadingContent | null> {
    const raw = await this.files.readText(contentPath(id));
    if (!raw) {
      return null;
    }
    const pkg = decodeContent(raw);
    const hasAudio = await this.files.exists(audioPath(id));
    const cover = await existingCoverPath(this.files, id);
    const item = fromPackage(pkg, hasAudio ? audioPath(id) : pkg.audioFile);
    return { ...item, coverRelativePath: cover };
  }

  async save(
    content: ReadingContent,
    audioBase64?: string | null,
    coverBase64?: string | null,
  ): Promise<ReadingContent> {
    const now = Date.now();
    let coverRelativePath = content.coverRelativePath ?? (await existingCoverPath(this.files, content.id));
    if (coverBase64) {
      const kind = assertCoverImage(bytesFromBase64(coverBase64));
      const previous = await existingCoverPath(this.files, content.id);
      coverRelativePath = coverPath(content.id, coverFileName(kind));
      await this.files.writeBase64(coverRelativePath, coverBase64);
      if (previous && previous !== coverRelativePath) {
        await this.files.deletePath(previous);
      }
    } else if (content.coverRelativePath === null) {
      const previous = await existingCoverPath(this.files, content.id);
      if (previous) {
        await this.files.deletePath(previous);
      }
      coverRelativePath = null;
    }
    const stored: ReadingContent = {
      ...content,
      updatedAtEpochMs: now,
      createdAtEpochMs: content.createdAtEpochMs || now,
      audioRelativePath: audioBase64 != null || (await this.files.exists(audioPath(content.id)))
        ? audioPath(content.id)
        : content.audioRelativePath,
      coverRelativePath,
    };
    await this.files.writeText(contentPath(content.id), encodeContent(stored));
    if (audioBase64 != null) {
      await this.files.writeBase64(audioPath(content.id), audioBase64);
    }
    const ids = await this.readIndex();
    if (!ids.includes(content.id)) {
      ids.push(content.id);
      await this.writeIndex(ids);
    }
    await this.upsertSummary(toContentSummary(stored), ids);
    return stored;
  }

  async delete(id: string): Promise<void> {
    await this.files.deletePath(contentDir(id));
    const ids = (await this.readIndex()).filter(item => item !== id);
    await this.writeIndex(ids);
    const base = this.summaryCache ?? (await this.readCatalog())?.items ?? null;
    if (base) {
      this.summaryCache = sortSummaries(base.filter(item => item.id !== id && ids.includes(item.id)));
      await this.writeCatalog(ids, this.summaryCache);
    }
  }

  async readAudioBase64(id: string): Promise<string | null> {
    return this.files.readBase64(audioPath(id));
  }

  async readCoverBase64(id: string): Promise<string | null> {
    const path = await existingCoverPath(this.files, id);
    return path ? this.files.readBase64(path) : null;
  }

  async importLsbFiles(files: LsbFileMap): Promise<{ content: ReadingContent; duplicate: boolean; idRemapped: boolean }> {
    const bundle = parseLsbFiles(files);
    const existing = await this.get(bundle.manifest.contentId);
    if (existing && identicalContent(existing, bundle)) {
      return { content: existing, duplicate: true, idRemapped: false };
    }
    const assignedId = existing ? randomUuid() : bundle.manifest.contentId;
    const audioRelativePath = audioPath(assignedId);
    const content = bundleToContent(bundle, assignedId, audioRelativePath);
    await this.save(content, bytesToBase64(bundle.audio));
    return { content, duplicate: false, idRemapped: assignedId !== bundle.manifest.contentId };
  }

  async importLsbBase64Map(encoded: Record<string, string>): Promise<{
    content: ReadingContent;
    duplicate: boolean;
    idRemapped: boolean;
  }> {
    const files: LsbFileMap = {};
    for (const [path, value] of Object.entries(encoded)) {
      files[path] = bytesFromBase64(value);
    }
    return this.importLsbFiles(files);
  }

  async exportLsbHint(): Promise<string> {
    return AUDIO_PATH;
  }

  private async readIndex(): Promise<string[]> {
    const raw = await this.files.readText(INDEX_PATH);
    if (!raw) {
      return [];
    }
    try {
      const parsed = JSON.parse(raw) as string[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      throw new LsbException('O índice de conteúdos está danificado.');
    }
  }

  private async writeIndex(ids: string[]): Promise<void> {
    await this.files.writeText(INDEX_PATH, `${JSON.stringify(ids, null, 2)}\n`);
  }

  private async buildSummaries(ids: string[]): Promise<ContentSummary[]> {
    const idSet = new Set(ids);
    if (this.loadSummaries) {
      try {
        const nativeItems = await this.loadSummaries();
        if (nativeItems.length > 0 || ids.length === 0) {
          return nativeItems.filter(item => idSet.has(item.id));
        }
      } catch {
        // The JS reader below keeps the library usable if the native summary fails.
      }
    }
    const built = await Promise.all(
      ids.map(async id => {
        const raw = await this.files.readText(contentPath(id));
        if (!raw) {
          return null;
        }
        const hasAudio = await this.files.exists(audioPath(id));
        const cover = await existingCoverPath(this.files, id);
        return summaryFromRaw(raw, id, hasAudio, cover);
      }),
    );
    return built.filter((item): item is ContentSummary => item != null);
  }

  private async upsertSummary(summary: ContentSummary, ids: string[]) {
    const cached = this.summaryCache;
    const base = cached ?? (await this.readCatalog())?.items ?? null;
    if (!base) {
      this.summaryCache = null;
      return;
    }
    const known = new Set(base.map(item => item.id));
    const missing = ids.filter(id => id !== summary.id && !known.has(id));
    if (missing.length > 0) {
      this.summaryCache = null;
      await this.files.deletePath(CATALOG_PATH);
      return;
    }
    const items = sortSummaries([
      ...base.filter(item => item.id !== summary.id && ids.includes(item.id)),
      summary,
    ]);
    this.summaryCache = items;
    await this.writeCatalog(ids, items);
  }

  private async readCatalog(): Promise<CatalogFile | null> {
    const raw = await this.files.readText(CATALOG_PATH);
    if (!raw) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as { ids?: unknown; items?: unknown };
      if (!Array.isArray(parsed.ids) || !parsed.ids.every(id => typeof id === 'string')) {
        return null;
      }
      if (!Array.isArray(parsed.items)) {
        return null;
      }
      return { ids: parsed.ids, items: parsed.items as ContentSummary[] };
    } catch {
      return null;
    }
  }

  private async writeCatalog(ids: string[], items: ContentSummary[]): Promise<void> {
    const payload: CatalogFile = { ids, items };
    await this.files.writeText(CATALOG_PATH, JSON.stringify(payload));
  }
}

function sortSummaries(items: readonly ContentSummary[]): ContentSummary[] {
  return [...items].sort((a, b) => b.updatedAtEpochMs - a.updatedAtEpochMs);
}

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const known = new Set(left);
  return right.every(id => known.has(id));
}

function summaryFromRaw(raw: string, id: string, hasAudio: boolean, cover: string | null): ContentSummary {
  const pkg = JSON.parse(raw) as ContentPackage;
  let reviews = 0;
  for (const word of pkg.words ?? []) {
    if (requiresReview(word)) {
      reviews += 1;
    }
  }
  const audioName = pkg.audioFile?.trim();
  return {
    id,
    title: pkg.title ?? '',
    audioRelativePath: hasAudio ? audioPath(id) : audioName && audioName.length > 0 ? audioName : null,
    coverRelativePath: cover,
    durationMs: pkg.durationMs ?? 0,
    syncStatus: (pkg.syncStatus ?? 'NONE') as SyncStatus,
    createdAtEpochMs: pkg.createdAtEpochMs ?? 0,
    updatedAtEpochMs: pkg.updatedAtEpochMs ?? 0,
    ...(pkg.availableToStudents === undefined ? {} : { availableToStudents: pkg.availableToStudents }),
    hasText: Boolean(pkg.text?.trim()),
    reviewCount: reviews,
  };
}

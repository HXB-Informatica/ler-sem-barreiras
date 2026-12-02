import { sha256Bytes } from '../../core/sha256';
import { unzipStore } from './lsbZip';
import type { LsbFileMap } from '../../core/lsb';
import type { ReadingContent } from '../../core/models';
import type { ContentRepository } from '../../storage/contentRepository';

export type ImportOutcome = {
  content: ReadingContent;
  duplicate: boolean;
  idRemapped: boolean;
};

export async function importVerifiedStory(options: {
  bytes: Uint8Array;
  expectedSha256: string;
  published: boolean;
  repository: ContentRepository;
  unzip?: (bytes: Uint8Array) => LsbFileMap;
}): Promise<ImportOutcome> {
  const actual = sha256Bytes(options.bytes);
  if (actual.toLowerCase() !== options.expectedSha256.toLowerCase()) {
    throw new Error('A soma SHA-256 da história recebida não coincide. Nada foi importado.');
  }
  const files = (options.unzip ?? unzipStore)(options.bytes);
  const result = await options.repository.importLsbFiles(files);
  if (!result.duplicate && result.content.availableToStudents !== options.published) {
    const current = await options.repository.get(result.content.id);
    if (!current) {
      throw new Error('A história foi recebida mas não ficou guardada.');
    }
    const saved = await options.repository.save({
      ...current,
      availableToStudents: options.published,
      updatedAtEpochMs: current.updatedAtEpochMs,
    });
    return { content: saved, duplicate: false, idRemapped: result.idRemapped };
  }
  return result;
}

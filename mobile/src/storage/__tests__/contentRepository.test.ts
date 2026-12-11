import { alignText } from '../../core/wordAligner';
import { emptyWordTiming, type ReadingContent } from '../../core/models';
import { bytesToBase64 } from '../../core/sha256';
import { ContentRepository } from '../contentRepository';
import { createMemoryBackend, type FileBackend } from '../fileBackend';

describe('ContentRepository', () => {
  it('saves and lists contents without a network', async () => {
    const repo = new ContentRepository(createMemoryBackend());
    await repo.save({
      id: 'a',
      title: 'Primeiro texto',
      text: 'Olá mundo',
      audioRelativePath: null,
      durationMs: 0,
      words: [],
      syncStatus: 'NONE',
      createdAtEpochMs: 10,
      updatedAtEpochMs: 10,
    });
    const list = await repo.list();
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('Primeiro texto');
    expect(await repo.listReadyForStudent()).toHaveLength(0);
  });

  it('exposes synchronized content to the student mode', async () => {
    const repo = new ContentRepository(createMemoryBackend());
    const text = 'bom dia';
    const aligned = alignText(
      text,
      [
        { text: 'bom', startMs: 0, endMs: 200, probability: 0.9 },
        { text: 'dia', startMs: 220, endMs: 400, probability: 0.9 },
      ],
      500,
    );
    await repo.save({
      id: 'b',
      title: 'Saudação',
      text,
      audioRelativePath: 'audio.wav',
      durationMs: 500,
      words: aligned.words,
      syncStatus: 'COMPLETED',
      createdAtEpochMs: 1,
      updatedAtEpochMs: 1,
    });
    const ready = await repo.listReadyForStudent();
    expect(ready).toHaveLength(1);
    expect(ready[0].words).toHaveLength(2);
  });

  it('keeps drafts out of the student library', async () => {
    const repo = new ContentRepository(createMemoryBackend());
    await repo.save({
      id: 'draft',
      title: 'Rascunho',
      text: 'Olá',
      audioRelativePath: 'audio.wav',
      durationMs: 100,
      words: [],
      syncStatus: 'NONE',
      createdAtEpochMs: 1,
      updatedAtEpochMs: 1,
      availableToStudents: false,
    });
    expect(await repo.listReadyForStudent()).toHaveLength(0);
  });

  it('hides synchronized content when the teacher kept it as a draft', async () => {
    const repo = new ContentRepository(createMemoryBackend());
    await repo.save({
      id: 'hidden',
      title: 'Não publicado',
      text: 'Olá',
      audioRelativePath: 'audio.wav',
      durationMs: 100,
      words: [],
      syncStatus: 'COMPLETED',
      createdAtEpochMs: 1,
      updatedAtEpochMs: 1,
      availableToStudents: false,
    });
    expect(await repo.listReadyForStudent()).toHaveLength(0);
  });

  it('keeps exercises with words still to review out of the student library', async () => {
    const repo = new ContentRepository(createMemoryBackend());
    await repo.save({
      id: 'gaps',
      title: 'Por rever',
      text: 'Olá',
      audioRelativePath: 'audio.wav',
      durationMs: 100,
      words: [],
      syncStatus: 'COMPLETED_WITH_GAPS',
      createdAtEpochMs: 1,
      updatedAtEpochMs: 1,
      availableToStudents: true,
    });
    expect(await repo.listReadyForStudent()).toHaveLength(0);
  });

  it('stores an optional cover without requiring it for older contents', async () => {
    const repo = new ContentRepository(createMemoryBackend());
    await repo.save({
      id: 'cover',
      title: 'Com capa',
      text: 'Olá',
      audioRelativePath: null,
      durationMs: 0,
      words: [],
      syncStatus: 'NONE',
      createdAtEpochMs: 1,
      updatedAtEpochMs: 1,
    });
    expect((await repo.get('cover'))?.coverRelativePath).toBeNull();
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]);
    await repo.save(
      {
        id: 'cover',
        title: 'Com capa',
        text: 'Olá',
        audioRelativePath: null,
        durationMs: 0,
        words: [],
        syncStatus: 'NONE',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1,
      },
      null,
      bytesToBase64(jpeg),
    );
    const stored = await repo.get('cover');
    expect(stored?.coverRelativePath).toBe('contents/cover/cover.jpg');
    expect(await repo.readCoverBase64('cover')).toBeTruthy();
  });

  it('reopens the library from the catalog without rereading each story', async () => {
    const files = createMemoryBackend();
    const repo = new ContentRepository(files);
    await repo.save(story('one', 'Primeira', 20));
    await repo.save(story('two', 'Segunda', 10));
    await repo.listSummaries();

    const reads = countingReads(files);
    const reopened = new ContentRepository(files);
    const items = await reopened.listSummaries();
    // save() replaces updatedAtEpochMs with Date.now(). Two saves in the same
    // millisecond keep insertion order; a later millisecond puts the newer story first.
    expect(items.map(item => item.title).sort()).toEqual(['Primeira', 'Segunda']);
    expect(items[0].updatedAtEpochMs).toBeGreaterThanOrEqual(items[1].updatedAtEpochMs);
    expect(reads.content).toBe(0);
    expect(await reopened.listReadySummaries()).toHaveLength(2);

    await reopened.save(story('one', 'Primeira revista', 30));
    const afterSave = new ContentRepository(files);
    const revised = await afterSave.listSummaries();
    expect(revised.map(item => item.title).sort()).toEqual(['Primeira revista', 'Segunda']);
    expect(revised[0].updatedAtEpochMs).toBeGreaterThanOrEqual(revised[1].updatedAtEpochMs);
    expect(revised.find(item => item.id === 'one')?.updatedAtEpochMs).toBeGreaterThanOrEqual(
      revised.find(item => item.id === 'two')?.updatedAtEpochMs ?? 0,
    );
    expect(reads.content).toBe(0);

    await afterSave.delete('two');
    const afterDelete = new ContentRepository(files);
    expect((await afterDelete.listSummaries()).map(item => item.id)).toEqual(['one']);
    expect(reads.content).toBe(0);
  });

  it('keeps stories that still need review out of the student summaries', async () => {
    const repo = new ContentRepository(createMemoryBackend());
    await repo.save(
      story('gaps', 'Por rever', 5, {
        words: [
          emptyWordTiming({
            text: 'Olá',
            startChar: 0,
            endChar: 3,
            startMs: null,
            endMs: null,
            needsReview: true,
            state: 'REVIEW',
          }),
        ],
      }),
    );
    expect(await repo.listSummaries()).toHaveLength(1);
    expect(await repo.listReadySummaries()).toHaveLength(0);
    expect(await repo.listReadyForStudent()).toHaveLength(0);
  });
});

function story(id: string, title: string, updatedAt: number, extra: Partial<ReadingContent> = {}): ReadingContent {
  return {
    id,
    title,
    text: 'Olá',
    audioRelativePath: 'audio.wav',
    durationMs: 100,
    words: [
      emptyWordTiming({
        text: 'Olá',
        startChar: 0,
        endChar: 3,
        startMs: 0,
        endMs: 100,
        needsReview: false,
        state: 'AUTO',
      }),
    ],
    syncStatus: 'COMPLETED',
    createdAtEpochMs: updatedAt,
    updatedAtEpochMs: updatedAt,
    availableToStudents: true,
    ...extra,
  };
}

function countingReads(files: FileBackend): { content: number } {
  const reads = { content: 0 };
  const original = files.readText.bind(files);
  files.readText = async path => {
    if (path.endsWith('content.json')) {
      reads.content += 1;
    }
    return original(path);
  };
  return reads;
}

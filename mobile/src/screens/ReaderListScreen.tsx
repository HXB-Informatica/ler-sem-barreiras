import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { coverDataUri, coverKind } from '../core/imageProbe';
import { summaryIsReady, type ContentSummary } from '../core/models';
import { bytesFromBase64 } from '../core/sha256';
import { lettersInUse, storiesForLetter } from '../core/storyLetters';
import { absolutePaths, nativeModulesPresent } from '../native/bridge';
import type { ContentRepository } from '../storage/contentRepository';
import { AppHeader } from '../ui/AppHeader';
import { BrandMark } from '../ui/BrandMark';
import { ContentCard } from '../ui/ContentCard';
import { EmptyState } from '../ui/EmptyState';
import { LetterFilter } from '../ui/LetterFilter';
import { useLayout } from '../ui/layout';
import { ScreenShell } from '../ui/ScreenShell';

type Props = {
  repository: ContentRepository;
  onBack: () => void;
  onOpen: (id: string) => void;
  onAbout: () => void;
};

export function ReaderListScreen({ repository, onBack, onOpen, onAbout }: Props) {
  const cached = repository.peekSummaries();
  const [contents, setContents] = useState<ContentSummary[]>(() => cached?.filter(summaryIsReady) ?? []);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(cached != null);
  const [letter, setLetter] = useState<string | null>(null);
  const layout = useLayout();
  const availableLetters = useMemo(() => lettersInUse(contents), [contents]);
  const visible = useMemo(() => storiesForLetter(contents, letter), [contents, letter]);

  const reload = useCallback(async () => {
    try {
      const items = await repository.listReadySummaries();
      setContents(items);
      setLoaded(true);
      setCovers(await coverUris(repository, items));
    } catch (error) {
      setLoaded(true);
      throw error;
    }
  }, [repository]);

  useEffect(() => {
    reload().catch(error => Alert.alert('Erro', error instanceof Error ? error.message : 'Falha ao carregar.'));
  }, [reload]);

  useEffect(() => {
    if (letter && !availableLetters.has(letter)) {
      setLetter(null);
    }
  }, [availableLetters, letter]);

  return (
    <ScreenShell>
      <AppHeader title="Histórias" onBack={onBack} onAbout={onAbout} />
      {!loaded ? (
        <EmptyState title="A carregar histórias…" message="Um momento." />
      ) : contents.length === 0 ? (
        <EmptyState
          illustration={<BrandMark size={88} />}
          title="Ainda não há histórias disponíveis."
          message="Pede ajuda ao teu professor para começares a ler."
        />
      ) : (
        <View style={styles.library}>
          <LetterFilter available={availableLetters} selected={letter} onSelect={setLetter} />
          {letter && visible.length === 0 ? (
            <EmptyState
              title={`Não há histórias com a letra ${letter}.`}
              message="Toca noutra letra, ou em Todas."
            />
          ) : (
            <ScrollView style={styles.listScroll} contentContainerStyle={styles.list}>
              <View style={layout.columns > 1 ? styles.grid : undefined}>
                {visible.map(item => (
                  <View key={item.id} style={layout.columns > 1 ? styles.cell : undefined}>
                    <ContentCard
                      title={item.title}
                      subtitle="Toca para ouvir e ler"
                      accessibilityLabel={`Abrir ${item.title}`}
                      onPress={() => onOpen(item.id)}
                      coverUri={covers[item.id]}
                    />
                  </View>
                ))}
              </View>
            </ScrollView>
          )}
        </View>
      )}
    </ScreenShell>
  );
}

async function coverUris(
  repository: ContentRepository,
  items: readonly ContentSummary[],
): Promise<Record<string, string>> {
  const next: Record<string, string> = {};
  const pending = items.filter(item => item.coverRelativePath);
  if (pending.length === 0) {
    return next;
  }
  if (nativeModulesPresent) {
    try {
      const paths = await absolutePaths(pending.map(item => item.coverRelativePath as string));
      pending.forEach((item, index) => {
        next[item.id] = `file://${paths[index]}`;
      });
      return next;
    } catch {
      // Continua para as capas em memória, se existirem.
    }
  }
  await Promise.all(
    pending.map(async item => {
      const encoded = await repository.readCoverBase64(item.id);
      if (!encoded) {
        return;
      }
      const kind = coverKind(bytesFromBase64(encoded)) ?? 'jpeg';
      next[item.id] = coverDataUri(kind, encoded);
    }),
  );
  return next;
}

const styles = StyleSheet.create({
  library: { flex: 1, minHeight: 0, gap: 12 },
  listScroll: { flex: 1 },
  list: { paddingBottom: 32, gap: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  cell: { flexGrow: 1, flexBasis: '47%' },
});

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { LsbException } from '../core/lsbErrors';
import { summaryIsReady, type ContentSummary } from '../core/models';
import { lettersInUse, storiesForLetter, storiesMatchingQuery } from '../core/storyLetters';
import { pickFile, unzipWhitelisted, warmupSpeech } from '../native/bridge';
import type { TeacherGateStore } from '../security/teacherGate';
import type { ContentRepository } from '../storage/contentRepository';
import { colors, radii, type } from '../theme';
import { ImportGlyph, LockGlyph, PlusGlyph } from '../ui/ActionGlyph';
import { AppHeader } from '../ui/AppHeader';
import { Button } from '../ui/Button';
import { ContentCard } from '../ui/ContentCard';
import { EmptyState } from '../ui/EmptyState';
import { LetterFilter } from '../ui/LetterFilter';
import { useLayout } from '../ui/layout';
import { ScreenShell } from '../ui/ScreenShell';
import { StatusChip } from '../ui/StatusChip';

type Props = {
  repository: ContentRepository;
  gate: TeacherGateStore;
  onBack: () => void;
  onCreate: () => void;
  onOpen: (id: string) => void;
  onAbout: () => void;
  onDistribute: () => void;
  onReceive: () => void;
  onUpdate: () => void;
};

export function TeacherListScreen({ repository, gate, onBack, onCreate, onOpen, onAbout, onDistribute, onReceive, onUpdate }: Props) {
  const cached = repository.peekSummaries();
  const [contents, setContents] = useState<ContentSummary[]>(() => (cached ? [...cached] : []));
  const [loaded, setLoaded] = useState(cached != null);
  const [busy, setBusy] = useState(false);
  const [finder, setFinder] = useState<'letters' | 'text'>('letters');
  const [letter, setLetter] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const layout = useLayout();
  const availableLetters = useMemo(() => lettersInUse(contents), [contents]);
  const visible = useMemo(
    () => (finder === 'text' ? storiesMatchingQuery(contents, query) : storiesForLetter(contents, letter)),
    [contents, finder, letter, query],
  );

  const reload = useCallback(async () => {
    try {
      setContents(await repository.listSummaries());
    } finally {
      setLoaded(true);
    }
  }, [repository]);

  useEffect(() => {
    let alive = true;
    reload()
      .catch(error => {
        if (alive) {
          Alert.alert('Erro', messageOf(error));
        }
      })
      .finally(() => {
        if (alive) {
          warmupSpeech().catch(() => undefined);
        }
      });
    return () => {
      alive = false;
    };
  }, [reload]);

  useEffect(() => {
    if (letter && !availableLetters.has(letter)) {
      setLetter(null);
    }
  }, [availableLetters, letter]);

  const importLsb = async () => {
    try {
      setBusy(true);
      const picked = await pickFile('*/*');
      if (!picked) {
        return;
      }
      const files = await unzipWhitelisted(picked);
      const result = await repository.importLsbBase64Map(files);
      await reload();
      if (result.duplicate) {
        Alert.alert('Importação', 'Este exercício já existia neste tablet e não foi duplicado.');
      } else if (result.idRemapped) {
        Alert.alert('Importação', 'O identificador já estava em uso. O exercício foi guardado com um identificador novo.');
      } else {
        Alert.alert('Importação', 'Exercício importado e guardado neste tablet.');
      }
    } catch (error) {
      Alert.alert('Importação', messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = (item: ContentSummary) => {
    Alert.alert('Eliminar', `Eliminar «${item.title}» deste tablet?`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar',
        style: 'destructive',
        onPress: () => {
          repository
            .delete(item.id)
            .then(reload)
            .catch(error => Alert.alert('Erro', messageOf(error)));
        },
      },
    ]);
  };

  return (
    <ScreenShell>
      <AppHeader title="Modo Professor" onBack={onBack} onAbout={onAbout} />
      <TeacherGatePanel gate={gate}>
        <View style={styles.action}>
          <Button
            label="Criar conteúdo"
            onPress={onCreate}
            stacked
            fill
            icon={<PlusGlyph />}
            accessibilityLabel="Criar um conteúdo novo"
          />
        </View>
        <View style={styles.action}>
          <Button
            label="Importar .lsb"
            onPress={importLsb}
            disabled={busy}
            variant="secondary"
            stacked
            fill
            icon={<ImportGlyph />}
            accessibilityLabel="Importar exercício .lsb"
          />
        </View>
      </TeacherGatePanel>
      <View style={styles.actions}>
        <View style={styles.action}>
          <Button
            label="Distribuir conteúdos"
            onPress={onDistribute}
            variant="secondary"
            stacked
            fill
            accessibilityLabel="Distribuir histórias para outros tablets"
          />
        </View>
        <View style={styles.action}>
          <Button
            label="Receber histórias"
            onPress={onReceive}
            variant="secondary"
            stacked
            fill
            accessibilityLabel="Receber histórias de outro tablet"
          />
        </View>
      </View>
      <View style={styles.actions}>
        <View style={styles.action}>
          <Button
            label="Atualizar aplicação"
            onPress={onUpdate}
            variant="secondary"
            stacked
            fill
            accessibilityLabel="Atualizar a aplicação a partir do servidor local"
          />
        </View>
      </View>
      {!loaded ? (
        <EmptyState title="A carregar conteúdos…" message="Um momento." />
      ) : contents.length === 0 ? (
        <EmptyState
          title="Ainda não existem conteúdos neste tablet."
          message="Crie um texto, grave a narração e sincronize. Tudo fica neste tablet, sem internet."
        />
      ) : (
        <View style={styles.library}>
          <View style={styles.modes}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Filtrar por letra"
              accessibilityState={{ selected: finder === 'letters' }}
              onPress={() => setFinder('letters')}
              style={[styles.mode, finder === 'letters' ? styles.modeOn : styles.modeOff]}>
              <Text style={[styles.modeText, finder === 'letters' ? styles.modeTextOn : styles.modeTextOff]}>Letras</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Pesquisar pelo título"
              accessibilityState={{ selected: finder === 'text' }}
              onPress={() => setFinder('text')}
              style={[styles.mode, finder === 'text' ? styles.modeOn : styles.modeOff]}>
              <Text style={[styles.modeText, finder === 'text' ? styles.modeTextOn : styles.modeTextOff]}>
                Pesquisar
              </Text>
            </Pressable>
          </View>
          {finder === 'letters' ? (
            <LetterFilter tone="teacher" available={availableLetters} selected={letter} onSelect={setLetter} />
          ) : (
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Escreve parte do título"
              placeholderTextColor={colors.muted}
              autoCorrect={false}
              autoCapitalize="none"
              style={styles.search}
              accessibilityLabel="Pesquisar pelo título"
            />
          )}
          {visible.length === 0 ? (
            <EmptyState
              title={finder === 'text' ? 'Nada encontrado.' : `Não há conteúdos com a letra ${letter}.`}
              message={finder === 'text' ? 'Experimenta outras palavras, ou volta às letras.' : 'Toca noutra letra, ou em Todas.'}
            />
          ) : (
            <ScrollView style={styles.listScroll} contentContainerStyle={styles.list}>
              <View style={layout.isTablet ? styles.grid : undefined}>
                {visible.map(item => {
                  const ready = summaryIsReady(item);
                  return (
                    <View key={item.id} style={layout.isTablet ? styles.cell : undefined}>
                      <ContentCard
                        uniform={layout.isTablet}
                        title={item.title}
                        subtitle={`${item.audioRelativePath ? `Narração ${formatDuration(item.durationMs)}` : 'Sem narração'} · ${formatDate(item.updatedAtEpochMs)}`}
                        accessibilityLabel={`Abrir ${item.title}. ${ready ? 'Pronto para leitura' : 'Em preparação'}`}
                        onPress={() => onOpen(item.id)}
                        accent={ready ? colors.success : colors.teacherAccent}
                        badge={
                          <View style={styles.badges}>
                            <StatusChip status={item.syncStatus} />
                            <Text style={styles.ready} numberOfLines={1}>
                              {ready ? 'Pronto para os alunos' : 'Em preparação'}
                            </Text>
                          </View>
                        }
                        footer={
                          <Button
                            label="Eliminar"
                            variant="danger"
                            onPress={() => remove(item)}
                            accessibilityLabel={`Eliminar ${item.title}`}
                          />
                        }
                      />
                    </View>
                  );
                })}
              </View>
            </ScrollView>
          )}
        </View>
      )}
    </ScreenShell>
  );
}

function TeacherGatePanel({ gate, children }: { gate: TeacherGateStore; children: ReactNode }) {
  const [required, setRequired] = useState(true);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const gateState = await gate.load();
    setRequired(gateState.passwordRequired);
  }, [gate]);

  useEffect(() => {
    reload().catch(() => setNote('Não foi possível ler a protecção deste tablet.'));
  }, [reload]);

  const changePassword = async () => {
    try {
      if (!(await gate.matches(current))) {
        setNote('A palavra-passe actual não está correcta.');
        return;
      }
      if (next !== again) {
        setNote('A nova palavra-passe e a confirmação são diferentes.');
        return;
      }
      await gate.setPassword(next);
      setCurrent('');
      setNext('');
      setAgain('');
      setNote('Palavra-passe alterada neste tablet.');
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Não foi possível alterar a palavra-passe.');
    }
  };

  const suspend = async () => {
    await gate.setRequired(false);
    setRequired(false);
    setNote('A palavra-passe fica desactivada até a voltar a ligar. Útil em testes.');
  };

  const resume = async () => {
    await gate.setRequired(true);
    setRequired(true);
    setNote('A palavra-passe volta a ser pedida no ecrã inicial.');
  };

  return (
    <View>
      <View style={styles.actions}>
        {children}
        <View style={styles.action}>
          <Button
            label={open ? 'Fechar' : 'Palavra-passe'}
            variant="ghost"
        stacked
        fill
        icon={<LockGlyph />}
            onPress={() => setOpen(value => !value)}
            accessibilityLabel="Alterar ou desactivar a palavra-passe do modo professor"
          />
        </View>
      </View>
      {open ? (
        <View style={styles.gateBody}>
          <Text style={styles.ready}>
            {required
              ? 'A entrada no Modo Professor pede palavra-passe.'
              : 'A palavra-passe está desactivada neste tablet.'}
          </Text>
          {required ? (
            <>
              <TextInput
                value={current}
                onChangeText={setCurrent}
                secureTextEntry
                autoCapitalize="none"
                placeholder="Palavra-passe actual"
                placeholderTextColor={colors.muted}
                style={styles.input}
                accessibilityLabel="Palavra-passe actual"
              />
              <TextInput
                value={next}
                onChangeText={setNext}
                secureTextEntry
                autoCapitalize="none"
                placeholder="Nova palavra-passe"
                placeholderTextColor={colors.muted}
                style={styles.input}
                accessibilityLabel="Nova palavra-passe"
              />
              <TextInput
                value={again}
                onChangeText={setAgain}
                secureTextEntry
                autoCapitalize="none"
                placeholder="Confirmar nova palavra-passe"
                placeholderTextColor={colors.muted}
                style={styles.input}
                accessibilityLabel="Confirmar nova palavra-passe"
              />
              <Button label="Alterar palavra-passe" onPress={changePassword} variant="secondary" />
              <Button label="Desactivar temporariamente" onPress={suspend} variant="ghost" />
            </>
          ) : (
            <Button label="Voltar a pedir palavra-passe" onPress={resume} />
          )}
          {note ? <Text style={styles.note}>{note}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

function formatDuration(durationMs: number): string {
  const total = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function formatDate(epochMs: number): string {
  return new Date(epochMs).toLocaleString('pt-PT');
}

function messageOf(error: unknown): string {
  if (error instanceof LsbException) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Ocorreu um erro inesperado.';
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: 8, marginBottom: 12, alignItems: 'stretch' },
  action: { flex: 1, minWidth: 0 },
  library: { flex: 1, minHeight: 0, gap: 12 },
  modes: { flexDirection: 'row', gap: 8 },
  mode: { flex: 1, minHeight: 48, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center' },
  modeOn: { backgroundColor: colors.teacherAccent },
  modeOff: { backgroundColor: colors.secondary },
  modeText: { fontSize: 18, fontWeight: '800' },
  modeTextOn: { color: colors.primaryText },
  modeTextOff: { color: colors.primaryDeep },
  search: {
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    paddingHorizontal: 14,
    fontSize: 18,
    color: colors.text,
    minHeight: 52,
  },
  listScroll: { flex: 1 },
  list: { paddingBottom: 40 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -6 },
  cell: { width: '33%', padding: 6 },
  badges: { gap: 6 },
  ready: { ...type.meta, fontWeight: '700', color: colors.text },
  gateBody: { gap: 8, marginBottom: 12 },
  input: {
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    padding: 12,
    fontSize: 16,
    color: colors.text,
    minHeight: 48,
  },
  note: { color: colors.muted, fontSize: 15, lineHeight: 22 },
});

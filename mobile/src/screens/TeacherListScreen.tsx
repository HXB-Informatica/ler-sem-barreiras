import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { LsbException } from '../core/lsbErrors';
import { isReadyForStudent, type ReadingContent } from '../core/models';
import { pickFile, unzipWhitelisted, warmupSpeech } from '../native/bridge';
import type { TeacherGateStore } from '../security/teacherGate';
import type { ContentRepository } from '../storage/contentRepository';
import { colors, radii, type } from '../theme';
import { AppHeader } from '../ui/AppHeader';
import { Button } from '../ui/Button';
import { ContentCard } from '../ui/ContentCard';
import { EmptyState } from '../ui/EmptyState';
import { ScreenShell } from '../ui/ScreenShell';
import { StatusChip } from '../ui/StatusChip';

type Props = {
  repository: ContentRepository;
  gate: TeacherGateStore;
  onBack: () => void;
  onCreate: () => void;
  onOpen: (id: string) => void;
  onAbout: () => void;
};

export function TeacherListScreen({ repository, gate, onBack, onCreate, onOpen, onAbout }: Props) {
  const [contents, setContents] = useState<ReadingContent[]>([]);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setContents(await repository.list());
  }, [repository]);

  useEffect(() => {
    reload().catch(error => Alert.alert('Erro', messageOf(error)));
  }, [reload]);

  useEffect(() => {
    warmupSpeech().catch(() => undefined);
  }, []);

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

  const remove = (item: ReadingContent) => {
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
      <Button label="Criar conteúdo" onPress={onCreate} accessibilityLabel="Criar um conteúdo novo" />
      <View style={styles.importWrap}>
        <Button
          label="Importar exercício .lsb"
          onPress={importLsb}
          disabled={busy}
          variant="ghost"
          accessibilityLabel="Importar exercício .lsb"
        />
      </View>
      <TeacherGatePanel gate={gate} />
      {contents.length === 0 ? (
        <EmptyState
          title="Ainda não existem conteúdos neste tablet."
          message="Crie um texto, grave a narração e sincronize. Tudo fica neste tablet, sem internet."
        />
      ) : (
        <ScrollView contentContainerStyle={styles.list}>
          {contents.map(item => {
            const ready = isReadyForStudent(item);
            return (
              <ContentCard
                key={item.id}
                title={item.title}
                subtitle={`${item.audioRelativePath ? `Narração ${formatDuration(item.durationMs)}` : 'Sem narração'} · ${formatDate(item.updatedAtEpochMs)}`}
                accessibilityLabel={`Abrir ${item.title}. ${ready ? 'Pronto para leitura' : 'Em preparação'}`}
                onPress={() => onOpen(item.id)}
                accent={ready ? colors.success : colors.teacherAccent}
                badge={
                  <View style={styles.badges}>
                    <StatusChip status={item.syncStatus} />
                    <Text style={styles.ready}>{ready ? 'Pronto para os alunos' : 'Em preparação'}</Text>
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
            );
          })}
        </ScrollView>
      )}
    </ScreenShell>
  );
}

function TeacherGatePanel({ gate }: { gate: TeacherGateStore }) {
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
    <View style={styles.gate}>
      <Button
        label={open ? 'Fechar protecção' : 'Palavra-passe do modo'}
        variant="ghost"
        onPress={() => setOpen(value => !value)}
        accessibilityLabel="Alterar ou desactivar a palavra-passe do modo professor"
      />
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
  importWrap: { marginTop: 10, marginBottom: 12 },
  list: { paddingBottom: 40, gap: 12 },
  badges: { gap: 6 },
  ready: { ...type.meta, fontWeight: '700', color: colors.text },
  gate: { marginBottom: 12, gap: 8 },
  gateBody: { gap: 8 },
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

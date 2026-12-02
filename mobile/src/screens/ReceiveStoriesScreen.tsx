import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ReceiveSession } from '../distribution/receiveSession';
import type { ContentRepository } from '../storage/contentRepository';
import type { FileBackend } from '../storage/fileBackend';
import { colors, radii, type } from '../theme';
import { AppHeader } from '../ui/AppHeader';
import { Button } from '../ui/Button';
import { ScreenShell } from '../ui/ScreenShell';

type Props = {
  repository: ContentRepository;
  files: FileBackend;
  onBack: () => void;
};

const presenceLabel = {
  new: 'Nova',
  present: 'Já está neste tablet',
  changed: 'Versão diferente',
} as const;

export function ReceiveStoriesScreen({ repository, files, onBack }: Props) {
  const session = useMemo(() => new ReceiveSession(repository, files), [repository, files]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);

  useEffect(() => {
    void session.prepare();
    return () => {
      void session.stop();
    };
  }, [session]);

  const busy = state.phase === 'connecting' || state.phase === 'transferring' || state.phase === 'searching';

  return (
    <ScreenShell scroll>
      <AppHeader title="Receber histórias" onBack={onBack} />
      <Text style={styles.lead}>
        Esta área é do professor. As histórias recebidas entram na biblioteca e só aparecem no Modo Aluno se estiverem publicadas.
      </Text>
      <Text style={styles.status}>
        {phaseLabel(state.phase)} — {state.message}
      </Text>
      <View style={styles.gap}>
        <Button label="Procurar servidor" onPress={() => void session.search()} disabled={busy} block />
      </View>
      {state.servers.map(server => (
        <Pressable key={`${server.deviceId}-${server.port}`} style={styles.row} onPress={() => void session.connectDiscovered(server)}>
          <Text style={styles.rowTitle}>{server.name}</Text>
          <Text style={styles.meta}>
            {server.host}:{server.port}
          </Text>
        </Pressable>
      ))}
      <Text style={styles.heading}>Ligação manual ou código QR</Text>
      <Field label="Endereço" value={state.host} onChange={value => session.setField('host', value)} />
      <Field label="Porta" value={state.port} onChange={value => session.setField('port', value)} />
      <Field label="Código" value={state.code} onChange={value => session.setField('code', value)} />
      <Field label="Identidade" value={state.fingerprint} onChange={value => session.setField('fingerprint', value)} />
      <View style={styles.gap}>
        <Button label="Ligar com estes dados" onPress={() => void session.connectManual()} disabled={busy} variant="secondary" block />
      </View>
      <View style={styles.gap}>
        <Button label="Ler código QR" onPress={() => void session.scan()} disabled={busy} variant="secondary" block />
      </View>
      {state.resources.map(item => {
        const selected = state.selected.includes(item.id);
        return (
          <Pressable
            key={item.id}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected }}
            onPress={() => session.toggle(item.id)}
            style={[styles.row, selected && styles.rowOn]}>
            <Text style={styles.rowTitle}>{item.title}</Text>
            <Text style={styles.meta}>
              {presenceLabel[item.presence]} · {formatSize(item.sizeBytes)} · {item.published ? 'Publicada' : 'Não publicada para alunos'}
            </Text>
          </Pressable>
        );
      })}
      {state.resources.length > 0 ? (
        <View style={styles.gap}>
          <Button label="Receber seleccionadas" onPress={() => void session.receive()} disabled={state.phase === 'transferring'} block />
        </View>
      ) : null}
      {state.progress.map(item => (
        <View key={item.id} style={styles.card}>
          <Text style={styles.rowTitle}>{item.title}</Text>
          <Text style={styles.meta}>
            {item.status} {item.total > 0 ? `${Math.min(100, Math.round((item.received / item.total) * 100))}%` : ''}
          </Text>
        </View>
      ))}
      {state.phase === 'interrupted' ? (
        <View style={styles.gap}>
          <Button label="Retomar" onPress={() => void session.receive()} block />
        </View>
      ) : null}
    </ScreenShell>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <View style={styles.field}>
      <Text style={styles.meta}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
        accessibilityLabel={label}
      />
    </View>
  );
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case 'searching':
      return 'A procurar servidor';
    case 'connecting':
      return 'A ligar';
    case 'awaiting-approval':
      return 'A aguardar autorização';
    case 'ready':
      return 'Dispositivo ligado';
    case 'transferring':
      return 'Transferência em curso';
    case 'done':
      return 'Transferência concluída';
    case 'interrupted':
      return 'Transferência interrompida';
    case 'error':
      return 'Erro de comunicação';
    default:
      return 'Pronto para procurar';
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const styles = StyleSheet.create({
  lead: { ...type.body, marginBottom: 12 },
  status: { ...type.heading, fontSize: 18, marginBottom: 12 },
  heading: { ...type.heading, fontSize: 18, marginTop: 18, marginBottom: 8 },
  meta: { ...type.meta },
  row: { backgroundColor: colors.surface, borderRadius: radii.md, padding: 14, marginTop: 10 },
  rowOn: { borderWidth: 2, borderColor: colors.teal },
  rowTitle: { ...type.body, fontWeight: '700' },
  card: { backgroundColor: colors.surface, borderRadius: radii.md, padding: 14, marginTop: 10 },
  gap: { marginTop: 12 },
  field: { marginTop: 8 },
  input: {
    borderWidth: 1,
    borderColor: colors.secondary,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    padding: 12,
    marginTop: 4,
    color: colors.text,
    fontSize: 17,
  },
});

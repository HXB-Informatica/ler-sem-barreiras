import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppState, StyleSheet, Text, TextInput, View } from 'react-native';
import { UpdateSession } from '../distribution/updateSession';
import type { FileBackend } from '../storage/fileBackend';
import { colors, radii, type } from '../theme';
import { AppHeader } from '../ui/AppHeader';
import { Button } from '../ui/Button';
import { ScreenShell } from '../ui/ScreenShell';

type Props = {
  files: FileBackend;
  onBack: () => void;
};

export function UpdateAppScreen({ files, onBack }: Props) {
  const session = useMemo(() => new UpdateSession(files), [files]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);

  useEffect(() => {
    void session.prepare();
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') {
        void session.refreshInstallResult();
      }
    });
    return () => {
      subscription.remove();
      void session.stop();
    };
  }, [session]);

  const percent = state.total > 0 ? Math.min(100, Math.round((state.received / state.total) * 100)) : 0;
  const signatureBlocked = state.decision?.ok === false && state.decision.code === 'signature';

  return (
    <ScreenShell scroll>
      <AppHeader title="Atualizar aplicação" onBack={onBack} />
      <Text style={styles.lead}>
        A instalação usa o mecanismo oficial do Android e pede confirmação. As histórias só se mantêm se a atualização tiver a mesma assinatura.
      </Text>
      <Text style={styles.status}>{state.message}</Text>
      {state.installed ? (
        <Text style={styles.meta}>
          Instalada: {state.installed.versionName} ({state.installed.versionCode})
        </Text>
      ) : null}
      {state.offered ? (
        <Text style={styles.meta}>
          Disponível: {state.offered.versionName} ({state.offered.versionCode}) · {formatSize(state.offered.sizeBytes)}
        </Text>
      ) : null}
      {state.phase === 'transferring' ? <Text style={styles.meta}>{percent}%</Text> : null}
      <Field label="Endereço" value={state.host} onChange={value => session.setField('host', value)} />
      <Field label="Porta" value={state.port} onChange={value => session.setField('port', value)} />
      <Field label="Código" value={state.code} onChange={value => session.setField('code', value)} />
      <Field label="Identidade" value={state.fingerprint} onChange={value => session.setField('fingerprint', value)} />
      <View style={styles.gap}>
        <Button label="Procurar servidor" onPress={() => void session.search()} block />
        <View style={styles.gap}>
          <Button label="Ligar com estes dados" onPress={() => void session.connectManual()} variant="secondary" block />
        </View>
      </View>
      {state.offered && state.phase === 'ready' ? (
        <View style={styles.gap}>
          <Button label="Transferir atualização" onPress={() => void session.download()} block />
        </View>
      ) : null}
      {state.phase === 'transferring' ? (
        <View style={styles.gap}>
          <Button label="Cancelar" onPress={() => void session.cancel()} variant="secondary" block />
        </View>
      ) : null}
      {state.phase === 'interrupted' ? (
        <View style={styles.gap}>
          <Button label="Retomar" onPress={() => void session.download()} block />
        </View>
      ) : null}
      {state.phase === 'ready-to-install' || state.phase === 'installing' ? (
        <View style={styles.gap}>
          <Button label="Instalar" onPress={() => void session.install()} block />
        </View>
      ) : null}
      {signatureBlocked ? (
        <View style={styles.gap}>
          <Button label="Guardar cópia das histórias" onPress={() => void session.exportCopy()} variant="secondary" block />
        </View>
      ) : null}
    </ScreenShell>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <View style={styles.field}>
      <Text style={styles.meta}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} autoCapitalize="none" autoCorrect={false} style={styles.input} accessibilityLabel={label} />
    </View>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const styles = StyleSheet.create({
  lead: { ...type.body, marginBottom: 12 },
  status: { ...type.heading, fontSize: 18, marginBottom: 8 },
  meta: { ...type.meta, marginBottom: 6 },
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

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ShareSession } from '../distribution/shareSession';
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

export function DistributeScreen({ repository, files, onBack }: Props) {
  const session = useMemo(() => new ShareSession(repository, files), [repository, files]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);

  useEffect(() => {
    void session.load();
    return () => {
      void session.stop();
    };
  }, [session]);

  const running = state.phase === 'available' || state.phase === 'starting';

  return (
    <ScreenShell scroll>
      <AppHeader title="Distribuir conteúdos" onBack={onBack} />
      <Text style={styles.lead}>
        Este tablet partilha histórias com outros tablets na rede local, sem internet. O servidor só fica ligado enquanto este ecrã estiver aberto.
      </Text>
      <Text style={styles.status} accessibilityRole="text">
        {label(state.phase)} — {state.message}
      </Text>
      {state.pending.map(device => (
        <View key={device.deviceId} style={styles.card}>
          <Text style={styles.rowTitle}>{device.deviceName}</Text>
          <Text style={styles.meta}>A aguardar autorização</Text>
          <View style={styles.inline}>
            <Button label="Autorizar" onPress={() => void session.approve(device.deviceId)} />
            <Button label="Recusar" onPress={() => session.reject(device.deviceId)} variant="danger" />
          </View>
        </View>
      ))}
      {state.connected.map(device => (
        <View key={device.deviceId} style={styles.card}>
          <Text style={styles.rowTitle}>Dispositivo ligado: {device.deviceName}</Text>
          <Button label="Terminar ligação" onPress={() => void session.disconnect(device.deviceId)} variant="danger" />
        </View>
      ))}
      {state.transfers.map(item => (
        <View key={item.transferId} style={styles.card}>
          <Text style={styles.rowTitle}>{item.title}</Text>
          <Text style={styles.meta}>
            {item.status} {item.total > 0 ? `${Math.min(100, Math.round((item.sent / item.total) * 100))}%` : ''}
          </Text>
          {item.status.includes('curso') ? (
            <Button label="Interromper" onPress={() => session.cancelTransfer(item.transferId)} variant="danger" />
          ) : null}
        </View>
      ))}
      {state.phase !== 'available' ? (
        <View>
          {state.stories.map(item => (
            <Pressable
              key={item.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: item.selected, disabled: !item.hasAudio || running }}
              disabled={!item.hasAudio || running}
              onPress={() => session.toggle(item.id)}
              style={[styles.row, item.selected && styles.rowOn, !item.hasAudio && styles.rowOff]}>
              <Text style={styles.rowTitle}>{item.title}</Text>
              <Text style={styles.meta}>{item.hasAudio ? (item.selected ? 'Seleccionada' : 'Toque para partilhar') : 'Sem narração'}</Text>
            </Pressable>
          ))}
          <View style={styles.gap}>
            <Button label="Activar servidor" onPress={() => void session.start(false)} disabled={running} block />
          </View>
          <View style={styles.gap}>
            <Button
              label="Criar rede entre tablets"
              onPress={() => void session.start(true)}
              disabled={running}
              variant="secondary"
              block
            />
          </View>
        </View>
      ) : (
        <View>
          <Text style={styles.code} accessibilityLabel={`Código de emparelhamento ${state.pairingCode}`}>
            {state.pairingCode}
          </Text>
          <Text style={styles.meta}>
            {state.addresses.join(' · ') || 'Endereço ainda não disponível'} · porta {state.port}
          </Text>
          <Text style={styles.meta}>Identidade {state.fingerprint.slice(0, 12)}…{state.fingerprint.slice(-8)}</Text>
          <Text style={styles.meta}>{state.linkDetail}</Text>
          {state.qrPng ? (
            <Image
              accessibilityLabel="Código QR de emparelhamento"
              source={{ uri: `data:image/png;base64,${state.qrPng}` }}
              style={styles.qr}
            />
          ) : null}
          <View style={styles.gap}>
            <Button label="Novo código" onPress={() => void session.refreshCode()} variant="secondary" block />
          </View>
        </View>
      )}
      {state.trusted.filter(item => !item.revoked).map(device => (
        <View key={device.deviceId} style={styles.inline}>
          <Text style={styles.meta}>{device.name}</Text>
          <Button label="Revogar" onPress={() => void session.revoke(device.deviceId)} variant="ghost" />
        </View>
      ))}
      {state.phase === 'available' ? (
        <View style={styles.gap}>
          <Button label="Exigir novo emparelhamento" onPress={() => void session.requireNewPairing()} variant="secondary" block />
          <View style={styles.gap}>
            <Button label="Terminar sessão" onPress={() => void session.stop()} variant="danger" block />
          </View>
        </View>
      ) : null}
    </ScreenShell>
  );
}

function label(phase: string): string {
  switch (phase) {
    case 'starting':
      return 'A iniciar servidor';
    case 'available':
      return 'Disponível para ligação';
    case 'error':
      return 'Erro de comunicação';
    default:
      return 'Servidor desligado';
  }
}

const styles = StyleSheet.create({
  lead: { ...type.body, marginBottom: 12 },
  status: { ...type.heading, fontSize: 18, marginBottom: 16 },
  code: { fontSize: 36, letterSpacing: 4, fontWeight: '700', color: colors.primaryDeep, marginVertical: 8 },
  meta: { ...type.meta, marginBottom: 6 },
  row: { backgroundColor: colors.surface, borderRadius: radii.md, padding: 14, marginBottom: 10 },
  rowOn: { borderWidth: 2, borderColor: colors.primary },
  rowOff: { opacity: 0.5 },
  rowTitle: { ...type.body, fontWeight: '700' },
  card: { backgroundColor: colors.surface, borderRadius: radii.md, padding: 14, marginTop: 10 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  gap: { marginTop: 12 },
  qr: { width: 220, height: 220, alignSelf: 'center', marginVertical: 12, backgroundColor: colors.surface },
});

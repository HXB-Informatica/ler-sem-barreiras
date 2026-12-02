import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { PROJECT } from '../about/projectInfo';
import type { TeacherGateStore } from '../security/teacherGate';
import { colors, radii, spacing, type } from '../theme';
import { BookGlyph, TeacherGlyph } from '../ui/ActionGlyph';
import { BrandMark } from '../ui/BrandMark';
import { Button } from '../ui/Button';
import { useLayout } from '../ui/layout';

type Props = {
  gate: TeacherGateStore;
  onTeacher: () => void;
  onStudent: () => void;
  onAbout: () => void;
};

export function HomeScreen({ gate, onTeacher, onStudent, onAbout }: Props) {
  const layout = useLayout();
  const insets = useSafeAreaInsets();
  const split = layout.isLandscape;
  const logo = split ? 112 : layout.isTablet ? 148 : 120;
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const openTeacher = async () => {
    try {
      const current = await gate.load();
      if (!current.passwordRequired) {
        onTeacher();
        return;
      }
      setPassword('');
      setError(null);
      setAsking(true);
    } catch {
      setError('Não foi possível confirmar a protecção deste tablet.');
      setAsking(true);
    }
  };

  const confirm = async () => {
    if (checking) {
      return;
    }
    try {
      setChecking(true);
      const ok = await gate.matches(password);
      if (!ok) {
        setError('Palavra-passe incorrecta.');
        return;
      }
      setAsking(false);
      setPassword('');
      onTeacher();
    } catch {
      setError('Não foi possível confirmar a palavra-passe.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={[styles.container, layout.isLandscape && styles.landscape, split && styles.split]}>
        <View style={split ? styles.brandCol : undefined}>
          <BrandMark size={logo} />
          <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.6}>
            {PROJECT.name}
          </Text>
          <Text style={styles.lead} maxFontSizeMultiplier={1.8}>
            {PROJECT.tagline}
          </Text>
        </View>
        <View style={[styles.actions, split && styles.actionsSplit]}>
          <Pressable
            onPress={onStudent}
            accessibilityRole="button"
            accessibilityLabel="Quero ler. Escolher uma história para ouvir e ler."
            style={({ pressed }) => [
              styles.read,
              layout.isTablet ? styles.readTablet : null,
              pressed ? styles.teacherPressed : null,
            ]}>
            <BookGlyph />
            <Text style={styles.readTitle} maxFontSizeMultiplier={1.4}>
              Quero ler
            </Text>
            <Text style={styles.readHint} maxFontSizeMultiplier={1.4}>
              Escolhe uma história
            </Text>
          </Pressable>
          <View style={styles.gapWide} />
          <Button label="Sobre o projeto" onPress={onAbout} variant="ghost" />
        </View>
      </View>
      <Pressable
        onPress={openTeacher}
        accessibilityRole="button"
        accessibilityLabel="Abrir modo professor, protegido por palavra-passe"
        style={({ pressed }) => [
          styles.teacher,
          { right: Math.max(insets.right, 16), bottom: Math.max(insets.bottom, 56) + 16 },
          pressed ? styles.teacherPressed : null,
        ]}>
        <TeacherGlyph />
        <Text style={styles.teacherLabel}>Professor</Text>
      </Pressable>
      <Modal visible={asking} transparent animationType="fade" onRequestClose={() => setAsking(false)}>
        <View style={styles.backdrop}>
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle} accessibilityRole="header">
              Modo Professor
            </Text>
            <Text style={styles.dialogHint}>Introduza a palavra-passe deste tablet.</Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
              accessibilityLabel="Palavra-passe do modo professor"
              onSubmitEditing={confirm}
            />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <Button label="Entrar" onPress={confirm} disabled={checking || password.length === 0} />
            <View style={styles.gap} />
            <Button label="Cancelar" variant="ghost" onPress={() => setAsking(false)} />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  container: {
    flex: 1,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
    paddingBottom: 96,
  },
  landscape: { paddingVertical: spacing.md },
  split: { flexDirection: 'row', alignItems: 'center', gap: 32, maxWidth: 980 },
  brandCol: { flex: 1, alignItems: 'center' },
  actionsSplit: { flex: 1 },
  title: { ...type.title, textAlign: 'center', marginTop: spacing.md },
  lead: {
    ...type.body,
    textAlign: 'center',
    color: colors.muted,
    marginTop: 12,
    marginBottom: 28,
  },
  actions: { width: '100%', maxWidth: 480, alignSelf: 'center' },
  read: {
    minHeight: 132,
    borderRadius: 28,
    backgroundColor: colors.studentAccent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 18,
    paddingHorizontal: 20,
    gap: 4,
  },
  readTablet: { minHeight: 156 },
  readTitle: { color: colors.primaryText, fontSize: 32, fontWeight: '800', textAlign: 'center' },
  readHint: { color: colors.primaryText, fontSize: 18, fontWeight: '600', textAlign: 'center' },
  gap: { height: 12 },
  gapWide: { height: 24 },
  teacher: {
    position: 'absolute',
    minWidth: 88,
    minHeight: 72,
    borderRadius: radii.md,
    backgroundColor: colors.teacherAccent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  teacherPressed: { opacity: 0.85 },
  teacherLabel: { color: colors.primaryText, fontWeight: '800', fontSize: 14 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  dialog: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.background,
    borderRadius: radii.md,
    padding: 20,
    gap: 8,
  },
  dialogTitle: { ...type.title, fontSize: 24 },
  dialogHint: { color: colors.muted, fontSize: 16, lineHeight: 22, marginBottom: 8 },
  input: {
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    padding: 12,
    fontSize: 18,
    color: colors.text,
    minHeight: 52,
    marginBottom: 8,
  },
  error: { color: colors.danger, marginBottom: 8, fontSize: 16 },
});

import type { ReactNode } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii } from '../theme';

const DEFAULT_COVER = require('../assets/lsb_brand.png');

type Props = {
  title: string;
  subtitle?: string;
  accessibilityLabel: string;
  onPress: () => void;
  accent?: string;
  badge?: ReactNode;
  footer?: ReactNode;
  coverUri?: string | null;
  /** Same outer size for every card in a grid. Extra text is kept to two lines. */
  uniform?: boolean;
};

export function ContentCard({
  title,
  subtitle,
  accessibilityLabel,
  onPress,
  accent = colors.studentAccent,
  badge,
  footer,
  coverUri,
  uniform = false,
}: Props) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.card,
        uniform ? styles.uniform : null,
        { borderLeftColor: accent, opacity: pressed ? 0.85 : 1 },
      ]}>
      <View style={styles.row}>
        <View style={[styles.coverWrap, uniform ? styles.coverWrapUniform : null, coverUri ? null : styles.coverWrapDefault]}>
          <Image
            source={coverUri ? { uri: coverUri } : DEFAULT_COVER}
            style={styles.cover}
            accessibilityLabel={
              coverUri ? `Capa de ${title}` : `Capa por defeito de ${title}, logótipo do Ler sem Barreiras`
            }
            resizeMode={coverUri ? 'cover' : 'contain'}
          />
        </View>
        <View style={styles.body}>
          <Text style={[styles.title, uniform ? styles.titleUniform : null]} numberOfLines={uniform ? 2 : undefined}>
            {title}
          </Text>
          {badge}
          {subtitle ? (
            <Text style={[styles.sub, uniform ? styles.subUniform : null]} numberOfLines={uniform ? 2 : undefined}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
      {footer ? <View style={uniform ? styles.footer : undefined}>{footer}</View> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: 22,
    minHeight: 88,
    borderLeftWidth: 8,
    gap: 10,
  },
  uniform: {
    width: '100%',
    height: 268,
    padding: 12,
    overflow: 'hidden',
  },
  footer: { marginTop: 'auto' },
  row: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  coverWrap: {
    width: 72,
    height: 72,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.secondary,
  },
  coverWrapDefault: {
    backgroundColor: colors.primary,
    padding: 8,
  },
  coverWrapUniform: { width: 48, height: 48, padding: 6 },
  cover: { width: '100%', height: '100%' },
  body: { gap: 8, flex: 1, minWidth: 0 },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
  titleUniform: { fontSize: 18, lineHeight: 22, height: 44 },
  sub: { fontSize: 16, color: colors.muted },
  subUniform: { fontSize: 14, lineHeight: 18, height: 36 },
});

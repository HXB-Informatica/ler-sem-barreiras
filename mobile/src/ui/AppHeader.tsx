import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, type } from '../theme';

type Props = {
  title: string;
  onBack: () => void;
  onAbout?: () => void;
  accessibilityBackLabel?: string;
  highContrast?: boolean;
  titleFontFamily?: string;
};

export function AppHeader({
  title,
  onBack,
  onAbout,
  accessibilityBackLabel = 'Voltar',
  highContrast = false,
  titleFontFamily,
}: Props) {
  const titleColor = highContrast ? colors.contrastFg : colors.text;
  const glyphColor = highContrast ? colors.contrastFg : colors.primaryDeep;
  const btnBg = highContrast ? '#2A2A2A' : colors.secondary;
  return (
    <View style={styles.bar}>
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel={accessibilityBackLabel}
        hitSlop={8}
        style={[styles.iconBtn, { backgroundColor: btnBg }]}>
        <Text style={[styles.backGlyph, { color: glyphColor }]} importantForAccessibility="no">
          ‹
        </Text>
      </Pressable>
      <Text
        style={[styles.title, { color: titleColor }, titleFontFamily ? { fontFamily: titleFontFamily } : null]}
        numberOfLines={2}
        accessibilityRole="header">
        {title}
      </Text>
      {onAbout ? (
        <Pressable
          onPress={onAbout}
          accessibilityRole="button"
          accessibilityLabel="Sobre o projeto"
          hitSlop={8}
          style={[styles.iconBtn, { backgroundColor: btnBg }]}>
          <Text style={[styles.infoGlyph, { color: glyphColor }]} importantForAccessibility="no">
            i
          </Text>
        </Pressable>
      ) : (
        <View style={styles.spacer} importantForAccessibility="no" accessibilityElementsHidden />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingVertical: 4,
    gap: 8,
  },
  iconBtn: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: 24,
    backgroundColor: colors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spacer: {
    minWidth: 48,
    minHeight: 48,
  },
  backGlyph: {
    fontSize: 34,
    lineHeight: 36,
    fontWeight: '700',
    color: colors.primaryDeep,
    marginTop: -2,
  },
  infoGlyph: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.primaryDeep,
  },
  title: {
    ...type.heading,
    flex: 1,
    fontSize: 20,
    textAlign: 'center',
  },
});

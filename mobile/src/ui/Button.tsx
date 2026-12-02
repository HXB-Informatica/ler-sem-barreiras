import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii } from '../theme';
import { useLayout } from './layout';

type Props = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'student' | 'teacher';
  icon?: ReactNode;
  stacked?: boolean;
  fill?: boolean;
  block?: boolean;
};

export function Button({
  label,
  onPress,
  disabled,
  accessibilityLabel,
  variant = 'primary',
  icon,
  stacked = false,
  fill = false,
  block = false,
}: Props) {
  const layout = useLayout();
  const minHeight = stacked ? (layout.isTablet ? 76 : 68) : layout.isTablet ? 64 : 56;
  const background =
    variant === 'secondary'
      ? colors.secondary
      : variant === 'danger'
        ? colors.danger
        : variant === 'ghost'
          ? 'transparent'
          : variant === 'student'
            ? colors.studentAccent
            : variant === 'teacher'
              ? colors.teacherAccent
              : colors.primary;
  const color =
    variant === 'secondary' || variant === 'ghost' ? colors.primaryDeep : colors.primaryText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        {
          backgroundColor: background,
          opacity: disabled ? 0.5 : 1,
          minHeight,
          paddingHorizontal: stacked ? 6 : 16,
          flex: fill ? 1 : undefined,
          width: block ? '100%' : undefined,
          alignSelf: block ? 'stretch' : undefined,
        },
        variant === 'ghost' ? styles.ghost : null,
      ]}>
      <View style={[styles.content, stacked && styles.stacked, block && styles.blockContent]}>
        {icon ? (
          <View style={styles.icon} importantForAccessibility="no" accessibilityElementsHidden>
            {icon}
          </View>
        ) : null}
        <Text
          style={[styles.label, { color }, stacked && styles.stackedLabel, block && styles.blockLabel]}
          numberOfLines={2}
          adjustsFontSizeToFit={stacked}
          minimumFontScale={0.85}
          maxFontSizeMultiplier={1.3}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 56,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  stacked: {
    flexDirection: 'column',
    gap: 4,
  },
  icon: {
    width: 28,
    height: 28,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghost: {
    borderWidth: 1,
    borderColor: colors.sky,
  },
  label: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  stackedLabel: {
    fontSize: 13,
    lineHeight: 16,
  },
  blockContent: { width: '100%', paddingHorizontal: 4 },
  blockLabel: { flexShrink: 1 },
});

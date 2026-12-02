import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { STORY_LETTERS } from '../core/storyLetters';
import { colors, radii, type } from '../theme';
import { useLayout } from './layout';

type Props = {
  available: ReadonlySet<string>;
  selected: string | null;
  onSelect: (letter: string | null) => void;
  tone?: 'student' | 'teacher';
};

const FIRST_ROW = STORY_LETTERS.slice(0, 13);
const SECOND_ROW = STORY_LETTERS.slice(13);

export function LetterFilter({ available, selected, onSelect, tone = 'student' }: Props) {
  const layout = useLayout();
  const accent = tone === 'teacher' ? colors.teacherAccent : colors.studentAccent;
  const keyHeight = layout.isTablet ? 46 : 52;

  const renderLetter = (letter: string, stretch: boolean) => {
    const enabled = available.has(letter);
    const on = selected === letter;
    return (
      <Pressable
        key={letter}
        accessibilityRole="button"
        accessibilityLabel={enabled ? `Histórias com a letra ${letter}` : `Não há histórias com a letra ${letter}`}
        accessibilityState={{ selected: on, disabled: !enabled }}
        disabled={!enabled}
        onPress={() => onSelect(on ? null : letter)}
        style={({ pressed }) => [
          styles.key,
          stretch ? styles.keyStretch : styles.keyFixed,
          { height: keyHeight },
          on ? { backgroundColor: accent } : enabled ? styles.off : styles.disabled,
          pressed && enabled ? styles.pressed : null,
        ]}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          style={[styles.keyText, on ? styles.onText : enabled ? styles.offText : styles.disabledText]}>
          {letter}
        </Text>
      </Pressable>
    );
  };

  return (
    <View accessibilityLabel="Filtrar histórias por letra">
      <View style={styles.heading}>
        <Text style={styles.hint} maxFontSizeMultiplier={1.4}>
          Escolhe uma letra
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Mostrar todas as histórias"
          accessibilityState={{ selected: selected == null }}
          onPress={() => onSelect(null)}
          style={({ pressed }) => [
            styles.all,
            { height: keyHeight, backgroundColor: selected == null ? accent : colors.secondary },
            pressed ? styles.pressed : null,
          ]}>
          <Text style={[styles.allText, selected == null ? styles.onText : styles.offText]}>Todas</Text>
        </Pressable>
      </View>
      {layout.isTablet ? (
        <View style={styles.rows}>
          <View style={styles.row}>{FIRST_ROW.map(letter => renderLetter(letter, true))}</View>
          <View style={styles.row}>{SECOND_ROW.map(letter => renderLetter(letter, true))}</View>
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scroll}>
          {STORY_LETTERS.map(letter => renderLetter(letter, false))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 8 },
  hint: { ...type.meta, fontWeight: '700', flex: 1 },
  rows: { gap: 6 },
  row: { flexDirection: 'row', gap: 6 },
  scroll: { gap: 6, paddingBottom: 2 },
  all: {
    minWidth: 84,
    paddingHorizontal: 12,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  key: {
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  keyStretch: { flex: 1, minWidth: 0 },
  keyFixed: { minWidth: 44 },
  off: { backgroundColor: colors.secondary },
  disabled: { backgroundColor: colors.surface },
  pressed: { opacity: 0.82 },
  allText: { fontSize: 16, fontWeight: '800' },
  keyText: { fontSize: 18, fontWeight: '800' },
  onText: { color: colors.primaryText },
  offText: { color: colors.primaryDeep },
  disabledText: { color: colors.muted, opacity: 0.45 },
});

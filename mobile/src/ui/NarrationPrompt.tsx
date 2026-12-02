import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { paceWordIndex, READING_PACES, type ReadingPaceId } from '../core/readingPace';
import { tokenize } from '../core/tokenizer';
import { colors, radii } from '../theme';

type Props = {
  text: string;
  recording: boolean;
  expanded?: boolean;
};

type WordBox = { word: string; index: number };

export function NarrationPrompt({ text, recording, expanded = false }: Props) {
  const [guide, setGuide] = useState(true);
  const [pace, setPace] = useState<ReadingPaceId>('steady');
  const [active, setActive] = useState(-1);
  const [areaWidth, setAreaWidth] = useState(0);
  const words = useMemo(() => tokenize(text).map(token => token.original), [text]);
  const wordsPerMinute = READING_PACES.find(item => item.id === pace)?.wordsPerMinute ?? 100;
  const scroller = useRef<ScrollView>(null);
  const viewportHeight = useRef(0);
  const lineOffsets = useRef<Record<number, number>>({});
  const activeRef = useRef(-1);
  const lastScroll = useRef(-1);
  activeRef.current = active;

  const scrollToLine = (lineIndex: number) => {
    const lineY = lineOffsets.current[lineIndex];
    const height = viewportHeight.current;
    if (lineY == null || height <= 0) {
      return;
    }
    const y = Math.max(0, lineY - height / 2 + 24);
    if (Math.abs(y - lastScroll.current) < 24) {
      return;
    }
    lastScroll.current = y;
    scroller.current?.scrollTo({ y, animated: true });
  };

  const lines = useMemo(() => packLines(words, areaWidth), [words, areaWidth]);

  useEffect(() => {
    if (!recording || !guide || words.length === 0) {
      setActive(-1);
      return;
    }
    const started = Date.now();
    const tick = () => {
      const next = paceWordIndex(Date.now() - started, wordsPerMinute, words.length);
      setActive(current => (current === next ? current : next));
    };
    tick();
    const timer = setInterval(tick, 80);
    return () => clearInterval(timer);
  }, [recording, guide, words.length, wordsPerMinute]);

  useEffect(() => {
    if (!recording || !guide || active < 0) {
      lastScroll.current = -1;
      return;
    }
    const lineIndex = lines.findIndex(line => line.some(item => item.index === active));
    if (lineIndex >= 0) {
      scrollToLine(lineIndex);
    }
  }, [active, recording, guide, lines]);

  return (
    <View
      style={styles.card}
      onLayout={event => {
        const next = Math.floor(event.nativeEvent.layout.width - 24);
        setAreaWidth(current => (Math.abs(current - next) < 4 ? current : next));
      }}>
      <View style={styles.header}>
        <Text style={styles.title}>Texto para gravar</Text>
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>{guide ? 'Ritmo ligado' : 'Ritmo desligado'}</Text>
          <Switch
            value={guide}
            onValueChange={setGuide}
            disabled={recording}
            accessibilityLabel="Acender as palavras ao ritmo da leitura"
            accessibilityState={{ disabled: recording }}
          />
        </View>
      </View>
      {guide ? (
        <View style={[styles.paces, recording ? styles.locked : null]} pointerEvents={recording ? 'none' : 'auto'}>
          {READING_PACES.map(item => {
            const selected = item.id === pace;
            return (
              <Pressable
                key={item.id}
                onPress={() => {
                  if (!recording) {
                    setPace(item.id);
                  }
                }}
                disabled={recording}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled: recording }}
                accessibilityLabel={`${item.label}, ${item.wordsPerMinute} palavras por minuto`}
                style={[styles.pace, selected ? styles.paceOn : null]}>
                <Text style={[styles.paceLabel, selected ? styles.paceLabelOn : null]}>
                  {item.label}
                  {'\n'}
                  {item.wordsPerMinute}/min
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Text style={styles.hint}>O texto fica visível, sem marcar palavras.</Text>
      )}
      <ScrollView
        ref={scroller}
        style={expanded ? styles.scrollTall : styles.scroll}
        contentContainerStyle={styles.lines}
        nestedScrollEnabled
        persistentScrollbar
        showsVerticalScrollIndicator
        onLayout={event => {
          viewportHeight.current = event.nativeEvent.layout.height;
        }}>
        {words.length === 0 ? (
          <Text style={styles.hint}>Escreva o texto no passo anterior.</Text>
        ) : (
          lines.map((line, lineIndex) => (
            <View
              key={`line-${line[0]?.index ?? lineIndex}`}
              style={styles.line}
              onLayout={event => {
                lineOffsets.current[lineIndex] = event.nativeEvent.layout.y;
                if (line.some(item => item.index === activeRef.current)) {
                  scrollToLine(lineIndex);
                }
              }}>
              {line.map(item => {
                const lit = guide && recording && item.index === active;
                return (
                  <View key={`${item.index}-${item.word}`} style={[styles.chip, lit ? styles.chipLit : null]}>
                    <Text style={[styles.word, lit ? styles.wordLit : null]}>{item.word}</Text>
                  </View>
                );
              })}
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

function packLines(words: string[], width: number): WordBox[][] {
  if (words.length === 0) {
    return [];
  }
  const max = width > 40 ? width : 280;
  const lines: WordBox[][] = [];
  let line: WordBox[] = [];
  let used = 0;
  words.forEach((word, index) => {
    const chip = Math.min(max, Math.ceil(word.length * 13 + 18));
    if (line.length > 0 && used + chip > max) {
      lines.push(line);
      line = [];
      used = 0;
    }
    line.push({ word, index });
    used += chip + 8;
  });
  if (line.length > 0) {
    lines.push(line);
  }
  return lines;
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    width: '100%',
    minWidth: 0,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: 12,
    gap: 10,
    borderWidth: 1,
    borderColor: colors.secondary,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { color: colors.text, fontSize: 18, fontWeight: '800', flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  switchLabel: { color: colors.muted, fontSize: 14, fontWeight: '700' },
  paces: { flexDirection: 'row', gap: 8 },
  locked: { opacity: 0.72 },
  pace: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: radii.sm,
    paddingVertical: 8,
    alignItems: 'center',
  },
  paceOn: { backgroundColor: colors.primary },
  paceLabel: { textAlign: 'center', color: colors.primaryDeep, fontWeight: '700' },
  paceLabelOn: { color: colors.primaryText },
  hint: { color: colors.muted, fontSize: 15, lineHeight: 22 },
  scroll: { height: 220, alignSelf: 'stretch' },
  scrollTall: { height: 360, alignSelf: 'stretch' },
  lines: { gap: 8, paddingBottom: 12 },
  line: { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', gap: 8 },
  chip: { borderRadius: 6, paddingHorizontal: 4, paddingVertical: 2 },
  chipLit: { backgroundColor: colors.yellow },
  word: { fontSize: 22, lineHeight: 32, color: colors.text },
  wordLit: { color: '#111111', fontWeight: '800' },
});

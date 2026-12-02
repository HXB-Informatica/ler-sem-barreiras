import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { PresentationMode, ReadingContent } from '../core/models';
import { currentWordIndex } from '../core/timeValidator';
import { audioBridge } from '../native/bridge';
import type { ContentRepository } from '../storage/contentRepository';
import { colors } from '../theme';
import { AccessibilityMenu } from '../ui/AccessibilityMenu';
import { AppHeader } from '../ui/AppHeader';
import { Button } from '../ui/Button';
import { nextTypeface, typefaceFamily, type ReaderTypeface } from '../ui/readerFonts';
import {
  IconFullText,
  IconPause,
  IconPlay,
  IconProgressive,
  IconRestart,
  IconSingleWord,
} from '../ui/ControlIcons';

type Props = {
  repository: ContentRepository;
  contentId: string;
  onBack: () => void;
};

const FONT_STEPS = [1.1, 1.4, 1.8, 2.2];
const SPACING_STEPS = [0, 1.6, 3.2];

export function ReaderScreen({ repository, contentId, onBack }: Props) {
  const [content, setContent] = useState<ReadingContent | null>(null);
  const [mode, setMode] = useState<PresentationMode>('FULL_TEXT');
  const [fontIndex, setFontIndex] = useState(1);
  const [highContrast, setHighContrast] = useState(false);
  const [spacingIndex, setSpacingIndex] = useState(0);
  const [wideLines, setWideLines] = useState(false);
  const [alignLeft, setAlignLeft] = useState(false);
  const [typeface, setTypeface] = useState<ReaderTypeface>('system');
  const [a11yOpen, setA11yOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [wordIndex, setWordIndex] = useState(-1);
  const [missingAudio, setMissingAudio] = useState(false);
  const contentRef = useRef(content);
  contentRef.current = content;
  const wordIndexRef = useRef(-1);
  const { width, height } = useWindowDimensions();
  const isTablet = Math.min(width, height) >= 600;
  const landscape = width > height;

  useEffect(() => {
    repository.get(contentId).then(item => {
      setContent(item);
      setMissingAudio(!item?.audioRelativePath);
    });
  }, [contentId, repository]);

  useEffect(() => {
    return () => {
      audioBridge.stop().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!playing) {
      return;
    }
    const timer = setInterval(() => {
      audioBridge.status().then(status => {
        const item = contentRef.current;
        const next = item ? currentWordIndex(item.words, status.positionMs) : -1;
        if (next !== wordIndexRef.current) {
          wordIndexRef.current = next;
          setWordIndex(next);
        }
        if (!status.playing) {
          setPlaying(false);
        }
      });
    }, 80);
    return () => clearInterval(timer);
  }, [playing]);

  const foreground = highContrast ? colors.contrastFg : colors.text;
  const background = highContrast ? colors.contrastBg : colors.background;
  const highlight = highContrast ? colors.contrastHighlight : colors.yellow;
  const fontSize = 24 * FONT_STEPS[fontIndex];
  const letterSpacing = SPACING_STEPS[spacingIndex];
  const lineHeight = fontSize * (wideLines ? 2.2 : 1.5);
  const fontFamily = typefaceFamily(typeface);
  const fontFamilyBold = typefaceFamily(typeface, true) ?? fontFamily;

  const play = async () => {
    if (!content?.audioRelativePath) {
      return;
    }
    try {
      await audioBridge.play(content.audioRelativePath);
      setPlaying(true);
    } catch (error) {
      setPlaying(false);
      setMissingAudio(true);
      Alert.alert('Narração', error instanceof Error ? error.message : 'Não foi possível ouvir a narração.');
    }
  };

  const pause = async () => {
    await audioBridge.pause();
    setPlaying(false);
  };

  const restart = async () => {
    if (!content?.audioRelativePath) {
      return;
    }
    await audioBridge.seek(0);
    await audioBridge.play(content.audioRelativePath);
    wordIndexRef.current = 0;
    setWordIndex(0);
    setPlaying(true);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: background }]}>
      <View style={styles.pad}>
        <AppHeader
          title={content?.title ?? 'Leitura'}
          onBack={onBack}
          highContrast={highContrast}
          titleFontFamily={fontFamily}
        />
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.surface,
          { paddingHorizontal: isTablet ? 40 : 20, maxWidth: landscape && isTablet ? 980 : undefined, alignSelf: 'center', width: '100%' },
        ]}
        accessibilityLiveRegion="polite">
        {content ? (
          <ReadingSurface
            content={content}
            mode={mode}
            currentIndex={wordIndex}
            fontSize={fontSize}
            letterSpacing={letterSpacing}
            lineHeight={lineHeight}
            alignLeft={alignLeft}
            fontFamily={fontFamily}
            fontFamilyBold={fontFamilyBold}
            foreground={foreground}
            highlight={highlight}
          />
        ) : (
          <Text style={[{ color: foreground }, fontFamily ? { fontFamily } : null]}>A carregar…</Text>
        )}
      </ScrollView>
      <View
        style={[
          styles.controls,
          {
            maxWidth: isTablet ? 880 : undefined,
            alignSelf: 'center',
            width: '100%',
            paddingRight: isTablet ? 12 : 96,
          },
        ]}>
        <View style={styles.row}>
          <ModeChip
            label="Texto"
            active={mode === 'FULL_TEXT'}
            onPress={() => setMode('FULL_TEXT')}
            accessibilityLabel="Modo texto completo"
            icon={<IconFullText color={mode === 'FULL_TEXT' ? colors.primaryText : colors.primaryDeep} />}
          />
          <ModeChip
            label="Palavra"
            active={mode === 'SINGLE_WORD'}
            onPress={() => setMode('SINGLE_WORD')}
            accessibilityLabel="Modo uma palavra de cada vez"
            icon={<IconSingleWord color={mode === 'SINGLE_WORD' ? colors.primaryText : colors.primaryDeep} />}
          />
          <ModeChip
            label="Progressiva"
            active={mode === 'PROGRESSIVE'}
            onPress={() => setMode('PROGRESSIVE')}
            accessibilityLabel="Modo leitura progressiva"
            icon={<IconProgressive color={mode === 'PROGRESSIVE' ? colors.primaryText : colors.primaryDeep} />}
          />
        </View>
        {missingAudio ? (
          <Text style={styles.err}>Este conteúdo não tem áudio neste tablet.</Text>
        ) : null}
        <View style={styles.row}>
          <View style={styles.flex}>
            <Button
              label={playing ? 'Pausar' : 'Ouvir'}
              icon={
                playing ? (
                  <IconPause color={colors.primaryText} />
                ) : (
                  <IconPlay color={colors.primaryText} />
                )
              }
              onPress={playing ? pause : play}
              disabled={missingAudio}
              accessibilityLabel={playing ? 'Pausar a narração' : 'Ouvir a narração'}
            />
          </View>
          <View style={styles.flex}>
            <Button
              label="Recomeçar"
              icon={<IconRestart color={colors.primaryDeep} />}
              onPress={restart}
              disabled={missingAudio}
              variant="secondary"
              accessibilityLabel="Recomeçar a narração do início"
            />
          </View>
        </View>
      </View>
      <AccessibilityMenu
        open={a11yOpen}
        onToggleOpen={() => setA11yOpen(value => !value)}
        settings={{
          fontIndex,
          fontSteps: FONT_STEPS.length,
          highContrast,
          letterSpacing,
          wideLines,
          alignLeft,
          typeface,
        }}
        onCycleFont={() => setFontIndex(index => (index + 1) % FONT_STEPS.length)}
        onToggleContrast={() => setHighContrast(value => !value)}
        onCycleSpacing={() => setSpacingIndex(index => (index + 1) % SPACING_STEPS.length)}
        onToggleWideLines={() => setWideLines(value => !value)}
        onToggleAlignLeft={() => setAlignLeft(value => !value)}
        onCycleTypeface={() => setTypeface(nextTypeface)}
      />
    </SafeAreaView>
  );
}

function ModeChip({
  label,
  active,
  onPress,
  accessibilityLabel,
  icon,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  icon: ReactNode;
}) {
  return (
    <View style={styles.flex}>
      <Button
        label={label}
        stacked
        icon={icon}
        onPress={onPress}
        variant={active ? 'primary' : 'secondary'}
        accessibilityLabel={`${accessibilityLabel}${active ? ', seleccionado' : ''}`}
      />
    </View>
  );
}

const ReadingSurface = memo(function ReadingSurface({
  content,
  mode,
  currentIndex,
  fontSize,
  letterSpacing,
  lineHeight,
  alignLeft,
  fontFamily,
  fontFamilyBold,
  foreground,
  highlight,
}: {
  content: ReadingContent;
  mode: PresentationMode;
  currentIndex: number;
  fontSize: number;
  letterSpacing: number;
  lineHeight: number;
  alignLeft: boolean;
  fontFamily?: string;
  fontFamilyBold?: string;
  foreground: string;
  highlight: string;
}) {
  const words = content.words;
  const align = alignLeft ? 'left' : 'center';
  const gap = letterSpacing > 0 ? '  ' : ' ';
  if (words.length === 0) {
    return (
      <Text
        style={{
          color: foreground,
          fontSize,
          lineHeight,
          letterSpacing,
          textAlign: align,
          fontFamily,
        }}>
        {content.text}
      </Text>
    );
  }
  if (mode === 'SINGLE_WORD') {
    const word = words[Math.max(0, currentIndex)]?.text ?? content.text;
    return (
      <Text
        accessibilityLabel={`Palavra actual: ${word}`}
        style={{
          color: foreground,
          fontSize: fontSize + 10,
          fontWeight: fontFamilyBold ? undefined : '700',
          fontFamily: fontFamilyBold ?? fontFamily,
          letterSpacing,
          textAlign: 'center',
          backgroundColor: highlight,
          overflow: 'hidden',
          padding: 12,
          alignSelf: alignLeft ? 'flex-start' : 'center',
        }}>
        {word}
      </Text>
    );
  }
  const visible = mode === 'PROGRESSIVE' ? words.slice(0, Math.max(1, currentIndex + 1)) : words;
  return (
    <Text
      style={{
        color: foreground,
        fontSize,
        lineHeight,
        letterSpacing,
        textAlign: align,
        width: '100%',
        fontFamily,
      }}>
      {visible.map((word, index) => {
        const active = index === currentIndex;
        return (
          <Text
            key={word.id || `${index}-${word.startChar}`}
            accessibilityLabel={active ? `Palavra actual: ${word.text}` : undefined}
            style={
              active
                ? {
                    backgroundColor: highlight,
                    color: '#111111',
                    fontWeight: fontFamilyBold ? undefined : '800',
                    fontFamily: fontFamilyBold ?? fontFamily,
                    textDecorationLine: 'underline',
                  }
                : undefined
            }>
            {word.text}
            {index < visible.length - 1 ? gap : ''}
          </Text>
        );
      })}
    </Text>
  );
});

const styles = StyleSheet.create({
  safe: { flex: 1 },
  pad: { paddingHorizontal: 12 },
  surface: { paddingHorizontal: 20, paddingBottom: 16, flexGrow: 1, justifyContent: 'center' },
  controls: { padding: 12, paddingRight: 96, gap: 10 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  err: { color: colors.danger },
});

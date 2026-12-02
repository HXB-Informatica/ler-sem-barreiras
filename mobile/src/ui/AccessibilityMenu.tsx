import { useMemo, useRef, useState, type ReactNode } from 'react';
import { PanResponder, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radii } from '../theme';
import {
  IconAccessibility,
  IconAlignLeft,
  IconClose,
  IconContrast,
  IconFontSize,
  IconLineHeight,
  IconSpacing,
  IconTypeface,
} from './ControlIcons';
import { useLayout } from './layout';
import { typefaceLabel, type ReaderTypeface } from './readerFonts';

export type ReaderA11ySettings = {
  fontIndex: number;
  fontSteps: number;
  highContrast: boolean;
  letterSpacing: number;
  wideLines: boolean;
  alignLeft: boolean;
  typeface: ReaderTypeface;
};

type Props = {
  open: boolean;
  onToggleOpen: () => void;
  settings: ReaderA11ySettings;
  onCycleFont: () => void;
  onToggleContrast: () => void;
  onCycleSpacing: () => void;
  onToggleWideLines: () => void;
  onToggleAlignLeft: () => void;
  onCycleTypeface: () => void;
};

const MOVE_THRESHOLD = 12;

export function AccessibilityMenu({
  open,
  onToggleOpen,
  settings,
  onCycleFont,
  onToggleContrast,
  onCycleSpacing,
  onToggleWideLines,
  onToggleAlignLeft,
  onCycleTypeface,
}: Props) {
  const layout = useLayout();
  const insets = useSafeAreaInsets();
  const fabSize = layout.isTablet ? 72 : 64;
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const posRef = useRef(pos);
  posRef.current = pos;
  const boxRef = useRef(box);
  boxRef.current = box;
  const fabSizeRef = useRef(fabSize);
  fabSizeRef.current = fabSize;
  const onToggleRef = useRef(onToggleOpen);
  onToggleRef.current = onToggleOpen;
  const movedRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0 });

  const clamp = (x: number, y: number, w = boxRef.current.w, h = boxRef.current.h, size = fabSizeRef.current) => {
    const maxX = Math.max(8, w - size - 8);
    const maxY = Math.max(8, h - size - 8);
    return { x: Math.min(maxX, Math.max(8, x)), y: Math.min(maxY, Math.max(8, y)) };
  };

  const fallback = () => {
    const size = fabSizeRef.current;
    const measured = boxRef.current;
    const w = measured.w > 0 ? measured.w : layout.width - insets.left - insets.right;
    const h = measured.h > 0 ? measured.h : layout.height - insets.top - insets.bottom;
    return clamp(w - size - 16, h - size - (layout.isTablet ? 88 : 24), w, h, size);
  };

  const current = pos ?? fallback();
  const areaW = box.w > 0 ? box.w : layout.width;
  const areaH = box.h > 0 ? box.h : layout.height;
  const sheetWidth = layout.isTablet ? 420 : Math.min(340, Math.max(280, areaW - 32));
  const sheetHeight = 520;
  let sheetLeft = current.x + fabSize - sheetWidth;
  sheetLeft = Math.min(Math.max(12, sheetLeft), Math.max(12, box.w - sheetWidth - 12));
  let sheetTop = current.y - sheetHeight - 12;
  if (sheetTop < 12) {
    sheetTop = Math.min(current.y + fabSize + 12, Math.max(12, box.h - sheetHeight - 12));
  }

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dx) > 2 || Math.abs(gesture.dy) > 2,
        onPanResponderGrant: () => {
          movedRef.current = false;
          startRef.current = posRef.current ?? fallback();
        },
        onPanResponderMove: (_, gesture) => {
          if (Math.hypot(gesture.dx, gesture.dy) > MOVE_THRESHOLD) {
            movedRef.current = true;
          }
          setPos(clamp(startRef.current.x + gesture.dx, startRef.current.y + gesture.dy));
        },
        onPanResponderRelease: () => {
          if (!movedRef.current) {
            onToggleRef.current();
          }
        },
        onPanResponderTerminate: () => undefined,
      }),
    [layout.isTablet],
  );

  const ink = colors.primaryText;
  return (
    <View
      style={[
        styles.overlay,
        {
          width: layout.width,
          height: layout.height,
        },
      ]}
      pointerEvents="box-none"
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) {
          setBox({ w: width, h: height });
        }
      }}>
      {open ? (
        <Pressable
          style={styles.backdrop}
          onPress={onToggleOpen}
          accessibilityRole="button"
          accessibilityLabel="Fechar menu de acessibilidade"
        />
      ) : null}
      {open ? (
        <View
          style={[
            styles.sheet,
            {
              top: sheetTop,
              left: sheetLeft,
              width: sheetWidth,
              backgroundColor: settings.highContrast ? colors.contrastBg : colors.surface,
              borderColor: settings.highContrast ? colors.contrastFg : colors.sky,
            },
          ]}
          accessibilityViewIsModal>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={styles.sheetScroll}
            contentContainerStyle={styles.sheetContent}>
          <Text
            style={[styles.title, { color: settings.highContrast ? colors.contrastFg : colors.text }]}
            accessibilityRole="header">
            Acessibilidade
          </Text>
          <OptionRow
            label="Letra"
            hint={`Tamanho ${settings.fontIndex + 1} de ${settings.fontSteps}`}
            icon={<IconFontSize color={colors.primaryDeep} />}
            onPress={onCycleFont}
            contrast={settings.highContrast}
          />
          <OptionRow
            label="Fonte"
            hint={typefaceLabel(settings.typeface)}
            icon={<IconTypeface color={colors.primaryDeep} />}
            onPress={onCycleTypeface}
            contrast={settings.highContrast}
          />
          <OptionRow
            label="Contraste"
            hint={settings.highContrast ? 'Elevado' : 'Normal'}
            icon={<IconContrast color={colors.primaryDeep} />}
            onPress={onToggleContrast}
            contrast={settings.highContrast}
            switchValue={settings.highContrast}
          />
          <OptionRow
            label="Espaço"
            hint={settings.letterSpacing > 0 ? 'Letras mais separadas' : 'Espaço normal'}
            icon={<IconSpacing color={colors.primaryDeep} />}
            onPress={onCycleSpacing}
            contrast={settings.highContrast}
          />
          <OptionRow
            label="Linhas"
            hint={settings.wideLines ? 'Mais espaço entre linhas' : 'Espaço normal'}
            icon={<IconLineHeight color={colors.primaryDeep} />}
            onPress={onToggleWideLines}
            contrast={settings.highContrast}
            switchValue={settings.wideLines}
          />
          <OptionRow
            label="Esquerda"
            hint={settings.alignLeft ? 'Texto alinhado à esquerda' : 'Texto ao centro'}
            icon={<IconAlignLeft color={colors.primaryDeep} />}
            onPress={onToggleAlignLeft}
            contrast={settings.highContrast}
            switchValue={settings.alignLeft}
          />
          </ScrollView>
        </View>
      ) : null}
      <View
        {...pan.panHandlers}
        style={[
          styles.fab,
          {
            width: fabSize,
            height: fabSize,
            borderRadius: fabSize / 2,
            left: current.x,
            top: current.y,
            backgroundColor: open ? colors.primaryDeep : colors.purple,
          },
        ]}
        accessible
        accessibilityRole="button"
        accessibilityLabel={open ? 'Fechar menu de acessibilidade' : 'Abrir menu de acessibilidade'}
        accessibilityHint="Arraste para mover o botão no ecrã">
        {open ? <IconClose color={ink} /> : <IconAccessibility color={ink} />}
      </View>
    </View>
  );
}

function OptionRow({
  label,
  hint,
  icon,
  onPress,
  contrast,
  switchValue,
}: {
  label: string;
  hint: string;
  icon: ReactNode;
  onPress: () => void;
  contrast: boolean;
  switchValue?: boolean;
}) {
  const fg = contrast ? colors.contrastFg : colors.text;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${hint}`}
      style={[styles.option, { backgroundColor: contrast ? '#222222' : colors.secondary }]}>
      <View style={styles.optionIcon}>{icon}</View>
      <View style={styles.optionText}>
        <Text style={[styles.optionLabel, { color: fg }]}>{label}</Text>
        <Text style={[styles.optionHint, { color: contrast ? '#DDDDDD' : colors.muted }]}>{hint}</Text>
      </View>
      {switchValue !== undefined ? (
        <Switch value={switchValue} onValueChange={() => onPress()} accessibilityElementsHidden />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    zIndex: 20,
    elevation: 20,
  },
  fab: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
  },
  sheet: {
    position: 'absolute',
    borderRadius: radii.lg,
    borderWidth: 2,
    padding: 16,
    gap: 10,
    elevation: 8,
    maxHeight: '86%',
  },
  sheetScroll: { maxHeight: 520 },
  sheetContent: { gap: 10, paddingBottom: 4 },
  title: {
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 4,
  },
  option: {
    minHeight: 64,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  optionIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionText: { flex: 1, minWidth: 0 },
  optionLabel: { fontSize: 20, fontWeight: '800' },
  optionHint: { fontSize: 15, marginTop: 2 },
});

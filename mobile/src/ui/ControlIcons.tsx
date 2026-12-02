import { StyleSheet, Text, View } from 'react-native';

type IconProps = { color: string };

export function IconFullText({ color }: IconProps) {
  return (
    <View style={styles.block} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.line, { backgroundColor: color, width: 22 }]} />
      <View style={[styles.line, { backgroundColor: color, width: 16 }]} />
      <View style={[styles.line, { backgroundColor: color, width: 20 }]} />
    </View>
  );
}

export function IconSingleWord({ color }: IconProps) {
  return (
    <View style={[styles.wordBox, { borderColor: color }]} accessibilityElementsHidden importantForAccessibility="no">
      <Text style={[styles.wordLetter, { color }]}>A</Text>
    </View>
  );
}

export function IconProgressive({ color }: IconProps) {
  return (
    <View style={styles.bars} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.bar, { backgroundColor: color, height: 8 }]} />
      <View style={[styles.bar, { backgroundColor: color, height: 14 }]} />
      <View style={[styles.bar, { backgroundColor: color, height: 22 }]} />
    </View>
  );
}

export function IconFontSize({ color }: IconProps) {
  return (
    <View style={styles.fontRow} accessibilityElementsHidden importantForAccessibility="no">
      <Text style={[styles.fontSmall, { color }]}>A</Text>
      <Text style={[styles.fontLarge, { color }]}>A</Text>
    </View>
  );
}

export function IconContrast({ color }: IconProps) {
  return (
    <View style={[styles.circle, { borderColor: color }]} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.circleHalf, { backgroundColor: color }]} />
    </View>
  );
}

export function IconPlay({ color }: IconProps) {
  return (
    <View
      style={[styles.play, { borderLeftColor: color }]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

export function IconPause({ color }: IconProps) {
  return (
    <View style={styles.pauseRow} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.pauseBar, { backgroundColor: color }]} />
      <View style={[styles.pauseBar, { backgroundColor: color }]} />
    </View>
  );
}

export function IconRestart({ color }: IconProps) {
  return (
    <View style={styles.restart} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.restartRing, { borderColor: color }]} />
      <View style={[styles.restartArrow, { borderTopColor: color }]} />
    </View>
  );
}

export function IconAccessibility({ color }: IconProps) {
  return (
    <View style={styles.a11y} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.a11yHead, { backgroundColor: color }]} />
      <View style={[styles.a11yArms, { backgroundColor: color }]} />
      <View style={[styles.a11yBody, { backgroundColor: color }]} />
    </View>
  );
}

export function IconClose({ color }: IconProps) {
  return (
    <View style={styles.closeBox} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.closeBar, styles.closeA, { backgroundColor: color }]} />
      <View style={[styles.closeBar, styles.closeB, { backgroundColor: color }]} />
    </View>
  );
}

export function IconSpacing({ color }: IconProps) {
  return (
    <View style={styles.spaceRow} accessibilityElementsHidden importantForAccessibility="no">
      <Text style={[styles.spaceLetter, { color }]}>A</Text>
      <View style={[styles.spaceGap, { backgroundColor: color }]} />
      <Text style={[styles.spaceLetter, { color }]}>A</Text>
    </View>
  );
}

export function IconLineHeight({ color }: IconProps) {
  return (
    <View style={styles.lineBox} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.line, { backgroundColor: color, width: 20 }]} />
      <View style={{ height: 6 }} />
      <View style={[styles.line, { backgroundColor: color, width: 16 }]} />
    </View>
  );
}

export function IconTypeface({ color }: IconProps) {
  return (
    <View style={styles.fontRow} accessibilityElementsHidden importantForAccessibility="no">
      <Text style={[styles.fontLarge, { color, fontSize: 18, lineHeight: 20 }]}>Aa</Text>
    </View>
  );
}

export function IconAlignLeft({ color }: IconProps) {
  return (
    <View style={styles.block} accessibilityElementsHidden importantForAccessibility="no">
      <View style={[styles.line, { backgroundColor: color, width: 22 }]} />
      <View style={[styles.line, { backgroundColor: color, width: 14 }]} />
      <View style={[styles.line, { backgroundColor: color, width: 18 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { width: 24, height: 20, justifyContent: 'space-between' },
  line: { height: 3, borderRadius: 2 },
  wordBox: {
    minWidth: 24,
    height: 24,
    borderWidth: 2,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  wordLetter: { fontSize: 14, fontWeight: '800', lineHeight: 16 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 22 },
  bar: { width: 6, borderRadius: 2 },
  fontRow: { flexDirection: 'row', alignItems: 'flex-end', height: 22 },
  fontSmall: { fontSize: 12, fontWeight: '800', lineHeight: 14 },
  fontLarge: { fontSize: 20, fontWeight: '800', lineHeight: 22, marginLeft: 1 },
  circle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  circleHalf: { width: 9, height: 18 },
  play: {
    width: 0,
    height: 0,
    marginLeft: 4,
    borderTopWidth: 8,
    borderBottomWidth: 8,
    borderLeftWidth: 14,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  pauseRow: { flexDirection: 'row', gap: 4, height: 18, alignItems: 'center' },
  pauseBar: { width: 5, height: 18, borderRadius: 1 },
  restart: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  restartRing: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2.5,
    borderRightColor: 'transparent',
  },
  restartArrow: {
    position: 'absolute',
    top: 1,
    right: 2,
    width: 0,
    height: 0,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderTopWidth: 6,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  a11y: { width: 32, height: 32, alignItems: 'center' },
  a11yHead: { width: 10, height: 10, borderRadius: 5, marginTop: 1 },
  a11yArms: { width: 24, height: 5, borderRadius: 2, marginTop: 3 },
  a11yBody: { width: 7, height: 13, borderRadius: 2, marginTop: 1 },
  closeBox: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  closeBar: { position: 'absolute', width: 18, height: 3, borderRadius: 2 },
  closeA: { transform: [{ rotate: '45deg' }] },
  closeB: { transform: [{ rotate: '-45deg' }] },
  spaceRow: { flexDirection: 'row', alignItems: 'center', height: 22 },
  spaceLetter: { fontSize: 16, fontWeight: '800', lineHeight: 18 },
  spaceGap: { width: 6, height: 3, marginHorizontal: 2, borderRadius: 1 },
  lineBox: { width: 22, height: 22, justifyContent: 'center' },
});

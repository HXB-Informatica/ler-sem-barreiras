import { StyleSheet, View } from 'react-native';
import { colors } from '../theme';

type Props = {
  color?: string;
};

export function RecordGlyph({ color = colors.primaryText }: Props) {
  return (
    <View style={[styles.recordRing, { borderColor: color }]} importantForAccessibility="no">
      <View style={[styles.recordDot, { backgroundColor: colors.danger }]} />
    </View>
  );
}

export function MicGlyph({ color = colors.primaryText }: Props) {
  return (
    <View style={styles.mic} importantForAccessibility="no">
      <View style={[styles.micHead, { borderColor: color }]} />
      <View style={[styles.micStem, { backgroundColor: color }]} />
    </View>
  );
}

export function StopGlyph({ color = colors.primaryText }: Props) {
  return <View style={[styles.stop, { backgroundColor: color }]} importantForAccessibility="no" />;
}

export function PlayGlyph({ color = colors.primaryDeep }: Props) {
  return <View style={[styles.play, { borderLeftColor: color }]} importantForAccessibility="no" />;
}

export function PauseGlyph({ color = colors.primaryDeep }: Props) {
  return (
    <View style={styles.pause} importantForAccessibility="no">
      <View style={[styles.pauseBar, { backgroundColor: color }]} />
      <View style={[styles.pauseBar, { backgroundColor: color }]} />
    </View>
  );
}

export function AgainGlyph({ color = colors.primaryDeep }: Props) {
  return (
    <View style={styles.again} importantForAccessibility="no">
      <View style={[styles.againRing, { borderColor: color }]} />
      <View style={[styles.againHead, { borderBottomColor: color }]} />
    </View>
  );
}

export function ForwardGlyph({ color = colors.primaryText }: Props) {
  return <View style={[styles.forward, { borderLeftColor: color }]} importantForAccessibility="no" />;
}

export function CameraGlyph({ color = colors.primaryDeep }: Props) {
  return (
    <View style={styles.camera} importantForAccessibility="no">
      <View style={[styles.cameraTop, { backgroundColor: color }]} />
      <View style={[styles.cameraBody, { borderColor: color }]}>
        <View style={[styles.lens, { borderColor: color }]} />
      </View>
    </View>
  );
}

export function BookGlyph({ color = colors.primaryText }: Props) {
  return (
    <View style={styles.book} importantForAccessibility="no">
      <View style={[styles.page, styles.pageLeft, { borderColor: color }]} />
      <View style={[styles.page, styles.pageRight, { borderColor: color }]} />
      <View style={[styles.spine, { backgroundColor: color }]} />
    </View>
  );
}

export function TeacherGlyph({ color = colors.primaryText }: Props) {
  return (
    <View style={styles.teacher} importantForAccessibility="no">
      <View style={[styles.head, { backgroundColor: color }]} />
      <View style={[styles.shoulders, { backgroundColor: color }]} />
    </View>
  );
}

export function PlusGlyph({ color = colors.primaryText }: Props) {
  return (
    <View style={styles.plus} importantForAccessibility="no">
      <View style={[styles.plusBar, styles.plusHorizontal, { backgroundColor: color }]} />
      <View style={[styles.plusBar, styles.plusVertical, { backgroundColor: color }]} />
    </View>
  );
}

export function ImportGlyph({ color = colors.primaryDeep }: Props) {
  return (
    <View style={styles.importBox} importantForAccessibility="no">
      <View style={[styles.importArrow, { borderTopColor: color }]} />
      <View style={[styles.importStem, { backgroundColor: color }]} />
      <View style={[styles.importTray, { borderColor: color }]} />
    </View>
  );
}

export function LockGlyph({ color = colors.primaryDeep }: Props) {
  return (
    <View style={styles.lock} importantForAccessibility="no">
      <View style={[styles.lockShackle, { borderColor: color }]} />
      <View style={[styles.lockBody, { backgroundColor: color }]} />
    </View>
  );
}

export function GalleryGlyph({ color = colors.primaryDeep }: Props) {
  return (
    <View style={[styles.frame, { borderColor: color }]} importantForAccessibility="no">
      <View style={[styles.peak, { borderBottomColor: color }]} />
      <View style={[styles.sun, { backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  plus: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  plusBar: { position: 'absolute', backgroundColor: colors.primaryText, borderRadius: 2 },
  plusHorizontal: { width: 18, height: 4 },
  plusVertical: { width: 4, height: 18 },
  importBox: { width: 24, height: 26, alignItems: 'center' },
  importStem: { width: 3, height: 8, marginTop: 1 },
  importArrow: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderTopWidth: 7,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  importTray: { width: 18, height: 8, borderWidth: 2, borderTopWidth: 0, marginTop: 1 },
  lock: { width: 22, height: 24, alignItems: 'center' },
  lockShackle: {
    width: 12,
    height: 9,
    borderWidth: 2,
    borderBottomWidth: 0,
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
  },
  lockBody: { width: 18, height: 12, borderRadius: 3, marginTop: -1 },
  book: { width: 42, height: 30, alignItems: 'center', justifyContent: 'center' },
  page: {
    position: 'absolute',
    width: 18,
    height: 26,
    borderWidth: 2,
    backgroundColor: 'transparent',
  },
  pageLeft: { left: 2, borderTopLeftRadius: 3, borderBottomLeftRadius: 3 },
  pageRight: { right: 2, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  spine: { width: 3, height: 28, borderRadius: 1 },
  teacher: { width: 28, height: 26, alignItems: 'center', justifyContent: 'flex-end' },
  head: { width: 10, height: 10, borderRadius: 5, marginBottom: 2 },
  shoulders: { width: 22, height: 10, borderTopLeftRadius: 11, borderTopRightRadius: 11 },
  recordRing: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordDot: { width: 10, height: 10, borderRadius: 5 },
  mic: { width: 16, height: 22, alignItems: 'center' },
  micHead: { width: 10, height: 14, borderWidth: 2, borderRadius: 6 },
  micStem: { width: 2, height: 6, marginTop: 1 },
  stop: { width: 14, height: 14, borderRadius: 2 },
  play: {
    width: 0,
    height: 0,
    borderTopWidth: 8,
    borderBottomWidth: 8,
    borderLeftWidth: 12,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  pause: { flexDirection: 'row', gap: 4 },
  pauseBar: { width: 4, height: 16, borderRadius: 1 },
  again: { width: 20, height: 20 },
  againRing: {
    position: 'absolute',
    top: 2,
    left: 1,
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 2,
    borderTopColor: 'transparent',
  },
  againHead: {
    position: 'absolute',
    top: 0,
    right: 1,
    width: 0,
    height: 0,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderBottomWidth: 7,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  forward: {
    width: 0,
    height: 0,
    borderTopWidth: 7,
    borderBottomWidth: 7,
    borderLeftWidth: 10,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  camera: { width: 28, height: 24, alignItems: 'center' },
  cameraTop: { width: 10, height: 4, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  cameraBody: {
    width: 28,
    height: 20,
    borderWidth: 2,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lens: { width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  frame: {
    width: 28,
    height: 22,
    borderWidth: 2,
    borderRadius: 4,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    padding: 2,
  },
  peak: {
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderBottomWidth: 10,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    alignSelf: 'flex-start',
    marginLeft: 2,
  },
  sun: {
    position: 'absolute',
    top: 3,
    right: 4,
    width: 6,
    height: 6,
    borderRadius: 3,
  },
});

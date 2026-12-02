import { StyleSheet, View } from 'react-native';
import { colors } from '../theme';

type Props = {
  color?: string;
};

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

export function TeacherGlyph({ color = colors.primaryText }: Props) {
  return (
    <View style={styles.teacher} importantForAccessibility="no">
      <View style={[styles.head, { backgroundColor: color }]} />
      <View style={[styles.shoulders, { backgroundColor: color }]} />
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
  teacher: { width: 28, height: 26, alignItems: 'center', justifyContent: 'flex-end' },
  head: { width: 10, height: 10, borderRadius: 5, marginBottom: 2 },
  shoulders: { width: 22, height: 10, borderTopLeftRadius: 11, borderTopRightRadius: 11 },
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

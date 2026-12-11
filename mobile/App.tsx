import { useEffect, useMemo, useState } from 'react';
import { StatusBar, StyleSheet, View } from 'react-native';
import { markEnd, markStart } from './src/diag/perf';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AboutScreen } from './src/screens/AboutScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { ReaderListScreen } from './src/screens/ReaderListScreen';
import { ReaderScreen } from './src/screens/ReaderScreen';
import { DistributeScreen } from './src/screens/DistributeScreen';
import { ReceiveStoriesScreen } from './src/screens/ReceiveStoriesScreen';
import { UpdateAppScreen } from './src/screens/UpdateAppScreen';
import { TeacherEditScreen } from './src/screens/TeacherEditScreen';
import { TeacherListScreen } from './src/screens/TeacherListScreen';
import { createNativeFileBackend, nativeModulesPresent, summarizeLibrary } from './src/native/bridge';
import { TeacherGateStore } from './src/security/teacherGate';
import { ContentRepository } from './src/storage/contentRepository';
import { createMemoryBackend, type FileBackend } from './src/storage/fileBackend';
import { colors } from './src/theme';
import { BrandMark } from './src/ui/BrandMark';

const SPLASH_HOLD_MS = 5000;

type AppRoute =
  | { name: 'home' }
  | { name: 'teacher' }
  | { name: 'teacher-edit'; id: string | null }
  | { name: 'distribute' }
  | { name: 'receive' }
  | { name: 'update' }
  | { name: 'reader' }
  | { name: 'reader-view'; id: string };

type Route = AppRoute | { name: 'about'; back: AppRoute };

markStart('js_ready');

function App() {
  const [splashDone, setSplashDone] = useState(false);
  useEffect(() => {
    markEnd('js_ready');
    const timer = setTimeout(() => setSplashDone(true), SPLASH_HOLD_MS);
    return () => clearTimeout(timer);
  }, []);
  const files = useMemo<FileBackend>(
    () => (nativeModulesPresent ? createNativeFileBackend() : createMemoryBackend()),
    [],
  );
  const repository = useMemo(
    () => new ContentRepository(files, nativeModulesPresent ? summarizeLibrary : undefined),
    [files],
  );
  const gate = useMemo(() => new TeacherGateStore(files), [files]);
  const [route, setRoute] = useState<Route>({ name: 'home' });

  const openAbout = (from: AppRoute) => setRoute({ name: 'about', back: from });

  if (!splashDone) {
    return (
      <SafeAreaProvider>
        <StatusBar barStyle="light-content" backgroundColor={colors.primary} />
        <View style={styles.splash} accessibilityLabel="Ler sem Barreiras">
          <BrandMark size={120} />
        </View>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      {route.name === 'home' ? (
        <HomeScreen
          gate={gate}
          onTeacher={() => setRoute({ name: 'teacher' })}
          onStudent={() => setRoute({ name: 'reader' })}
          onAbout={() => openAbout({ name: 'home' })}
        />
      ) : null}
      {route.name === 'about' ? <AboutScreen onBack={() => setRoute(route.back)} /> : null}
      {route.name === 'teacher' ? (
        <TeacherListScreen
          repository={repository}
          gate={gate}
          onBack={() => setRoute({ name: 'home' })}
          onCreate={() => setRoute({ name: 'teacher-edit', id: null })}
          onOpen={id => setRoute({ name: 'teacher-edit', id })}
          onAbout={() => openAbout({ name: 'teacher' })}
          onDistribute={() => setRoute({ name: 'distribute' })}
          onReceive={() => setRoute({ name: 'receive' })}
          onUpdate={() => setRoute({ name: 'update' })}
        />
      ) : null}
      {route.name === 'distribute' ? (
        <DistributeScreen repository={repository} files={files} onBack={() => setRoute({ name: 'teacher' })} />
      ) : null}
      {route.name === 'receive' ? (
        <ReceiveStoriesScreen repository={repository} files={files} onBack={() => setRoute({ name: 'teacher' })} />
      ) : null}
      {route.name === 'update' ? <UpdateAppScreen files={files} onBack={() => setRoute({ name: 'teacher' })} /> : null}
      {route.name === 'teacher-edit' ? (
        <TeacherEditScreen
          repository={repository}
          contentId={route.id}
          onBack={() => setRoute({ name: 'teacher' })}
        />
      ) : null}
      {route.name === 'reader' ? (
        <ReaderListScreen
          repository={repository}
          onBack={() => setRoute({ name: 'home' })}
          onOpen={id => setRoute({ name: 'reader-view', id })}
          onAbout={() => openAbout({ name: 'reader' })}
        />
      ) : null}
      {route.name === 'reader-view' ? (
        <ReaderScreen
          repository={repository}
          contentId={route.id}
          onBack={() => setRoute({ name: 'reader' })}
        />
      ) : null}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default App;

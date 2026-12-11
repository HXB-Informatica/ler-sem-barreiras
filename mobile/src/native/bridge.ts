import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import type { FileBackend } from '../storage/fileBackend';
import type { ContentSummary, RecognizedWord, SyncStatus, Transcription } from '../core/models';

type LsbFilesNative = {
  writeText: (path: string, text: string) => Promise<void>;
  readText: (path: string) => Promise<string | null>;
  writeBase64: (path: string, data: string) => Promise<void>;
  readBase64: (path: string) => Promise<string | null>;
  exists: (path: string) => Promise<boolean>;
  deletePath: (path: string) => Promise<void>;
  list: (path: string) => Promise<string[]>;
  pickFile: (mime: string) => Promise<string | null>;
  capturePhoto?: () => Promise<string | null>;
  unzipWhitelisted: (base64: string) => Promise<Record<string, string>>;
  zipFiles: (files: Record<string, string>) => Promise<string>;
  absolutePath: (path: string) => Promise<string>;
  absolutePaths?: (paths: string[]) => Promise<string[]>;
  summarizeLibrary?: () => Promise<NativeSummary[]>;
};

type NativeSummary = {
  id: string;
  title?: string;
  audioRelativePath?: string | null;
  coverRelativePath?: string | null;
  durationMs?: number;
  syncStatus?: SyncStatus;
  createdAtEpochMs?: number;
  updatedAtEpochMs?: number;
  availableToStudents?: boolean | null;
  hasText?: boolean;
  reviewCount?: number;
};

type LsbAudioNative = {
  startRecording: (path: string) => Promise<void>;
  stopRecording: () => Promise<{ durationMs: number; path: string }>;
  play: (path: string) => Promise<void>;
  pause: () => Promise<void>;
  stop: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  status: () => Promise<{ positionMs: number; durationMs: number; playing: boolean }>;
  getLevel: () => Promise<{ recording: boolean; rms: number; peak: number; elapsedMs: number }>;
};

type LsbSpeechNative = {
  isAvailable: () => Promise<boolean>;
  warmup?: () => Promise<boolean>;
  transcribe: (
    path: string,
    prompt: string,
  ) => Promise<{
    words: RecognizedWord[];
    language: string;
    usedTokenTimestamps: boolean;
  }>;
};

const filesNative = NativeModules.LsbFiles as LsbFilesNative | undefined;
const audioNative = NativeModules.LsbAudio as LsbAudioNative | undefined;
const speechNative = NativeModules.LsbSpeech as LsbSpeechNative | undefined;

function requireFiles(): LsbFilesNative {
  if (!filesNative) {
    throw new Error('O módulo nativo de ficheiros não está disponível neste APK.');
  }
  return filesNative;
}

function requireAudio(): LsbAudioNative {
  if (!audioNative) {
    throw new Error('O módulo nativo de áudio não está disponível neste APK.');
  }
  return audioNative;
}

export function createNativeFileBackend(): FileBackend {
  const native = requireFiles();
  return {
    writeText: (path, text) => native.writeText(path, text),
    readText: path => native.readText(path),
    writeBase64: (path, data) => native.writeBase64(path, data),
    readBase64: path => native.readBase64(path),
    exists: path => native.exists(path),
    deletePath: path => native.deletePath(path),
    list: path => native.list(path),
  };
}

export async function pickFile(mime: string): Promise<string | null> {
  return requireFiles().pickFile(mime);
}

export async function capturePhoto(): Promise<string | null> {
  const native = requireFiles();
  if (!native.capturePhoto) {
    throw new Error('A câmara não está disponível neste APK.');
  }
  return native.capturePhoto();
}

export async function unzipWhitelisted(base64: string): Promise<Record<string, string>> {
  return requireFiles().unzipWhitelisted(base64);
}

export async function unzipWhitelistedFile(path: string): Promise<Record<string, string>> {
  const native = requireFiles() as LsbFilesNative & { unzipWhitelistedFile?: (path: string) => Promise<Record<string, string>> };
  if (!native.unzipWhitelistedFile) {
    throw new Error('A validação do pacote recebido não está disponível neste APK.');
  }
  return native.unzipWhitelistedFile(path);
}

export async function zipFiles(files: Record<string, string>): Promise<string> {
  return requireFiles().zipFiles(files);
}

export async function absolutePath(path: string): Promise<string> {
  return requireFiles().absolutePath(path);
}

export async function absolutePaths(paths: string[]): Promise<string[]> {
  if (paths.length === 0) {
    return [];
  }
  const native = requireFiles();
  if (native.absolutePaths) {
    return native.absolutePaths(paths);
  }
  return Promise.all(paths.map(path => native.absolutePath(path)));
}

export async function summarizeLibrary(): Promise<ContentSummary[]> {
  const native = requireFiles();
  if (!native.summarizeLibrary) {
    throw new Error('O resumo da biblioteca não está disponível neste APK.');
  }
  const rows = await native.summarizeLibrary();
  return rows.map(row => ({
    id: row.id,
    title: row.title ?? '',
    audioRelativePath: row.audioRelativePath ?? null,
    coverRelativePath: row.coverRelativePath ?? null,
    durationMs: Number(row.durationMs) || 0,
    syncStatus: row.syncStatus ?? 'NONE',
    createdAtEpochMs: Number(row.createdAtEpochMs) || 0,
    updatedAtEpochMs: Number(row.updatedAtEpochMs) || 0,
    ...(row.availableToStudents == null ? {} : { availableToStudents: Boolean(row.availableToStudents) }),
    hasText: Boolean(row.hasText),
    reviewCount: Number(row.reviewCount) || 0,
  }));
}

export async function requestMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return false;
  }
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: 'Microfone',
    message: 'O Modo Professor precisa do microfone para gravar a narração neste tablet.',
    buttonPositive: 'Permitir',
    buttonNegative: 'Não permitir',
  });
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

export async function requestCamera(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return false;
  }
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
    title: 'Câmara',
    message: 'O Modo Professor precisa da câmara para fotografar a capa do livro neste tablet.',
    buttonPositive: 'Permitir',
    buttonNegative: 'Não permitir',
  });
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

export const audioBridge = {
  startRecording: (path: string) => requireAudio().startRecording(path),
  stopRecording: () => requireAudio().stopRecording(),
  play: (path: string) => requireAudio().play(path),
  pause: () => requireAudio().pause(),
  stop: () => requireAudio().stop(),
  seek: (positionMs: number) => requireAudio().seek(positionMs),
  status: () => requireAudio().status(),
  getLevel: () => requireAudio().getLevel(),
};

export async function warmupSpeech(): Promise<boolean> {
  if (!speechNative?.warmup) {
    return false;
  }
  try {
    return await speechNative.warmup();
  } catch {
    return false;
  }
}

export async function transcribeLocal(path: string, prompt = ''): Promise<Transcription> {
  if (!speechNative) {
    throw new Error('O módulo nativo de voz não está disponível neste APK.');
  }
  const available = await speechNative.isAvailable();
  if (!available) {
    throw new Error(
      'O modelo de reconhecimento não está neste dispositivo.',
    );
  }
  const result = await speechNative.transcribe(path, prompt);
  return {
    words: result.words,
    language: result.language || 'pt',
    usedTokenTimestamps: result.usedTokenTimestamps,
  };
}

export const nativeModulesPresent = Boolean(filesNative && audioNative && speechNative);

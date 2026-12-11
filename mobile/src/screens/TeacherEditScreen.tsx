import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { align } from '../core/alignmentEngine';
import { LsbException } from '../core/lsbErrors';
import {
  alignmentStatus,
  isReadyForStudent,
  requiresReview,
  reviewCount,
  type ReadingContent,
  type WordTiming,
} from '../core/models';
import {
  absolutePath,
  audioBridge,
  nativeModulesPresent,
  pickFile,
  capturePhoto,
  requestCamera,
  requestMicrophone,
  transcribeLocal,
} from '../native/bridge';
import type { ContentRepository } from '../storage/contentRepository';
import { randomUuid } from '../core/uuid';
import { ensure } from '../core/wordIdentity';
import { colors, radii } from '../theme';
import { AppHeader } from '../ui/AppHeader';
import {
  AgainGlyph,
  CameraGlyph,
  ForwardGlyph,
  GalleryGlyph,
  ImportGlyph,
  MicGlyph,
  RecordGlyph,
  PauseGlyph,
  PlayGlyph,
  StopGlyph,
} from '../ui/ActionGlyph';
import { Button } from '../ui/Button';
import { useLayout } from '../ui/layout';
import { NarrationPrompt } from '../ui/NarrationPrompt';
import { RecordingMeter } from '../ui/RecordingMeter';
import { ScreenShell } from '../ui/ScreenShell';
import { wavDurationMs } from '../core/wavProbe';
import { bytesFromBase64 } from '../core/sha256';
import { assertCoverImage, coverDataUri } from '../core/imageProbe';

type Props = {
  repository: ContentRepository;
  contentId: string | null;
  onBack: () => void;
};

type Step = 1 | 2 | 3 | 4;

export function TeacherEditScreen({ repository, contentId, onBack }: Props) {
  const layout = useLayout();
  const [contentWidth, setContentWidth] = useState(0);
  const [id] = useState(contentId ?? randomUuid());
  const [step, setStep] = useState<Step>(1);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [words, setWords] = useState<WordTiming[]>([]);
  const [hasAudio, setHasAudio] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [recording, setRecording] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createdAt, setCreatedAt] = useState(Date.now());
  const [playing, setPlaying] = useState(false);
  const [availableToStudents, setAvailableToStudents] = useState<boolean | undefined>(undefined);
  const [coverUri, setCoverUri] = useState<string | null>(null);
  const [hasCover, setHasCover] = useState(false);
  const [coverRelativePath, setCoverRelativePath] = useState<string | null | undefined>(undefined);
  const [loaded, setLoaded] = useState(!contentId);
  const snapshot = useRef('');
  const busy = useRef(false);

  const fingerprint = () =>
    JSON.stringify({
      title,
      text,
      hasAudio,
      hasCover,
      durationMs,
      availableToStudents,
      words: words.map(word => [word.startMs, word.endMs, word.manuallyAdjusted]),
    });

  const load = useCallback(async () => {
    if (!contentId) {
      snapshot.current = JSON.stringify({
        title: '',
        text: '',
        hasAudio: false,
        hasCover: false,
        durationMs: 0,
        availableToStudents: undefined,
        words: [],
      });
      return;
    }
    const existing = await repository.get(contentId);
    if (!existing) {
      setLoaded(true);
      return;
    }
    setTitle(existing.title);
    setText(existing.text);
    setWords(existing.words);
    setDurationMs(existing.durationMs);
    setCreatedAt(existing.createdAtEpochMs);
    setHasAudio(Boolean(existing.audioRelativePath));
    setHasCover(Boolean(existing.coverRelativePath));
    setCoverRelativePath(existing.coverRelativePath);
    setAvailableToStudents(existing.availableToStudents);
    if (existing.coverRelativePath && nativeModulesPresent) {
      try {
        setCoverUri(`file://${await absolutePath(existing.coverRelativePath)}`);
      } catch {
        const encoded = await repository.readCoverBase64(existing.id);
        setCoverUri(encoded ? coverDataUri('jpeg', encoded) : null);
      }
    } else if (existing.coverRelativePath) {
      const encoded = await repository.readCoverBase64(existing.id);
      setCoverUri(encoded ? coverDataUri('jpeg', encoded) : null);
    } else {
      setCoverUri(null);
    }
    snapshot.current = JSON.stringify({
      title: existing.title,
      text: existing.text,
      hasAudio: Boolean(existing.audioRelativePath),
      hasCover: Boolean(existing.coverRelativePath),
      durationMs: existing.durationMs,
      availableToStudents: existing.availableToStudents,
      words: existing.words.map(word => [word.startMs, word.endMs, word.manuallyAdjusted]),
    });
    setLoaded(true);
  }, [contentId, repository]);

  useEffect(() => {
    load().catch(err => setError(messageOf(err)));
  }, [load]);

  useEffect(() => {
    if (loaded && !snapshot.current) {
      snapshot.current = fingerprint();
    }
  }, [loaded, title, text, hasAudio]);

  useEffect(() => {
    return () => {
      audioBridge.stopRecording().catch(() => undefined);
      audioBridge.stop().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!playing) {
      return;
    }
    const timer = setInterval(() => {
      audioBridge
        .status()
        .then(status => {
          if (!status.playing) {
            setPlaying(false);
          }
        })
        .catch(() => undefined);
    }, 200);
    return () => clearInterval(timer);
  }, [playing]);

  const current = (overrides: Partial<ReadingContent> = {}): ReadingContent => ({
    id,
    title: title.trim() || 'Sem título',
    text,
    audioRelativePath: hasAudio ? `contents/${id}/audio.wav` : null,
    coverRelativePath,
    durationMs,
    words: ensure(text, words),
    syncStatus:
      words.length === 0
        ? 'NONE'
        : alignmentStatus({
            words,
            alignedCount: words.filter(word => word.startMs != null).length,
            reviewCount: words.filter(requiresReview).length,
            unusedRecognizedCount: 0,
            intervalIssues: [],
          }),
    createdAtEpochMs: createdAt,
    updatedAtEpochMs: Date.now(),
    availableToStudents,
    ...overrides,
  });

  const latest = useRef({ fingerprint, current, recording, syncing });
  latest.current = { fingerprint, current, recording, syncing };

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'background' && state !== 'inactive') {
        return;
      }
      if (latest.current.recording || latest.current.syncing) {
        return;
      }
      if (latest.current.fingerprint() === snapshot.current) {
        return;
      }
      repository.save(latest.current.current({ availableToStudents: false })).catch(() => undefined);
    });
    return () => sub.remove();
  }, [repository]);

  const persist = async (
    overrides: Partial<ReadingContent> = {},
    audioBase64?: string | null,
    coverBase64?: string | null,
  ) => {
    const stored = await repository.save(current(overrides), audioBase64, coverBase64);
    setHasAudio(Boolean(stored.audioRelativePath));
    setHasCover(Boolean(stored.coverRelativePath));
    setCoverRelativePath(stored.coverRelativePath ?? null);
    setAvailableToStudents(stored.availableToStudents);
    snapshot.current = JSON.stringify({
      title: stored.title,
      text: stored.text,
      hasAudio: Boolean(stored.audioRelativePath),
      hasCover: Boolean(stored.coverRelativePath),
      durationMs: stored.durationMs,
      availableToStudents: stored.availableToStudents,
      words: stored.words.map(word => [word.startMs, word.endMs, word.manuallyAdjusted]),
    });
    setError(null);
    return stored;
  };

  const saveDraft = async () => {
    try {
      await persist({ availableToStudents: false });
      setAvailableToStudents(false);
      setMessage('Rascunho guardado neste tablet.');
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const publish = async () => {
    const draft = current();
    if (!draft.text.trim() || !hasAudio) {
      setError('É preciso texto e narração para disponibilizar a leitura.');
      return;
    }
    if (draft.syncStatus !== 'COMPLETED' || reviewCount(draft) > 0) {
      setError('Reveja as palavras assinaladas antes de disponibilizar aos alunos.');
      return;
    }
    try {
      await persist({ availableToStudents: true });
      setAvailableToStudents(true);
      setMessage('Conteúdo disponível no Modo Aluno.');
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const toggleRecord = async () => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    try {
      if (recording) {
        const result = await audioBridge.stopRecording();
        setRecording(false);
        setDurationMs(result.durationMs);
        setHasAudio(true);
        setMessage('Narração gravada.');
        return;
      }
      const granted = await requestMicrophone();
      if (!granted) {
        setError('É necessária permissão de microfone para gravar.');
        return;
      }
      await audioBridge.stop().catch(() => undefined);
      await audioBridge.startRecording(`contents/${id}/audio.wav`);
      setRecording(true);
      setMessage(null);
      setError(null);
    } catch (err) {
      setRecording(false);
      setError(messageOf(err));
    } finally {
      busy.current = false;
    }
  };

  const applyCover = async (picked: string, savedMessage: string) => {
    const kind = assertCoverImage(bytesFromBase64(picked));
    await persist({}, null, picked);
    setCoverUri(coverDataUri(kind, picked));
    setHasCover(true);
    setMessage(savedMessage);
    setError(null);
  };

  const pickCover = async () => {
    try {
      const picked = await pickFile('image/*');
      if (!picked) {
        return;
      }
      await applyCover(picked, 'Capa guardada.');
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const photographCover = async () => {
    try {
      const granted = await requestCamera();
      if (!granted) {
        setError('É necessária permissão de câmara para fotografar a capa.');
        return;
      }
      const picked = await capturePhoto();
      if (!picked) {
        return;
      }
      await applyCover(picked, 'Fotografia da capa guardada.');
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const removeCover = async () => {
    try {
      await persist({ coverRelativePath: null });
      setCoverUri(null);
      setHasCover(false);
      setCoverRelativePath(null);
      setMessage('Capa retirada.');
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const importAudio = async () => {
    try {
      const picked = await pickFile('audio/*');
      if (!picked) {
        return;
      }
      const bytes = bytesFromBase64(picked);
      const duration = wavDurationMs(bytes);
      await persist({}, picked);
      setDurationMs(duration);
      setHasAudio(true);
      setMessage('Áudio importado.');
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  };

  const togglePlayback = async () => {
    try {
      if (playing) {
        await audioBridge.pause();
        setPlaying(false);
        return;
      }
      await audioBridge.play(`contents/${id}/audio.wav`);
      setPlaying(true);
      setError(null);
    } catch (err) {
      setPlaying(false);
      setError(messageOf(err));
    }
  };

  const restartPlayback = async () => {
    try {
      await audioBridge.seek(0);
      await audioBridge.play(`contents/${id}/audio.wav`);
      setPlaying(true);
      setError(null);
    } catch (err) {
      setPlaying(false);
      setError(messageOf(err));
    }
  };

  const synchronize = async () => {
    if (syncing || recording || busy.current) {
      return;
    }
    try {
      setSyncing(true);
      setError(null);
      setMessage(null);
      if (!hasAudio) {
        throw new Error('Grave ou importe a narração antes de sincronizar.');
      }
      const path = await absolutePath(`contents/${id}/audio.wav`);
      const transcription = await transcribeLocal(path);
      const result = align({
        sourceText: text,
        transcription,
        audioDurationMs: durationMs,
        previousWords: words,
      });
      const status = alignmentStatus(result);
      setWords(result.words);
      await persist({ words: result.words, syncStatus: status });
      if (status === 'FAILED') {
        setError('A sincronização não foi concluída. Reveja o texto e a narração.');
        setMessage(null);
        return;
      }
      setMessage(
        result.reviewCount > 0
          ? `Sincronizado. ${result.reviewCount} palavras precisam de revisão.`
          : 'Sincronização concluída.',
      );
    } catch (err) {
      setError(messageOf(err));
      setMessage(null);
    } finally {
      setSyncing(false);
    }
  };

  const requestBack = () => {
    if (recording) {
      Alert.alert('A gravar', 'Pare a gravação antes de sair.');
      return;
    }
    if (fingerprint() !== snapshot.current) {
      Alert.alert('Sair sem guardar?', 'Há alterações que ainda não foram guardadas.', [
        { text: 'Continuar a editar', style: 'cancel' },
        { text: 'Sair', style: 'destructive', onPress: onBack },
      ]);
      return;
    }
    onBack();
  };

  const draft = current();
  const pendingReview = draft.words.filter(requiresReview).length;
  const canPublish =
    Boolean(text.trim()) && hasAudio && draft.syncStatus === 'COMPLETED' && pendingReview === 0;

  return (
    <ScreenShell>
      <AppHeader title="Preparar conteúdo" onBack={requestBack} />
      <StepTabs step={step} onChange={setStep} disabled={syncing || recording} />
      <ScrollView
        style={styles.pageScroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.body}
        onLayout={event => {
          const next = Math.floor(event.nativeEvent.layout.width);
          setContentWidth(current => (current === next ? current : next));
        }}>
        {step === 1 ? (
          <View style={styles.block}>
            <Text style={styles.label}>Título</Text>
            <TextInput value={title} onChangeText={setTitle} style={styles.input} accessibilityLabel="Título" />
            <Text style={styles.label}>Texto para os alunos</Text>
            <ScrollView
              style={styles.textScroll}
              nestedScrollEnabled
              persistentScrollbar
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator>
              <TextInput
                value={text}
                onChangeText={setText}
                style={[styles.input, styles.multiline]}
                multiline
                scrollEnabled={false}
                accessibilityLabel="Texto para os alunos"
              />
            </ScrollView>
            <Text style={styles.label}>Capa da história</Text>
            <Text style={styles.hint}>
              Opcional. Fotografe o livro neste tablet ou escolha uma imagem já guardada. Os alunos vêem a capa ao
              lado do título.
            </Text>
            <View style={[styles.coverPreview, coverUri ? null : styles.coverPreviewDefault]}>
              <Image
                source={coverUri ? { uri: coverUri } : require('../assets/lsb_brand.png')}
                style={styles.coverImage}
                accessibilityLabel={
                  coverUri ? 'Capa da história' : 'Capa por defeito, logótipo do Ler sem Barreiras'
                }
                resizeMode={coverUri ? 'cover' : 'contain'}
              />
            </View>
            {!coverUri ? (
              <Text style={styles.hint}>Sem capa escolhida: os alunos vêem o logótipo.</Text>
            ) : null}
            <View style={styles.coverActions}>
              <View style={styles.coverAction}>
                <Button
                  label="Fotografar o livro"
                  onPress={photographCover}
                  variant="secondary"
                  stacked
                  icon={<CameraGlyph />}
                  accessibilityLabel="Fotografar a capa do livro com a câmara deste tablet"
                />
              </View>
              <View style={styles.coverAction}>
                <Button
                  label={hasCover ? 'Escolher outra' : 'Escolher imagem'}
                  onPress={pickCover}
                  variant="ghost"
                  stacked
                  icon={<GalleryGlyph />}
                  accessibilityLabel={
                    hasCover ? 'Escolher outra imagem para a capa' : 'Escolher uma imagem para a capa'
                  }
                />
              </View>
            </View>
            {hasCover ? (
              <Button
                label="Retirar capa"
                onPress={removeCover}
                variant="ghost"
                accessibilityLabel="Retirar a capa da história"
              />
            ) : null}
            <StepActions onSave={saveDraft} onNext={() => setStep(2)} nextDisabled={!text.trim()} />
          </View>
        ) : null}
        {step === 2 ? (
          <View style={styles.block}>
            <NarrationStep
              layout={layout}
              width={contentWidth}
              recording={recording}
              hasAudio={hasAudio}
              playing={playing}
              durationMs={durationMs}
              text={text}
              onToggleRecord={toggleRecord}
              onImportAudio={importAudio}
              onTogglePlayback={togglePlayback}
              onRestartPlayback={restartPlayback}
            />
            {recording ? null : (
              <StepActions
                onSave={saveDraft}
                onNext={() => setStep(3)}
                nextDisabled={!hasAudio}
              />
            )}
          </View>
        ) : null}
        {step === 3 ? (
          <View style={styles.block}>
            <Button
              label={syncing ? 'A sincronizar…' : 'Sincronizar automaticamente'}
              onPress={synchronize}
              disabled={syncing || recording || !text.trim() || !hasAudio}
            />
            {syncing ? (
              <View style={styles.syncing} accessibilityLiveRegion="polite">
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={styles.hint}>A sincronizar neste tablet, sem internet. Pode demorar alguns minutos. Não feche a aplicação.</Text>
              </View>
            ) : null}
            {message ? <Text style={styles.ok}>{message}</Text> : null}
            {error && step === 3 ? <Text style={styles.err}>{error}</Text> : null}
            {words.length > 0 ? (
              <View style={styles.words}>
                <Text style={styles.section}>Resultado</Text>
                <Text style={styles.hint}>
                  {words.filter(requiresReview).length} palavras para rever · {words.filter(word => word.startMs != null).length} com tempo
                </Text>
                {words.map((word, index) => (
                  <WordTimeRow
                    key={word.id || `${word.index}-${word.startChar}`}
                    word={word}
                    onApply={(startMs, endMs) => {
                      setWords(previous =>
                        previous.map((item, itemIndex) =>
                          itemIndex === index
                            ? {
                                ...item,
                                startMs,
                                endMs,
                                manuallyAdjusted: true,
                                needsReview: false,
                                state: 'MANUAL',
                                timestampOrigin: 'MANUAL',
                              }
                            : item,
                        ),
                      );
                    }}
                  />
                ))}
                <Button label={playing ? 'Pausar narração' : 'Ouvir narração'} onPress={togglePlayback} variant="secondary" />
              </View>
            ) : null}
            <StepActions
              onSave={saveDraft}
              onNext={() => setStep(4)}
              nextDisabled={syncing || words.length === 0}
              busy={syncing}
            />
          </View>
        ) : null}
        {step === 4 ? (
          <View style={styles.block}>
            <Text style={styles.hint}>
              O rascunho fica só no Modo Professor. Disponibilizar para leitura exige texto, narração e
              sincronização concluída.
            </Text>
            <Text style={styles.meta}>
              {isReadyForStudent({ ...draft, availableToStudents: availableToStudents ?? false })
                ? 'Estado: visível no Modo Aluno'
                : 'Estado: rascunho'}
            </Text>
            <StepActions onSave={saveDraft} />
            <Button
              label="Disponibilizar para leitura"
              onPress={publish}
              disabled={!canPublish}
              accessibilityLabel="Disponibilizar para leitura no modo aluno"
            />
            {!canPublish ? (
              <Text style={styles.hint}>
                {pendingReview > 0
                  ? `Há ${pendingReview} palavras para rever na etapa 3. Só depois o conteúdo pode ir para o Modo Aluno.`
                  : 'Ainda faltam a narração ou a sincronização concluída sem palavras por rever.'}
              </Text>
            ) : null}
          </View>
        ) : null}
        {error && step !== 3 ? <Text style={styles.err}>{error}</Text> : null}
        {message && step !== 3 ? <Text style={styles.ok}>{message}</Text> : null}
      </ScrollView>
    </ScreenShell>
  );
}

function WordTimeRow({
  word,
  onApply,
}: {
  word: WordTiming;
  onApply: (startMs: number, endMs: number) => void;
}) {
  const [start, setStart] = useState(word.startMs != null ? String(word.startMs) : '');
  const [end, setEnd] = useState(word.endMs != null ? String(word.endMs) : '');
  const review = requiresReview(word);
  return (
    <View style={styles.wordRow}>
      <Text style={[styles.word, review ? styles.wordReview : null]}>
        {word.text}
        {review ? ' — rever' : word.manuallyAdjusted ? ' — corrigido' : ''}
      </Text>
      <View style={styles.timeFields}>
        <TextInput
          value={start}
          onChangeText={setStart}
          keyboardType="number-pad"
          style={styles.timeInput}
          accessibilityLabel={`Início de ${word.text} em milissegundos`}
        />
        <TextInput
          value={end}
          onChangeText={setEnd}
          keyboardType="number-pad"
          style={styles.timeInput}
          accessibilityLabel={`Fim de ${word.text} em milissegundos`}
        />
        <Button
          label="Aplicar"
          variant="secondary"
          onPress={() => {
            const startMs = Number.parseInt(start, 10);
            const endMs = Number.parseInt(end, 10);
            if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
              return;
            }
            onApply(startMs, endMs);
          }}
          accessibilityLabel={`Aplicar tempos de ${word.text}`}
        />
      </View>
    </View>
  );
}

function NarrationStep({
  layout,
  width,
  recording,
  hasAudio,
  playing,
  durationMs,
  text,
  onToggleRecord,
  onImportAudio,
  onTogglePlayback,
  onRestartPlayback,
}: {
  layout: ReturnType<typeof useLayout>;
  width: number;
  recording: boolean;
  hasAudio: boolean;
  playing: boolean;
  durationMs: number;
  text: string;
  onToggleRecord: () => void;
  onImportAudio: () => void;
  onTogglePlayback: () => void;
  onRestartPlayback: () => void;
}) {
  const contentWidth = width > 0 ? width : Math.min(layout.width, layout.maxContent);
  const sideBySide = !recording && layout.isTablet && layout.isLandscape && contentWidth >= 760;
  const actionWidth = sideBySide ? 300 : contentWidth;
  const storyWidth = sideBySide ? contentWidth - actionWidth - 16 : contentWidth;
  return (
    <View style={[sideBySide ? styles.split : styles.block, { width: contentWidth }]}>
      <View style={[styles.story, { width: storyWidth, flexGrow: 0, flexShrink: 0 }]}>
        {recording ? (
          <Button
            label="Parar gravação"
            onPress={onToggleRecord}
            variant="danger"
            block
            icon={<StopGlyph />}
            accessibilityLabel="Parar gravação"
          />
        ) : null}
        <RecordingMeter recording={recording} hasAudio={hasAudio} durationMs={durationMs} />
        <NarrationPrompt text={text} recording={recording} expanded={recording} />
      </View>
      {recording ? null : (
        <View style={[styles.actions, { width: actionWidth, flexGrow: 0, flexShrink: 0 }]}>
          <Button
            label="Gravar"
            onPress={onToggleRecord}
            block
            icon={<RecordGlyph />}
            accessibilityLabel="Começar a gravar a narração"
          />
          <Button label="Importar áudio" onPress={onImportAudio} variant="secondary" block icon={<ImportGlyph />} />
          {hasAudio ? (
            <>
              <Button
                label={playing ? 'Parar' : 'Reproduzir'}
                onPress={onTogglePlayback}
                variant="secondary"
                block
                icon={playing ? <PauseGlyph /> : <PlayGlyph />}
              />
              <Button
                label="Ouvir novamente"
                onPress={onRestartPlayback}
                variant="secondary"
                block
                icon={<AgainGlyph />}
              />
              <Button
                label="Regravar"
                onPress={onToggleRecord}
                variant="ghost"
                block
                icon={<MicGlyph color={colors.primaryDeep} />}
                accessibilityLabel="Substituir a narração com uma gravação nova"
              />
            </>
          ) : null}
        </View>
      )}
    </View>
  );
}

function StepActions({
  onSave,
  onNext,
  nextDisabled,
  busy,
}: {
  onSave: () => void;
  onNext?: () => void;
  nextDisabled?: boolean;
  busy?: boolean;
}) {
  return (
    <View style={styles.stepActions}>
      <View style={styles.stepAction}>
        <Button
          label="Guardar rascunho"
          onPress={onSave}
          variant="secondary"
          block
          disabled={busy}
          accessibilityLabel="Guardar rascunho neste tablet"
        />
      </View>
      {onNext ? (
        <View style={styles.stepAction}>
          <Button
            label="Seguinte"
            onPress={onNext}
            block
            disabled={busy || nextDisabled}
            icon={<ForwardGlyph />}
            accessibilityLabel="Seguinte passo"
          />
        </View>
      ) : null}
    </View>
  );
}

function StepTabs({
  step,
  onChange,
  disabled,
}: {
  step: Step;
  onChange: (step: Step) => void;
  disabled?: boolean;
}) {
  const items: { id: Step; label: string }[] = [
    { id: 1, label: 'Texto e capa' },
    { id: 2, label: 'Narração' },
    { id: 3, label: 'Sincronizar' },
    { id: 4, label: 'Guardar' },
  ];
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {items.map(item => {
        const active = step === item.id;
        return (
          <Pressable
            key={item.id}
            onPress={() => {
              if (!disabled) {
                onChange(item.id);
              }
            }}
            disabled={disabled}
            style={[styles.step, active ? styles.stepActive : null, disabled ? styles.stepDisabled : null]}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`Etapa ${item.id}, ${item.label}${active ? ', actual' : ''}`}>
            <Text style={[styles.stepIndex, active ? styles.stepIndexActive : null]}>{item.id}</Text>
            <Text numberOfLines={1} style={[styles.stepLabel, active ? styles.stepLabelActive : null]}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function messageOf(error: unknown): string {
  if (error instanceof LsbException) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Ocorreu um erro inesperado.';
}

const styles = StyleSheet.create({
  pageScroll: { flex: 1 },
  body: { paddingBottom: 40, gap: 12, width: '100%' },
  block: { gap: 12 },
  stepActions: { flexDirection: 'row', gap: 10, alignItems: 'stretch' },
  stepAction: { flex: 1, minWidth: 0 },
  split: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  story: { gap: 10, overflow: 'hidden' },
  actions: { gap: 10 },
  label: { color: colors.muted, fontWeight: '700' },
  input: {
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    padding: 12,
    fontSize: 18,
    color: colors.text,
    minHeight: 48,
  },
  textScroll: { height: 240, borderRadius: radii.sm, backgroundColor: colors.surface },
  multiline: { minHeight: 240, textAlignVertical: 'top' },
  coverPreview: {
    width: 160,
    height: 160,
    borderRadius: radii.md,
    backgroundColor: colors.secondary,
    alignSelf: 'flex-start',
    overflow: 'hidden',
  },
  coverPreviewDefault: {
    backgroundColor: colors.primary,
    padding: 16,
  },
  coverImage: { width: '100%', height: '100%' },
  coverActions: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'stretch',
  },
  coverAction: {
    flex: 1,
    minWidth: 0,
  },
  section: { fontSize: 20, fontWeight: '700', color: colors.text },
  hint: { fontSize: 16, lineHeight: 24, color: colors.muted },
  meta: { fontSize: 16, fontWeight: '700', color: colors.text },
  ok: { color: colors.primary, fontSize: 16 },
  err: { color: colors.danger, fontSize: 16 },
  words: { gap: 8 },
  word: { fontSize: 16, color: colors.text, fontWeight: '700' },
  wordReview: { color: colors.danger },
  wordRow: { gap: 6, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.secondary },
  timeFields: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  timeInput: {
    minHeight: 48,
    minWidth: 88,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    paddingHorizontal: 10,
    fontSize: 16,
    color: colors.text,
  },
  gap: { height: 10 },
  tabs: {
    flexDirection: 'row',
    gap: 4,
    marginBottom: 12,
  },
  step: {
    flex: 1,
    minHeight: 48,
    minWidth: 0,
    borderRadius: 12,
    backgroundColor: colors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  stepActive: {
    backgroundColor: colors.primary,
  },
  stepDisabled: { opacity: 0.55 },
  syncing: { gap: 12, alignItems: 'center', paddingVertical: 12 },
  stepIndex: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primaryDeep,
  },
  stepIndexActive: {
    color: colors.primaryText,
  },
  stepLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDeep,
  },
  stepLabelActive: {
    color: colors.primaryText,
  },
});

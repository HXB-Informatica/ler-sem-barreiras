# Ler sem Barreiras — app móvel (v0.2.3 experimental)

Aplicação React Native (TypeScript) para Android. Substitui a linha Kotlin 0.1.x no desenvolvimento activo.

## Requisitos

- Node.js 22.11 ou superior
- JDK 17
- Android SDK (a versão vem do modelo React Native 0.88)

A **release** da app instalada **não** tem permissão `INTERNET`. As builds de depuração incluem-na só para o Metro.

## Comandos

Iteração rápida no emulador (SDK, `LerTablet`, Metro, Fast Refresh):

```bash
./scripts/dev-android.sh
```

Ou, a partir de `mobile/`: `npm run dev`. Ctrl+C pára o Metro; o emulador fica a correr.

```powershell
cd mobile
npm install
npm test
npx react-native start
npx react-native run-android
```

APK de depuração:

```powershell
cd mobile\android
.\gradlew.bat assembleDebug
```

O APK fica em `mobile/android/app/build/outputs/apk/debug/`.

## Modo Professor

No ecrã inicial, o **Modo Aluno** fica em destaque. O **Modo Professor** está no canto inferior direito, com ícone, e pede palavra-passe.

A palavra-passe inicial, em cada instalação, é `LerSemBarreiras`. Fica só neste tablet, em `filesDir/lsb/teacher-gate.json`, guardada como SHA-256. Não é enviada para lado nenhum.

Depois de entrar, em **Palavra-passe do modo** é possível:

- alterar a palavra-passe (é preciso a actual);
- desactivá-la temporariamente, para sessões de teste ou desenvolvimento;
- voltar a exigi-la, com a palavra-passe que já estava gravada.

Enquanto estiver desactivada, o canto do professor abre directamente.

## O que já existe

- Modo Professor: criar texto, gravar WAV PCM 16 kHz, importar áudio WAV, importar `.lsb`, guardar localmente
- Modo Aluno: três modos de leitura, letra, contraste, destaque pela posição do leitor
- Ecrã Sobre o projeto (offline), com versão lida do APK e lista de apoiantes vazia até aprovação da escola
- Alinhador TypeScript (Needleman–Wunsch, lacunas curtas, validador de intervalos) com testes
- Módulos nativos Android: ficheiros, ZIP `.lsb`, áudio
- Sincronização automática local com o EBranch-w2vBERT2-EP (cabeça CTC, ONNX int8), empacotado no APK

## O que falta para paridade com a 0.1

- Editor visual de intervalos (forma de onda)
- Validação no HOTWAV TAB R9 Plus em modo avião

# Arquitectura — distribuição offline de histórias

A distribuição copia histórias `.lsb` já existentes entre tablets Android, sem internet, sem contas e sem servidores externos. Não altera a gravação, a sincronização de palavras nem o formato do pacote.

## Camadas

**Comunicação** (`mobile/src/distribution/androidLink.ts` e `LsbDistributionModule`)

Ligações TLS locais, anúncio NSD (`_lsb._tcp.`) e, quando o hardware deixa, uma rede temporária criada pelo tablet do professor.

**Transferência** (`mobile/src/distribution/protocol/`)

Protocolo LSBDP/1, independente do React Native. As mensagens são tramas com cabeçalho fixo. O ficheiro segue em blocos de 48 KiB, com SHA-256 incremental. Um futuro servidor Windows implementa as mesmas tramas; não precisa dos ecrãs Android.

**Conteúdos** (`mobile/src/distribution/content/` e `ContentRepository`)

O pacote continua a ser o `.lsb` da aplicação (ZIP com `manifest.json`, `metadata.json`, `texto.txt`, `sync/palavras.json` e `audio/leitura.wav`). A importação reutiliza `importLsbFiles` / `importLsbBase64Map`. Não volta a correr o modelo de voz.

**Interface**

Modo Professor → **Distribuir conteúdos** e **Receber histórias**. O Modo Aluno não tem estes controlos. O servidor existe apenas enquanto o ecrã de distribuição está aberto.

## Recursos

Cada entrada do catálogo tem `type`. Nesta fase só `story` é servido. O tipo `app-update` está reservado e o servidor recusa-o sem enviar bytes. A transferência de histórias não depende dessa função futura.

## O que não muda

- Motores de gravação e de sincronização.
- Modelo ONNX, que não é carregado para distribuir histórias.
- Regras de publicação: uma história importada só entra no Modo Aluno quando o estado de publicação já usado pela aplicação o permite. Se o catálogo a marcar como não publicada, fica na biblioteca com `availableToStudents: false`.

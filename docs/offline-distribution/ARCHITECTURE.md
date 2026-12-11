# Arquitectura — distribuição offline de histórias

A distribuição copia histórias `.lsb` já existentes entre tablets Android, sem internet, sem contas e sem servidores externos. Não altera a gravação, a sincronização de palavras nem o formato do pacote.

## Camadas

**Comunicação** (`mobile/src/distribution/androidLink.ts` e `LsbDistributionModule`)

Ligações TLS locais, anúncio NSD (`_lsb._tcp.`) e, quando o hardware deixa, uma rede temporária criada pelo tablet do professor.

**Transferência** (`mobile/src/distribution/protocol/`)

Protocolo LSBDP/1, independente do React Native. As mensagens são tramas com cabeçalho fixo. O ficheiro segue em blocos de 48 KiB, com SHA-256 incremental. O servidor Windows em `windows/content-server` usa esta mesma camada sobre TLS do Node.js. Não tem uma segunda implementação do protocolo.

**Servidor Windows** (`windows/content-server`)

Aplicação local que lista ficheiros `.lsb` sem os copiar, anuncia `_lsb._tcp.` e só envia depois de o professor autorizar. A janela de controlo fica em `127.0.0.1`. O servidor existe apenas enquanto a aplicação está aberta e o professor o activou. A identidade do computador persiste; as tramas e o certificado anunciado são os do LSBDP/1. Ver [WINDOWS_SERVER.md](WINDOWS_SERVER.md).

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

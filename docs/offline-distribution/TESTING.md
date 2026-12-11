# Testes da distribuição offline

## Automatizados

`mobile/src/distribution/__tests__/distribution.test.ts`, corrido com `npm test` na pasta `mobile`.

Cobrem:

- catálogo e classificação novo / presente / alterado, incluindo o tipo `app-update`, que é recusado;
- anúncio NSD sem código de emparelhamento e leitura do QR;
- código certo, errado e expirado;
- autorização, recusa e token revogado;
- dispositivo que pede o catálogo sem autorização;
- transferência de um `.lsb` real em vários blocos, com leitura limitada ao tamanho do bloco;
- SHA-256 do fluxo igual ao do ficheiro;
- pacote corrompido e pacote que não é `.lsb`, sem alterar a biblioteca;
- interrupção e retoma a partir do offset;
- importação pela via já existente, com tempos das palavras, data de criação, estado de sincronização e publicação;
- história duplicada, que não é gravada segunda vez;
- transferência entre dois sockets TCP em `127.0.0.1`, com o mesmo protocolo.

O áudio de teste é WAV PCM de um segundo, o mesmo tipo de ficheiro da aplicação, para o pacote passar na validação. Os blocos de teste têm 1024 bytes, abaixo do bloco de 48 KiB usado no tablet, para obrigar várias leituras.

## O que estes testes não são

Não são dois emuladores Android. Não são o HOTWAV TAB R9 Plus. Não exercitam Local-Only Hotspot nem Wi-Fi Direct: o emulador não oferece esses mecanismos de forma fiável, e não foram executados em hardware.

A ligação directa entre tablets fica por validar num equipamento que a suporte. Até lá, o modo comprovado é a transferência do protocolo em rede local (o teste TCP) e a mesma rede Wi-Fi quando dois tablets a partilharem.

## Compilação standalone no Windows

O Ninja 1.10.2, incluído no CMake 3.22.1 do Android SDK, recusa caminhos com mais de 260 caracteres. A compilação falhava porque a cache do Gradle estava num directório temporário longo (`cursor-sandbox-cache\...\transforms\...\libreactnative.so`). Não foi preciso mudar o CMake, o Ninja, o lint nem desligar funcionalidades.

A compilação que produz o APK com o JavaScript embutido corre numa cópia Git isolada em `D:\lsb` (HEAD destacado no commit da branch) e com `GRADLE_USER_HOME` na cache normal do Gradle, fora de pastas temporárias longas. O `node_modules` e o modelo CTC são ligações para o projecto original, para não os duplicar. O Metro não segue essa ligação de `node_modules`; na cópia curta, `metro.config.js` aponta para a pasta real. Essa alteração fica só na cópia de compilação e não entra no repositório.

O APK de release inclui `assets/index.android.bundle` e os modelos em `assets/ctc/`. Não precisa do Metro.

## Medição do protocolo no computador

Transferência LSBDP/1 em memória, com o bloco de 48 KiB usado no tablet, escrita em disco e SHA-256 confirmado. Não é a velocidade do Wi-Fi do HOTWAV. O ficheiro de origem fica em memória para calcular o SHA-256 de referência; o pico de heap abaixo é o do processo de teste, não uma cópia integral do ficheiro recebido.

| Tamanho | Tempo | Velocidade | Pico de heap | Bloco máximo |
| --- | --- | --- | --- | --- |
| 1 MiB | 91 ms | 11,0 MiB/s | 66 MB | 48 KiB |
| 10 MiB | 719 ms | 13,9 MiB/s | 58 MB | 48 KiB |
| 50 MiB | 4,3 s | 11,5 MiB/s | 52 MB | 48 KiB |
| 90 MiB | 7,9 s | 11,4 MiB/s | 49 MB | 48 KiB |

O tecto de 100 MiB por pacote mantém-se. Estes tamanhos passaram sem o aumentar.

No HOTWAV, a primeira ligação TLS ficava parada. O `SSLSocket` do Android não deixa escrever enquanto uma leitura está bloqueada, e um fim de tempo de leitura que não chega como `SocketTimeoutException` fechava a ligação. As escritas passaram a ser feitas só pela linha que lê, entre leituras curtas, e um tempo de leitura expirado mantém a ligação aberta. Um aperto de mão que não é TLS fecha-se ao fim de 15 s.

Com essa correcção, o tablet HOTWAV TAB R9 Plus (`TABR9Plus000003037`, Android 14) partilhou a história de teste já existente «Ser uma princesa dá muito trabalho» para um cliente na mesma rede local (`192.168.50.208`), sem Metro e sem internet. O professor autorizou o dispositivo no ecrã. O pacote tinha 769669 bytes, o SHA-256 coincidiu, o `.lsb` abriu com 15 palavras e `syncStatus` COMPLETED. O tempo de 12,6 s inclui o cumprimento, o emparelhamento e a espera pela autorização; não é a velocidade só da transferência. O cliente de teste é o computador na mesma LAN, não um segundo tablet. O emulador `LerTablet` não foi iniciado. Não se mediu no tablet o consumo de memória desta transferência, nem pacotes de 10, 50 ou 90 MiB: as histórias reais do aparelho são pequenas e o tecto de 100 MiB não foi aumentado.

O pedido de autorização estava abaixo do código QR e ficava cortado no fundo do ecrã. Passou para cima do QR, para o professor o ver sem procurar.

«Terminar sessão» desligou o servidor. A porta deixou de aceitar ligações e o ecrã voltou a «Servidor desligado — Sessão terminada. O servidor não fica ligado em segundo plano.» Depois de fechar e reabrir a aplicação, o Modo Aluno continuou a listar as histórias que já estavam no tablet. Não houve importação num segundo tablet, por isso a reprodução de uma história acabada de receber não foi observada.

Local-Only Hotspot e Wi-Fi Direct não foram activados. O aparelho declara `android.hardware.wifi.direct`, mas mudar a rede exige autorização explícita e não foi feito. O teste de tamanhos em processo (`LSB_SIZES=1`) não entra no `npm test` por omissão.

## Ordenação da biblioteca

`contentRepository.test.ts` falhava quando duas gravações caíam em milissegundos diferentes. `save()` substitui `updatedAtEpochMs` por `Date.now()`, por isso a ordem do catálogo é a da gravação real e não a data que o teste pedia. O teste passou a exigir as duas histórias e a ordem descendente das datas gravadas, sem alterar o repositório.

## Cenários de aceitação

| Cenário | Estado nesta fase |
| --- | --- |
| A — dois aparelhos na mesma rede local | Uma história real saiu do HOTWAV para um cliente na mesma LAN, com SHA-256 e `.lsb` válidos. Falta um segundo tablet para importar e ler no Modo Aluno. |
| B — ligação directa sem router | Implementada com os pedidos oficiais do Android. Não executada em hardware. |
| C — várias histórias | O teste automático transfere duas histórias em sequência, importa as duas e confirma os tempos das palavras. Uma segunda transferência na mesma ligação, enquanto a primeira ainda envia, é recusada. No tablet só se enviou uma história. |
| D — ligação interrompida | Comprovado no teste automático: o parcial fica, a biblioteca não muda, a retoma completa o SHA-256. Não foi repetido no HOTWAV. |
| E — segurança | Comprovado no teste automático: sem autorização não há catálogo nem ficheiro; token revogado é recusado; SHA-256 errado não importa. No HOTWAV a transferência só avançou depois de «Autorizar», e a identidade mostrada no ecrã coincidiu com o certificado. |
| F — persistência | A importação usa o repositório normal. No HOTWAV, fechar e reabrir a aplicação manteve as histórias já existentes. A história recebida foi validada no cliente, não importada noutro tablet. |

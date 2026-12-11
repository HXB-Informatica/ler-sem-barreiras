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

## Cenários de aceitação

| Cenário | Estado nesta fase |
| --- | --- |
| A — dois aparelhos na mesma rede local | Protocolo e importação comprovados em TCP local. Falta a passagem entre dois tablets ou emuladores. |
| B — ligação directa sem router | Implementada com os pedidos oficiais do Android. Não executada em hardware. |
| C — várias histórias | O teste automático transfere duas histórias em sequência, importa as duas e confirma os tempos das palavras. Uma segunda transferência na mesma ligação, enquanto a primeira ainda envia, é recusada. |
| D — ligação interrompida | Comprovado: o parcial fica, a biblioteca não muda, a retoma completa o SHA-256. |
| E — segurança | Comprovado: sem autorização não há catálogo nem ficheiro; token revogado é recusado; SHA-256 errado não importa. |
| F — persistência | A importação usa o repositório normal (`content.json` + `audio.wav`). Reiniciar a aplicação relê essa biblioteca. Não foi feito um ciclo de processo Android nesta fase. |

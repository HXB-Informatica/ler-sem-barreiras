# Protocolo LSBDP/1

Ler sem Barreiras Distribution Protocol, versão 1. É um protocolo binário sobre uma ligação fiável (na aplicação Android, TLS). Não depende de React Native, de NSD nem de um sistema operativo.

## Descoberta

Tipo DNS-SD: `_lsb._tcp.`

Registos TXT, sem o código de emparelhamento:

| Chave | Valor |
| --- | --- |
| `v` | `1` |
| `id` | identificador estável do tablet servidor |
| `fp` | SHA-256 hexadecimal do certificado TLS |

Se a descoberta falhar, o receptor introduz endereço, porta, código e identidade, ou lê o QR.

O QR é JSON curto: `v`, `n` (nome), `h` (endereço), `p` (porta), `d` (id), `c` (código), `f` (identidade), `e` (validade), e, quando há rede temporária, `s` (SSID) e `w` (palavra-passe dessa rede).

## Trama

12 bytes de cabeçalho, big-endian, seguidos da carga:

| Campo | Tamanho |
| --- | --- |
| mágica `LSB1` | 4 |
| versão `1` | 1 |
| tipo | 1 |
| flags | 2 |
| tamanho da carga | 4 |

A carga máxima é 256 KiB. Uma história não pode exceder 100 MiB, o mesmo tecto do pacote `.lsb`. Uma atualização da aplicação tem um tecto próprio de 1 GiB e não altera o limite das histórias.

## Tipos

| Código | Nome | Quem envia |
| --- | --- | --- |
| 1 | `hello` | cliente |
| 2 | `hello_ack` | servidor |
| 3 | `pair_request` | cliente |
| 4 | `pair_pending` | servidor |
| 5 | `pair_result` | servidor |
| 6 | `resume` | cliente |
| 7 | `catalog_request` | cliente |
| 8 | `catalog` | servidor |
| 9 | `transfer_request` | cliente |
| 10 | `transfer_ready` | servidor |
| 11 | `chunk` | servidor |
| 12 | `transfer_done` | cliente |
| 13 | `cancel` | qualquer |
| 14 | `error` | qualquer |
| 15 | `ping` | qualquer |
| 16 | `pong` | qualquer |
| 17 | `bye` | qualquer |

As mensagens de controlo são JSON UTF-8. O bloco `chunk` é binário: 36 bytes do identificador da transferência, offset `uint32` big-endian e os bytes do ficheiro.

## Autenticação

1. `hello` / `hello_ack`. O cliente confirma que a identidade anunciada coincide com a do QR ou da descoberta.
2. `pair_request` com o código de 8 caracteres. O código expira ao fim de 10 minutos.
3. Código certo: `pair_pending` até o professor autorizar ou recusar.
4. Autorizado: `pair_result` com `sessionToken` aleatório de 32 bytes. O servidor guarda só o SHA-256 do token.
5. Mais tarde, `resume` com o mesmo token evita um novo toque, até o professor revogar.

Sem `pair_result` autorizado, `catalog_request` e `transfer_request` recebem `unauthorized` e nenhum byte de história.

## Catálogo

Cada recurso:

```json
{
  "type": "story",
  "id": "uuid do conteúdo",
  "title": "",
  "version": 1,
  "createdAtEpochMs": 0,
  "updatedAtEpochMs": 0,
  "sizeBytes": 0,
  "sha256": "",
  "syncStatus": "COMPLETED",
  "published": true,
  "durationMs": 0
}
```

`type` pode ser `story` ou `app-update`. O identificador de uma atualização é `app-` seguido do `versionCode`. O servidor só envia o APK que validou; se não houver atualização, responde `not_found`.

`published` segue a regra já usada no Modo Aluno. Não é um campo novo do `.lsb`.

O receptor marca o recurso como novo, já presente ou alterado. "Já presente" usa o SHA-256 do pacote recebido antes, ou a mesma data de actualização.

## Transferência

1. `transfer_request` com `transferId`, `type`, `id` e `offset` (0, ou o tamanho já gravado para retomar).
2. `transfer_ready` com tamanho, SHA-256 do ficheiro `.lsb` completo e tamanho de bloco.
3. Blocos em ordem. O receptor escreve no disco e actualiza o SHA-256 sem juntar o ficheiro na memória.
4. No fim, o receptor compara o SHA-256, envia `transfer_done` e só então valida e importa o `.lsb`.
5. `cancel` ou fecho da ligação interrompe. O parcial fica no tablet receptor para retoma. A biblioteca existente não é apagada.

## Erros

`unauthorized`, `rejected`, `expired`, `not_found`, `unsupported_resource`, `integrity`, `cancelled`, `protocol`, `busy`, `interrupted`. A mensagem é texto curto em português.

## Actualização da aplicação

O recurso `app-update` transporta um APK. O catálogo inclui o manifesto, mas o receptor não instala a partir desses dados: volta a ler o ficheiro, confirma SHA-256, identificador, assinatura, `versionCode`, Android mínimo e arquitetura, e só então pede a instalação oficial. O canal das histórias não faz essa verificação. Ver `APK_UPDATES.md`.

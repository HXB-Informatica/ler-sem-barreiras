# Conectividade Android

Nenhum modo abaixo precisa de internet. Todos precisam que o Android autorize a operação. A aplicação não contorna esses pedidos.

## Mesma rede Wi-Fi, sem internet

Os dois tablets estão ligados ao mesmo router, mesmo que esse router não tenha saída para a internet. O servidor escuta em `0.0.0.0` numa porta escolhida pelo sistema e anuncia-se por NSD/mDNS (`NsdManager`, tipo `_lsb._tcp.`). Um `MulticastLock` mantém o anúncio enquanto a sessão dura.

Se o anúncio não aparecer, o receptor escreve o endereço IPv4, a porta, o código e a identidade que o professor vê no ecrã.

Isto é o modo preferido e o único que os testes automáticos comprovam de ponta a ponta (em loopback TCP no computador; ver [TESTING.md](TESTING.md)).

## Local-Only Hotspot

A partir do Android 8 (API 26), `WifiManager.startLocalOnlyHotspot` pede ao sistema uma rede temporária cujo ponto de acesso é o tablet do professor. A aplicação mostra o nome e a palavra-passe que o Android devolver, e coloca-os no QR.

O outro tablet, no Android 10 ou superior, recebe `WifiNetworkSpecifier` **sem** a capacidade `INTERNET`. O sistema mostra o pedido oficial de ligação. A aplicação não liga o Wi-Fi às escondidas.

Limitações conhecidas:

- No Android 7 a API não existe.
- Alguns equipamentos não devolvem a palavra-passe. A aplicação não finge que a rede ficou pronta e indica a rede Wi-Fi comum.
- O número de clientes é limitado pelo Android. A sessão aceita no máximo 5 ligações em simultâneo.
- O emulador normalmente não cria este hotspot. Não está aprovado para o HOTWAV TAB R9 Plus enquanto não for experimentado nesse tablet.

## Wi-Fi Direct

Se o hotspot local falhar, a aplicação tenta `WifiP2pManager.createGroup`. A palavra-passe do grupo só é legível a partir do Android 11 (API 30). Sem palavra-passe, a aplicação não declara a ligação directa como disponível.

O endereço habitual do dono do grupo é `192.168.49.1`, mas só se o sistema o atribuir. Também aqui o outro tablet tem de aceitar o pedido do Android.

Wi-Fi Direct **não** foi executado no HOTWAV TAB R9 Plus nem no emulador.

## Bluetooth

Não é usado nesta fase. Serviria, no máximo, para descobrir que o outro tablet está perto. Os áudios das histórias são grandes demais para a transferência por Bluetooth quando já existe Wi-Fi.

## Permissões acrescentadas

`INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_STATE`, `CHANGE_NETWORK_STATE`, `CHANGE_WIFI_MULTICAST_STATE`, `ACCESS_FINE_LOCATION` e `NEARBY_WIFI_DEVICES` (com `neverForLocation` no Android 12+). A câmara, já usada para a capa, também serve para ler o QR.

`ACCESS_FINE_LOCATION` é pedida porque várias versões do Android só deixam criar ou procurar redes Wi-Fi com essa autorização. A aplicação não lê a posição do tablet para a enviar a lado nenhum.

## O que fica desligado

Ao sair do ecrã, a aplicação fecha os sockets, tira o anúncio NSD, liberta o hotspot ou o grupo Wi-Fi Direct e desfaz a ligação de processo à rede temporária. Não há serviço em primeiro plano nem servidor persistente.

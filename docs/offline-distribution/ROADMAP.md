# Próximos passos

## Servidor Windows

A primeira versão está em `windows/content-server` e em [WINDOWS_SERVER.md](WINDOWS_SERVER.md). Fala LSBDP/1 com o código TypeScript já usado pelos tablets. No HOTWAV TAB R9 Plus, na mesma LAN, a ligação manual, a autorização, o catálogo e o envio completo de uma história de teste foram observados. A aplicação Android recusou a importação porque o SHA-256 do ficheiro gravado no tablet não coincidiu com a soma já validada na memória. A história não entrou na biblioteca e não foi lida. A descoberta mDNS a partir do tablet ainda não foi observada. Não cria hotspot no Windows e não distribui APKs.

## APK

O catálogo já tem o tipo `app-update`, e o servidor responde que ainda não o envia. Quando essa função existir, o receptor terá de:

- confirmar a assinatura do APK;
- confirmar o identificador `pt.lersembarreiras.mobile`;
- confirmar que o `versionCode` é superior ao instalado;
- chamar o instalador oficial do Android (`PackageInstaller` ou o pedido de instalação do sistema).

A distribuição de histórias não deve passar a depender disso.

## Hardware

Validar no HOTWAV TAB R9 Plus, em modo avião:

- dois tablets na mesma rede Wi-Fi sem internet;
- Local-Only Hotspot, e anotar quantos tablets o Android aceita;
- Wi-Fi Direct, só se o hotspot não chegar;
- uma história longa, para ver memória e tempo;
- reinício da aplicação e leitura no Modo Aluno.

Bluetooth continua fora da transferência de áudio.

## Licença

O código novo segue a GPLv3 do projecto.

# Próximos passos

## Servidor Windows

O protocolo LSBDP/1 está fechado em [PROTOCOL.md](PROTOCOL.md). Um servidor Windows pode:

1. gerar um certificado e anunciá-lo por mDNS ou mostrar endereço, porta, código e identidade;
2. falar as mesmas tramas sobre TLS;
3. servir ficheiros `.lsb` produzidos pelo Studio, sem passar pelo React Native.

Os ecrãs Android não fazem parte do protocolo. A camada de transferência em `mobile/src/distribution/protocol/` é a referência testada.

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

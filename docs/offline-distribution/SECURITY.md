# Segurança da distribuição local

A distribuição não cria contas nem envia histórias para fora da rede dos tablets.

## Quem pode receber

Encontrar o servidor na rede não chega. O receptor tem de apresentar o código que está no ecrã do professor e o professor tem de tocar em **Autorizar**. Um código errado ou expirado é recusado sem ficar pendente. Um token antigo, depois de revogado, também é recusado. Revogar ou terminar a ligação fecha o socket dessa sessão; exigir novo emparelhamento revoga todos e fecha as ligações abertas.

O código não vai no anúncio NSD. Vai no ecrã, no QR ou é ditado.

## Canal

Cada sessão gera um certificado auto-assinado e uma chave RSA de 2048 bits, válidos por 24 horas, só na memória do processo. A ligação é TLS 1.2 ou 1.3. O cliente aceita o certificado apenas se o SHA-256 coincidir com o valor do QR, da descoberta ou do campo de identidade. Não se usa a autoridade do sistema nem tráfego em claro (`usesCleartextTraffic` mantém-se falso).

A permissão `INTERNET` existe porque o Android a exige para sockets, mesmo quando os endereços são locais. A funcionalidade não abre ligações a serviços externos.

## O que fica gravado

No tablet servidor, por dispositivo autorizado: identificador, nome, SHA-256 do token, data e se foi revogado. Não fica o token em claro.

No tablet receptor, o token em claro fica na área privada da aplicação, associado ao identificador e à identidade do servidor, para poder retomar sem um novo toque. O professor pode exigir novo emparelhamento, o que revoga todos os tokens.

## Conteúdo recebido

O SHA-256 é calculado durante a transferência e confirmado de novo no ficheiro gravado. O ZIP é aberto com a lista branca já usada na importação (nomes permitidos, limites de tamanho, rejeição de caminhos `..`). Só depois entra `importLsbFiles`. Um pacote inválido não substitui histórias existentes.

A importação de um exercício igual ao que já está no tablet não duplica e não apaga o anterior.

## Rede temporária

A palavra-passe da rede criada pelo tablet viaja no QR, porque o outro tablet precisa dela para pedir ao Android a ligação. O QR deve ser mostrado só a quem vai receber. Não é publicada na descoberta NSD.

## O que isto não é

Não é uma conta de escola, não é um serviço da HXB e não instala APKs. Uma distribuição futura de APK teria de validar a assinatura, o identificador do pacote e o `versionCode`, e usar o instalador do sistema.

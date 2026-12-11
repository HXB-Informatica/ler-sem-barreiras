# Atualizações offline da aplicação

Um professor pode oferecer um APK do Ler sem Barreiras no servidor Windows. O tablet recebe-o pela rede local, pelo mesmo protocolo LSBDP/1 das histórias, e pede ao Android para o instalar. Não há internet, nem instalação automática, nem desinstalação para resolver conflitos.

## Assinatura actual

| Campo | Valor |
| --- | --- |
| applicationId | `pt.lersembarreiras.mobile` |
| versionCode | 4 |
| versionName | `0.2.3-experimental` |
| minSdk | 24 |
| ABIs | `arm64-v8a`, `x86_64` |
| Keystore | `mobile/android/app/debug.keystore` |
| Alias | `androiddebugkey` |

As variantes debug e release usam esta mesma chave. É a chave predefinida do React Native e já está no repositório; as palavras-passe são as públicas do modelo Android (`android`). Os tablets escolares já instalados foram assinados com ela. O APK de referência, com cerca de 748 MB, foi lido sem um manifesto à parte: o identificador, a versão 4, o nome `0.2.3-experimental`, a ABI `arm64-v8a` e o certificado coincidem com esta configuração.

Não foi criada uma chave de produção. Substituir a chave actual tornaria qualquer atualização impossível sem desinstalar a aplicação, e a desinstalação apaga histórias, gravações, marcas de tempo, configurações e autorizações. Essa mudança só pode ser feita com aprovação explícita e com uma cópia de segurança já recuperável.

A estratégia permanente, até essa aprovação, é continuar a assinar as atualizações com a chave que já está nos tablets. Nenhuma palavra-passe nova entra no Git.

## O que o servidor Windows faz

A secção **Atualizações da aplicação** é independente da biblioteca de histórias. Ao adicionar um APK, o servidor:

- recusa ficheiros que não sejam um pacote legível;
- calcula o SHA-256 em blocos de 1 MiB;
- lê o manifesto binário, as arquiteturas em `lib/` e o certificado v2, v3 ou JAR;
- só oferece o pacote se o identificador for `pt.lersembarreiras.mobile` e a assinatura for reconhecida;
- guarda o caminho e as notas, sem copiar nem alterar o original;
- publica no catálogo apenas a versão válida com o `versionCode` mais alto.

O manifesto do catálogo traz nome, identificador, versionCode, versionName, tamanho, SHA-256, impressão do certificado, Android mínimo, arquiteturas, data e notas. Esses campos são extraídos do ficheiro, não de um texto escrito pelo professor.

## O que o tablet faz

No Modo Professor, **Atualizar aplicação** liga ao servidor local, compara a versão instalada com a oferecida e mostra a versão e o tamanho. A transferência só começa com um toque do professor. O APK é gravado em blocos, pode ser retomado, e o progresso usa os bytes realmente escritos. O limite das histórias permanece 100 MiB. O limite de uma atualização é 1 GiB.

Antes da transferência é preciso espaço para o ficheiro e para a cópia que o instalador do Android cria. Depois de receber, o tablet volta a medir o ficheiro no disco, calcula o SHA-256 e pede ao Android os dados reais do pacote. Recusa identificador diferente, certificado diferente, versão igual ou inferior, Android ou arquitetura incompatíveis, ficheiro alterado e falta de espaço.

A instalação usa `PackageInstaller` com confirmação obrigatória do utilizador. Se a aplicação ainda não puder pedir instalações, abre a definição correspondente. O resultado fica guardado para o próximo arranque: pendente, concluída ou falhada.

Se o certificado não coincidir, a atualização pára. A aplicação instalada não é removida. O professor pode copiar a biblioteca local para `Transferências/LerSemBarreiras` antes de decidir o que fazer.

## Testes automáticos

- A política recusa outro identificador, outra assinatura, versão igual ou inferior, Android ou ABI incompatíveis, hash errado, tamanho acima de 1 GiB e espaço insuficiente.
- Uma história acima de 100 MiB é recusada sem ser lida. Uma atualização desse tamanho começa a ser enviada e não carrega o ficheiro inteiro.
- O APK release real é identificado pelo leitor do servidor.
- Um ficheiro arbitrário, um identificador alheio e uma segunda chave ficam de fora da oferta. Duas versões assinadas com a chave actual ficam distinguíveis, e só a mais recente é oferecida.

A instalação no tablet escolar não faz parte destes testes: o mesmo identificador e a mesma chave substituiriam a aplicação que já está na sala. Num emulador isolado, duas versões de teste com a chave actual foram instaladas em sequência. Um marcador em `files/lsb` manteve-se, a versão passou de 1 para 2, uma versão inferior foi recusada e uma segunda chave foi recusada sem remover a aplicação. Esse ensaio não percorre o ecrã do professor nem o `PackageInstaller` da aplicação completa.

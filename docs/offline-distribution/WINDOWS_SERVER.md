# Servidor Windows de conteúdos

A aplicação **Ler sem Barreiras — Servidor de Conteúdos** partilha ficheiros `.lsb` já existentes com os tablets Android, na rede local, sem internet. Usa o protocolo LSBDP/1 descrito em [PROTOCOL.md](PROTOCOL.md). Não grava áudio, não edita histórias e não instala aplicações.

O código está em `windows/content-server`. Reutiliza `mobile/src/distribution/protocol/` e a validação do pacote `.lsb`. Não é uma segunda versão do protocolo.

## O que é diferente do tablet servidor

A identidade TLS do computador fica gravada na pasta de dados do utilizador e é a mesma entre sessões. O certificado é auto-assinado, válido por cinco anos, e a chave privada fica restrita à conta do Windows. O tablet Android continua a gerar um certificado só para a sessão. Nos dois casos o receptor só aceita a ligação se o SHA-256 do certificado coincidir com o anúncio ou com o QR. Não há alteração às tramas.

O servidor Windows não cria uma rede sem fios. O computador e os tablets têm de estar na mesma rede local.

## Instalação

Não é preciso instalar Node.js.

1. Copie a pasta `dist/portable` para o computador da sala.
2. Abra `Iniciar Servidor.cmd`.
3. O navegador abre a janela do servidor. Fica só em `127.0.0.1`. Os tablets não falam com esta página.

Há também `dist/LerSemBarreirasServidor.exe`, um executável único. Para o voltar a gerar:

```text
cd windows/content-server
npm ci
npm test
npm run package
```

A pasta de dados fica em `%LOCALAPPDATA%\LerSemBarreiras\Servidor`. Guarda a identidade, a lista de caminhos e os hashes dos tokens. Não copia as histórias.

## Utilização

1. Adicionar um ou vários `.lsb`, ou uma pasta que os contenha.
2. Confirmar o título, o tamanho e o estado. Um pacote danificado, repetido ou ainda não pronto para os alunos não é enviado. O ficheiro original não é alterado nem apagado.
3. Activar o servidor. Aparecem o nome do computador, o endereço privado, a porta, o código, o QR e a identidade.
4. No tablet: Modo Professor → Receber histórias. Se o computador não aparecer na procura, introduza o endereço, a porta, o código e a identidade.
5. No computador, autorizar o tablet. Só depois disso o catálogo e os ficheiros são enviados.
6. No tablet, receber a história. A aplicação confirma o SHA-256 e importa o pacote. Não volta a correr o reconhecimento de voz.
7. Terminar o servidor antes de fechar a janela. As ligações fecham-se. Nada fica à escuta em segundo plano.

O código muda sozinho ao fim de dez minutos. «Novo código» invalida o anterior. «Revogar» ou «Exigir novo emparelhamento» impedem a retoma com o token antigo e fecham a ligação.

Até cinco tablets podem estar ligados. Cada ligação envia uma história de cada vez, em blocos de 48 KiB, sem carregar o ficheiro inteiro na memória. O limite continua a ser 100 MiB por pacote.

## Firewall

O programa não cria regras de firewall ao arrancar. Se o tablet não conseguir ligar, use **Pedir autorização na rede privada**. O Windows pode pedir confirmação de administrador. A regra permite a porta TCP do servidor apenas no perfil de rede privada, e não abre a rede pública.

Se preferir fazê-lo à mão, com o servidor activo:

```text
netsh advfirewall firewall add rule name="Ler sem Barreiras Servidor" dir=in action=allow protocol=TCP localport=PORTA profile=private
```

A descoberta usa mDNS (`_lsb._tcp.`, UDP 5353). Se a procura automática falhar, a ligação manual chega. Não é criada uma rede sem fios no Windows.

## Sem internet

Desligue o acesso à internet no computador e nos tablets, mantendo a rede local. O servidor não contacta serviços externos. A página de controlo é local. Os tablets usam o endereço privado mostrado no ecrã.

## Problemas

| Sintoma | O que fazer |
| --- | --- |
| O tablet não encontra o computador | Use o endereço, a porta, o código e a identidade. Confirme que estão na mesma rede. |
| A ligação não chega a pedir autorização | Peça a autorização de firewall para a rede privada. Confirme a identidade, carácter a carácter. |
| O código é recusado | O código expirou ou foi substituído. Leia o código actual no computador. |
| A história não entra na lista | O pacote está danificado, passa de 100 MiB, está repetido, ou ainda não está pronto para os alunos. |
| A percentagem não avança | A transferência foi interrompida. No tablet pode retomar. A biblioteca antiga não é substituída por um ficheiro a meio. |
| O tablet diz que a soma SHA-256 não coincide | O envio chegou ao fim, mas o ficheiro gravado no tablet não foi aceite. Nada entra na biblioteca. Isto foi observado uma vez no HOTWAV com uma história de teste de 33 KB; a leitura dessa história não chegou a ser feita. |

## Compilação automática

O fluxo `.github/workflows/windows-content-server.yml` corre os testes e produz o executável como artefacto. Não publica uma release.

# Arquitetura

Este documento registra como o Controle Finanças está organizado e, principalmente, por que
cada decisão foi tomada. O README cobre o que o produto faz e como rodar; aqui fica o raciocínio
que não aparece lendo o código.

## Contexto

O sistema atende uma casa compartilhada por várias pessoas. Isso define três requisitos que
atravessam todas as decisões abaixo:

1. **Vários usuários, vários dispositivos, os mesmos dados.** Quem abre um pacote de arroz em
   casa precisa ver o reflexo disso no celular de quem está no mercado.
2. **Isolamento rígido entre famílias.** Ninguém de fora de uma casa pode ler nada dela, nem por
   erro de código na API.
3. **Uso no mercado, com uma mão e sinal ruim.** A tela de compras precisa ser direta e tolerar
   ações repetidas sem corromper o estoque.

## Visão geral

```
Navegador ──> frontend (Next.js) ──> backend (Fastify) ──> Supabase (Postgres + Auth)
                                            │
                                            └──> Resend (entrega de e-mail)
```

O frontend não conhece o Supabase. Não há URL nem chave do banco no bundle. Toda leitura e
escrita passa pela API, que devolve a sessão em cookie httpOnly.

## Decisões

### 1. Postgres gerenciado no Supabase, e não banco local nem self host

Um SQLite local resolveria o caso de um usuário num dispositivo, que não é o caso. Sincronizar
arquivos entre aparelhos seria reinventar um servidor de banco.

Hospedar a stack completa do Supabase no próprio servidor também foi descartado: são perto de dez
containers a manter e atualizar para um sistema de uso doméstico. O Supabase gerenciado entrega
Postgres, autenticação e Row Level Security prontos, com backup, e o servidor fica só com a
aplicação.

### 2. A API é o único caminho até os dados

Com o frontend falando direto com o Supabase, a regra de negócio acabaria dividida entre cliente
e banco. Concentrar tudo na API deixa um único lugar para validar, auditar e evoluir, e mantém o
navegador sem nenhuma credencial.

### 3. O backend acessa o banco com o token do próprio usuário

A escolha mais importante do projeto. O caminho óbvio seria o backend usar a chave de serviço, que
ignora o RLS, e filtrar por família no código. Qualquer rota esquecida viraria vazamento de dados.

Em vez disso, cada requisição monta um client do Supabase com o JWT de quem está logado. As
políticas de RLS continuam valendo e funcionam como segunda barreira: mesmo uma rota com bug de
autorização não enxerga dados de outra família.

A chave de serviço fica restrita à autenticação, nos momentos em que ainda não existe sessão:
criar a conta no cadastro e no aceite de convite, gerar os links de cadastro e de recuperação, e
gravar a senha depois que o link enviado por e-mail foi verificado. A única leitura de dado de
negócio feita com ela é a do próprio convite, pelo id que chegou no e-mail, porque quem aceita
ainda não tem sessão para ler pelo RLS.

### 4. Invariantes de estoque e rateio moram no banco

Três regras não podem ficar inconsistentes em hipótese alguma, então são triggers:

- Registrar consumo decrementa o estoque, e o check constraint impede que ele fique negativo.
- Finalizar uma compra incrementa o estoque **uma única vez**, na transição de `finalized_at`
  de nulo para preenchido. Editar o valor depois não soma de novo. O mesmo item em duas linhas do
  carrinho soma as duas, e só entram itens do estoque da própria família. Enquanto a compra está
  aberta, cada linha ligada ao estoque anota em `purchase_items.stock_added` a própria quantidade,
  que é o que a finalização vai somar por ela; a anotação é feita por um trigger do próprio item, e
  não pela finalização (ver a ordem das travas na decisão 18). O momento da finalização é gravado
  com o relógio do banco, o mesmo do `created_at` dos itens.
- **A compra finalizada não muda pelo caminho comum.** Um trigger em `purchase_items` recusa
  adicionar, alterar ou remover item de compra finalizada, e outro em `purchases` recusa apagar a
  compra finalizada, reabri-la (mexer em `finalized_at` já preenchido), trocar a família ou a data.
  As travas valem para quem chega como `authenticated` ou `anon`, inclusive direto pelo PostgREST,
  e ficam de fora os papéis administrativos e as funções `security definer` das correções do
  titular (decisão 18). A única exceção são as colunas do vínculo (`stock_item_id`, `stock_factor`,
  `stock_ignored`, `stock_added`) em compra com nota lida pelo QR Code, que a conferência liga e
  desfaz depois da importação. Por isso a nota importada só entra junto com a compra que ela cria,
  ainda aberta, e o RLS recusa pendurá-la numa compra digitada já finalizada. A trava lê a compra
  com `FOR SHARE`, então um item adicionado no instante da finalização espera a finalização
  terminar e é recusado, em vez de entrar sem somar.
  A API confere antes e responde 422, e não 409, porque a fila offline trata 409 como "já
  aplicado" e descarta a operação sem avisar; com 422 ela aparece no aviso de sincronização.
- O item da nota fiscal ligado ao estoque soma **uma única vez**, e desfazer o vínculo tira o que
  ele somou. A compra da nota nasce aberta dentro de `importar_nota_fiscal` e é finalizada no fim,
  sem nenhum item ligado, então o trigger da finalização não soma nada por ela, e quem soma é a
  função `ligar_itens_da_nota`, que trava cada item, pula o que já foi ligado e anota `stock_added`.
  `desfazer_vinculo_do_item` desconta essa anotação na mesma transação, sem deixar o estoque
  negativo, porque parte do que entrou pode já ter sido consumida.
- Só o titular exclui uma compra finalizada ou a nota lida pelo QR Code, e a exclusão desconta o
  que os itens anotaram em `stock_added` antes de apagar (decisão 18).
- A soma do rateio nunca passa do valor total, e o status vira `fechado` sozinho quando a soma
  iguala o total. Vale nos dois sentidos: mexer no rateio e também corrigir o total, que é
  recusado se ficar abaixo do já rateado.
- Toda mudança no valor de uma compra fica registrada em `purchase_value_changes`, com o valor
  antigo, o novo, quem mudou e quando. Quem grava é um trigger, então nenhuma rota precisa lembrar
  de fazê-lo, e a tabela não aceita escrita pela API, o que impede apagar ou adulterar o rastro.

No código da API essas regras dependeriam de todas as rotas lembrarem de aplicá-las. No banco,
valem para qualquer escrita, inclusive uma correção manual pelo SQL Editor.

### 5. Sessão em cookie httpOnly com domínio pai compartilhado

Tokens em `localStorage` ficam expostos a qualquer XSS. Em cookie httpOnly o JavaScript da página
não os lê. Como frontend e API ficam em subdomínios diferentes (`app.` e `api.app.`), o cookie
usa o domínio pai comum. O escopo é deliberadamente estreito: um domínio pai mais amplo mandaria o
cookie de sessão para outros sistemas hospedados no mesmo domínio.

O `SameSite` não é fixo porque depende de onde a API está. Em subdomínios do mesmo domínio
registrável o navegador trata a chamada como same site e um cookie `Lax` viaja normalmente. Numa
API hospedada em outro domínio, o `Lax` seria descartado em toda requisição e a sessão cairia a
cada carga de página, então ali a sessão usa `SameSite=None`, que exige TLS. A escolha é feita por
requisição, comparando o host da API com o `FRONTEND_ORIGIN`.

### 5.1 A sessão é renovada sem o usuário perceber

O app é de uso doméstico e diário, quase sempre no celular. Pedir login a cada visita seria o
mesmo que pedir senha para abrir a geladeira, então a sessão precisa sobreviver a semanas de
intervalo.

O access token do Supabase vale uma hora; o refresh token é o que dá longevidade, e seu cookie
vive 400 dias, o teto que o navegador aceita para um cookie persistente. Qualquer requisição que
chegue com o access token vencido é renovada no próprio servidor, que regrava os cookies e segue
atendendo, em vez de devolver 401. O cliente ainda tem o retry que renova e repete a chamada, mas
ele passou a valer também para `/auth/me`, que é justamente quem decide se o app abre na tela de
uso ou no login. Antes, qualquer rota `/auth/` estava fora do retry, e o efeito prático era pedir
login de novo uma hora depois do último acesso, mesmo com refresh token válido por 30 dias.

Como o refresh token do Supabase é de uso único, renovações simultâneas com o mesmo token
derrubariam a sessão de uma das requisições. O servidor guarda a renovação em andamento por token
e faz as concorrentes esperarem a mesma promessa.

Falha de rede não é mais tratada como sessão encerrada. O frontend guarda o último perfil
conhecido, que não contém token nenhum, e só o descarta quando a API responde 401 de fato. Abrir o
app sem sinal mostra a tela de uso com erro de carregamento, e não a tela de login.

### 6. Erros do banco nunca chegam crus ao cliente

Mensagens do Postgres carregam nomes de tabela, constraint e detalhes de schema. A API traduz cada
código conhecido para uma resposta HTTP com texto próprio e registra o restante no log, devolvendo
apenas "Erro interno". A exceção são os erros levantados pelos triggers do projeto, que já são
escritos para o usuário final.

Para exceções que escapam da tradução, o tratador global faz o mesmo papel, e a posição dele no
`server.ts` importa: cada rota guarda o tratador vigente no momento em que é criada. Registrado
depois das rotas, como chegou a estar, ele não valia para nenhuma, e a mensagem crua de qualquer
exceção ia ao cliente no formato padrão do Fastify. Por isso ele é a primeira coisa configurada.

### 7. Configuração validada na inicialização

Variáveis de ambiente passam por um schema na subida do processo. Uma URL pública sem protocolo,
ou com `http` fora de localhost, derruba o boot com a causa explícita. A alternativa seria um CORS
quebrado em produção sem nenhuma pista no log, que foi exatamente o que motivou a checagem.

### 8. Ordem das seções aplicada no cliente

Os grupos de mercado têm uma ordem canônica guardada no banco (`sort_order`). O detalhe de uma
compra, porém, traz o grupo dois níveis abaixo (`purchase_items`, `stock_items`, `stock_groups`),
e o PostgREST não ordena registros pai por coluna de tabela embarcada. Uma view ou RPC só para
isso duplicaria o formato já entregue pelo embed.

A ordenação por seção é feita no frontend, num helper único usado pelas três telas. O volume é de
dezenas de itens por família, então o custo é irrelevante, e o banco continua dono da ordem.

### 9. Deploy atrás de um Traefik já existente

O servidor de produção já roda um Traefik compartilhado por outros sistemas. Em vez de publicar
portas, os containers entram na rede do proxy e declaram as próprias rotas por labels, com HTTPS
automático. Os nomes de router e service levam um prefixo para não colidir com os demais sistemas,
porque esses nomes são globais no Traefik.

As labels ficam num arquivo à parte, o `docker-compose.traefik.yml`, somado ao principal quando o
`.env` da raiz traz um domínio. Domínios reais, credenciais do servidor e procedimentos de operação
continuam num repositório privado de infraestrutura, mas a forma de publicar mora aqui, junto do
código que ela publica.

### 10. Ambiente local com um único comando

Quem clona o projeto, seja para avaliar ou para contribuir, precisa vê-lo funcionando sem criar
conta em serviço nenhum e sem instalar nada além do Docker.

O caminho óbvio seria o Supabase CLI, mas ele é uma ferramenta a mais, exige Node e obriga a copiar
chaves geradas na hora para o `.env`. Em vez disso, o compose monta só o subconjunto do Supabase
que o backend usa: Postgres, GoTrue e PostgREST, atrás de um nginx que reproduz os caminhos
`/auth/v1` e `/rest/v1` do serviço hospedado. Para o `supabase-js` não há diferença.

A ordem de subida é o ponto delicado. O schema referencia `auth.users` e funções de `auth` que o
GoTrue cria nas próprias migrations, então um serviço de migração só roda depois que o GoTrue está
saudável, e o PostgREST só sobe depois da migração, para não guardar em cache um schema vazio. O
controle do que já foi aplicado usa a mesma tabela do Supabase CLI, então reiniciar o ambiente não
reaplica nada.

As chaves do ambiente são JWTs assinados com um segredo local e validade longa, fixados no compose.
As chaves de demonstração do compose oficial do Supabase expiram em 2027, o que quebraria o
ambiente sem nenhuma mudança no código.

O arquivo que define a senha dos papéis internos merece um cuidado que não é óbvio. Ele roda dentro
do `migrate.sh` da própria imagem do Postgres, junto dos scripts que criam os schemas do Supabase, e
um erro ali interrompe a sequência inteira: o banco sobe saudável, porém sem as migrations
seguintes. O sintoma aparece longe da causa, no GoTrue reiniciando sem parar com `must be owner of
function uid`, porque o dono das funções do schema `auth` é ajustado por uma dessas migrations que
nunca rodaram. Por isso o script só altera os papéis que existirem de fato, em vez de assumir a
lista do compose oficial, que inclui papéis criados por serviços que este projeto não usa.

O único serviço externo restante era o Resend. Sem a chave, o backend imprime o e-mail com o link
no log em vez de enviar, o que mantém convite e recuperação de senha testáveis. Para isso nunca
acontecer em produção por esquecimento, a chave é obrigatória sempre que a aplicação roda em https,
e a validação da configuração recusa a subida sem ela.

O schema também deixou de ser um arquivo avulso e virou a primeira migration. Assim o mesmo arquivo
serve ao ambiente local e a um projeto hospedado, e mudanças futuras entram como novas migrations
em vez de edições num script gigante.

### 11. O banco em container é um substituto, não o padrão

O Supabase em containers existe para quem ainda não tem credenciais. Quando elas existem, subir um
Postgres ao lado seria desperdício e, pior, uma fonte de confusão: o app apontaria para um banco
vazio enquanto os dados reais estariam no projeto hospedado. Foi exatamente o que aconteceu quando o
compose trazia `SUPABASE_URL` fixa apontando para o gateway interno, ignorando o `backend/.env`.

A separação ficou em dois arquivos. O `docker-compose.yml` sobe só a aplicação e lê a conexão do
`backend/.env`, o mesmo arquivo que serve ao backend rodando fora do Docker. O
`docker-compose.local.yml` acrescenta `db`, `auth`, `migrate`, `rest` e `gateway`, e sobrescreve a
conexão do backend para apontar ao gateway interno, o que também impede uma credencial de projeto
hospedado de vazar para o ambiente local.

A publicação seguiu o mesmo desenho, num terceiro arquivo. Daí a divisão que separa os quatro
arquivos: o principal descreve a aplicação, o `local` substitui o Supabase hospedado, o `traefik`
troca portas do host por rotas no proxy, e qualquer combinação deles é válida, inclusive um app
público com banco em container.

A regra de onde cada coisa mora saiu disso. Credencial fica no `backend/.env`, que é o arquivo
entregue ao container e que serve também ao backend fora do Docker. Topologia fica no `.env` da
raiz, porque é o compose que sabe em que porta ou domínio o app foi publicado, e é ele que precisa
contar isso ao backend através de `FRONTEND_ORIGIN` e `APP_BASE_URL`.

Quem escolhe a combinação é o `compose.sh`, pela `SUPABASE_URL` do `backend/.env` e pelo
`FRONTEND_HOST` do `.env` da raiz. Uma URL ausente,
vazia ou apontando para a própria máquina significa que o banco precisa ser criado, e é esse último
caso que mantém o `backend/.env.example` funcionando: ele vem preenchido com o endereço do gateway
local, então copiá-lo não engana a escolha.

O alvo da verificação é o `backend/.env` e nada mais, porque é o arquivo que o compose entrega ao
container. Uma variável exportada no shell não mudaria o que o backend recebe, já que o valor do
`env_file` prevalece, então também não deve mudar a decisão. Declarar a variável no `environment`
para aceitar as duas origens não resolve: o Compose a anula quando ela não existe no ambiente, e o
valor que vinha do `env_file` se perde.

### 12. Limite de tentativas por IP, lido através do proxy

Login, cadastro, recuperação e redefinição de senha, aceite de convite e renovação de sessão são
alcançáveis sem conta, então são as rotas que um atacante usa para adivinhar senha ou disparar
e-mail em massa pelo Resend. Elas têm limite por IP. Das rotas com sessão, só têm limite as que
custam caro ou saem da aplicação: consulta à SEFAZ (decisão 15), PDF e e-mail de relatório
(decisão 21).

O ponto delicado é descobrir o IP. Atrás do Traefik, toda conexão chega do endereço do próprio
proxy, e sem configuração o limite valeria para todos os usuários juntos, de modo que um único
atacante bloquearia o login de todo mundo. Confiar cegamente no `X-Forwarded-For` erra para o outro
lado, porque o cliente escreve o que quiser nesse cabeçalho e escapa do limite.

A saída é confiar só em endereços de proxy. O Traefik fala com o backend pela rede interna do Docker,
sempre de endereço privado, e quem vem da internet chega com endereço público. Com `TRUST_PROXY`
em `uniquelocal`, o backend aceita o cabeçalho apenas quando a conexão vem de rede privada e pega o
último endereço público da cadeia, que é o que o Traefik anotou e o cliente não controla. A
contagem de saltos, que seria o atalho óbvio, não serve: esta versão do Fastify a recusa em
silêncio, justamente por não validar quem está do outro lado da conexão.

### 13. Cadastro confirmado por e-mail, e senha criada só depois

Sem confirmação, qualquer um cadastrava o e-mail de outra pessoa, ocupando o endereço e travando
convites futuros para ele. A primeira ideia, pedir a senha no cadastro e mandar um link para
confirmar, deixa uma brecha pior. Quem cadastra o e-mail alheio escolhe a senha, o link chega na
caixa da vítima, e ela, achando que é dela, ativa uma conta cuja senha o atacante conhece.

Por isso o cadastro pede só nome, família e e-mail, e cria a conta sem senha e sem confirmação, o
que já impede o login. O link enviado pelo Resend leva a uma tela onde a pessoa cria a senha. Só
então a família é criada e a sessão começa. Quem define a senha é quem controla a caixa de entrada,
e cada link novo invalida o anterior e só pode ser usado uma vez. O aceite de convite segue o mesmo
princípio desde o início, porque o id do convite só existe no e-mail.

Cadastrar um e-mail que já tem conta devolve a mesma resposta de um cadastro novo, para o cadastro
não servir para descobrir quais e-mails existem. A dona da conta recebe na própria caixa um aviso
com o caminho para redefinir a senha.

A senha é gravada pela API administrativa, depois de o link ser verificado. O cliente do usuário
montado só com o token no cabeçalho não tem sessão própria, e o `updateUser` dele falha com "Auth
session missing", que é o motivo de a recuperação de senha ter ficado sem funcionar até aqui.
Gravar a senha também encerra todas as sessões da conta, inclusive a aberta pelo link, então o
backend entra de novo com a senha recém criada e é essa sessão que vai para os cookies.

### 14. Bloqueio de login por conta

O limite por IP não protege uma conta de quem tenta senhas a partir de vários endereços. Depois de
cinco senhas erradas para o mesmo e-mail, o login dele fica bloqueado por cinco minutos, inclusive
para a senha certa, senão o bloqueio não serviria para nada. A partir do terceiro erro a resposta
avisa quantas tentativas restam, e um acerto zera a contagem. Redefinir a senha pelo link também
libera o bloqueio, porque prova que a pessoa é dona do e-mail.

O efeito colateral conhecido é que alguém pode bloquear a conta de outra pessoa errando a senha de
propósito. Cinco minutos é curto o bastante para isso incomodar pouco, e o link de redefinição
continua funcionando durante o bloqueio. O estado fica na memória do processo: reiniciar o backend
libera os bloqueios, o que é aceitável com uma única instância e evita consultar o banco a cada
tentativa de login.

### 15. Nota fiscal lida pelo QR Code através de uma conexão residencial

O QR Code da NFC-e traz a URL da consulta pública do estado, com a chave e um hash que dispensa
captcha. A página segue o leiaute nacional da consulta resumida (o XSLT do ENCAT), e a API lê
dela itens, total, pagamentos e cabeçalho, primeiro pela marcação (`tabResult`, `txtTit`, `Rqtd`,
`RUN`, `RvlUnit`, `valor`) e depois pelo texto corrido. Os testes ficam em
`backend/src/lib/nfce.test.ts`, com um cupom real como modelo.

**Quem busca a página não é a API.** Em produção a SEFAZ SP derrubou todas as conexões da VPS
(`ECONNRESET`). Uma Edge Function do Supabase executada em São Paulo teve o mesmo resultado, o
que mostrou que o portal recusa IPs de datacenter, e não só estrangeiros. Da internet de casa a
consulta funciona, mas o navegador não pode ler a página por outro site, porque o portal não
libera CORS.

A busca fica então com o serviço [comunica sefaz](https://github.com/JhonatanMaster/comunica-sefaz),
um container pequeno que roda numa internet residencial no Brasil:

```
App ──> API (VPS) ── fila em memória ──> comunica sefaz (casa) ──> SEFAZ SP
                  <── página em base64 ──┘
```

- **Só conexões de saída.** O serviço mantém uma requisição aberta em `GET /relay/sefaz/proxima`
  (long polling de 25 segundos), busca a página e devolve em `POST /relay/sefaz/resultado/:id`.
  Não precisa de porta aberta, túnel nem IP fixo, e funciona atrás do CGNAT da operadora.
- **Token compartilhado** (`SEFAZ_RELAY_TOKEN`, comparado em tempo constante). Sem ele as rotas
  respondem 404 e a leitura automática fica desligada.
- **A mesma trava `gov.br` dos dois lados.** O serviço só busca portais da SEFAZ, e a API confere
  de novo o endereço final antes de usar a página.
- **Serviço desligado não trava o app.** Sem contato há mais de 45 segundos, a API responde na hora
  que a leitura está indisponível e oferece registrar só com a chave. Uma consulta sem resposta
  em 35 segundos é abandonada.
- **A fila mora na memória** do processo, como o bloqueio de login. Com uma única instância basta,
  e uma consulta perdida num reinício só faz a pessoa ler o QR Code de novo.

Compra, itens e nota nascem numa única função do banco (`importar_nota_fiscal`, `security
invoker`). Logo depois, os itens com vínculo aprendido são ligados ao estoque por
`ligar_itens_da_nota` (decisão 16); uma falha nessa etapa não desfaz a importação, e os itens só
ficam pendentes de conferência. A página é guardada sem nada executável e exibida num `iframe` com `sandbox` vazio. A
chave é única por família, e a mesma nota lida duas vezes devolve a compra que já existe.

**Cupom no leiaute do DANFE NFC-e.** A SEFAZ não entrega o XML da NFC-e ao consumidor, nem com
certificado digital, então o cupom é montado no navegador com o que foi guardado na leitura:
emitente, itens, totais, pagamento, chave, protocolo e o QR Code da consulta. Ele é a primeira
vista da nota e pode ser baixado em PDF na largura da bobina (80 mm), gerado pelo `jsPDF` no próprio
aparelho, sem passar pela API. As divisões de tributos e de consumidor ficam de fora porque a
consulta resumida não as traz, e o cupom avisa que não substitui o documento fiscal. Notas
informadas só pela chave ou pelo número não têm itens e continuam com "Ver na SEFAZ".

**Nota informada à mão.** Quando o serviço está desligado, ou para quem prefere, a nota entra como
dado da compra: a chave de acesso ou só o número, informados na compra avulsa, ao finalizar ou
depois, em Editar. A chave é validada pelo dígito verificador no app e na API antes de qualquer
escrita, e pode ser lida do QR Code pela câmera, sem consultar nada. "Ver na SEFAZ" copia a chave e
abre o portal do estado numa nova aba. As notas informadas usam os status `so_chave` e `so_numero`
e podem ser corrigidas por qualquer membro. A nota lida pelo QR Code (`importada`) continua sendo o
retrato do que a SEFAZ devolveu, e a linha dela em `fiscal_notes` não muda, mas o titular pode
corrigir quantidade e preço dos itens da compra (o nome fica como a nota trouxe), tirar a nota da
compra quando ela não é daquela compra, ou excluir a nota junto com a compra (decisão 18). Por
isso o cupom pode mostrar uma soma dos itens diferente do total da nota depois de uma correção.

### 16. Vínculo aprendido entre o produto da nota e o item do estoque

A nota descreve o produto como o mercado cadastrou ("MISTURA PARA BOLO DONA BENTA 450G COCO") e a
despensa como a família chama ("Mistura para bolo"). Perguntar a cada nota seria inviável, então a
primeira conferência ensina o app, e o vínculo fica em `product_links`.

- **Loja e código primeiro.** O código do produto é interno de cada loja, então só vale junto do
  CNPJ do emitente. É o vínculo mais confiável e é aplicado sozinho na importação.
- **Descrição como reserva.** Para loja que não informa código, e para reconhecer o produto em
  outra loja, vale a descrição normalizada (caixa alta, sem acento, espaços simples), calculada
  sempre pela API a partir do item gravado, nunca a partir do que o cliente enviou.
- **Ambiguidade não decide sozinha.** Se a mesma descrição foi ligada a destinos diferentes em lojas
  diferentes, o vínculo por descrição é descartado e o item volta a pedir conferência.
- **Fator.** Guarda quanto 1 unidade da nota vale no estoque. Pacote vendido por unidade vale 1;
  carne vendida em kg e contada em bandejas vale outra coisa. Só é perguntado para itens a peso, na
  primeira vez.
- **Sugestão pelo nome nunca é aplicada sozinha.** Sem vínculo, a API sugere o item da despensa
  com mais palavras em comum, aceitando as abreviações do cupom (BISC, HIG, LIMP). A abreviação
  vale meia palavra, então sozinha nunca sugere nada: MAC não vira "Macarrão" nem SAL vira
  "Salsicha". É um palpite marcado como sugestão, e só vale depois de a pessoa confirmar.
- **Criar reaproveita.** Pedir um item novo com o nome de um que já existe na família liga ao
  existente, em vez de dividir o estoque entre dois itens iguais. A tela já troca a escolha para o
  item existente, para o fator ser perguntado na unidade dele, e o banco recusa se a unidade pedida
  for outra.
- **Desfazer.** O item ligado ao produto errado pode ser desfeito: sai do estoque o que ele somou, e
  o vínculo aprendido é apagado, senão a próxima nota da mesma loja repetiria o erro.
- **`security invoker` em vez de `definer`.** `ligar_itens_da_nota` e `desfazer_vinculo_do_item`
  rodam com o token do usuário, como `importar_nota_fiscal`, então o RLS de cada tabela vale como
  numa escrita comum e nenhuma delas precisa repetir a checagem de família. A exceção é
  `excluir_nota_importada`, que passou a ser só do titular e virou um invólucro de `excluir_compra`,
  `security definer` como as demais correções do titular (decisão 18).
- **Remover não esquece.** Tirar um item, tirar a nota da compra ou excluir a compra não apaga o
  vínculo aprendido, porque o produto continua sendo o mesmo. Só o Desfazer da conferência esquece.

### 17. Inflação da sua casa

O índice oficial mede uma cesta média. A pergunta da família é outra: quanto a compra que ela faz
de verdade ficou mais cara. A função `household_inflation` responde por item do estoque, e a API
(`lib/inflacao.ts`) monta a cesta.

- **Cesta recente.** Cada item pesa pela quantidade que entrou no estoque na janela recente, então
  o total compara o que a família pagou agora com o que pagaria pela mesma compra antes. Produto
  que deixou de ser comprado não puxa o resultado.
- **Âncora na última compra ligada, não no dia de hoje.** A janela recente é o mês que termina na
  compra mais recente com itens ligados. Ancorada em hoje, a família que passou um mês sem importar
  nota ficaria sem comparação nenhuma.
- **Janelas com tolerância.** A janela antiga tem dois meses, centrada em 3, 6 ou 12 meses antes da
  âncora, porque ninguém compra o mesmo produto todo mês no mesmo dia. Só entram itens presentes
  nas duas janelas.
- **Preço por unidade do estoque.** O preço é o total pago dividido por `quantidade × fator`, e por
  isso só valem itens ligados pela nota (`stock_factor` preenchido). Sem o fator, o mesmo produto
  em embalagens diferentes pareceria subir ou cair de preço.
- **Mínimo de 3 produtos.** Com menos, um único item que subiu muito decide o resultado sozinho, e
  a tela explica quantos faltam em vez de mostrar um percentual.
- **Leitura com o token do usuário.** A função é `security invoker` e `stable`, então o RLS de
  compras e notas limita a leitura à família de quem pede.

### 18. Correções do titular

A nota lida pelo QR Code chega certa, mas a compra digitada à mão pode ter item, quantidade ou
preço errado, e a nota pode ter sido lida na compra errada. Com a compra finalizada travada no
banco (decisão 4), as correções passam por funções próprias, todas só do titular, cada uma
registrada em `purchase_corrections`:

| Função | O que faz |
|---|---|
| `corrigir_item_da_compra` | Corrige nome, quantidade e preço de um item. Na compra com nota importada o nome não muda, porque é a chave do vínculo aprendido. O item com total da linha recebe o total novo, informado ou recalculado |
| `remover_item_da_compra` | Tira o item e desconta o que ele somou |
| `adicionar_item_na_compra` | Põe um item esquecido, só em compra sem nota importada. O item do estoque soma a quantidade |
| `remover_nota_da_compra` | "Esta nota não é desta compra". Tira a nota e todos os itens dela, desconta o estoque e apaga a forma de pagamento e o nome da loja (`notes`), que vieram da nota. Data, valor, rateio e histórico do valor ficam |
| `corrigir_data_da_compra` | Corrige a data da compra finalizada |
| `excluir_compra` | Desconta o estoque, guarda um retrato da compra (data, valor, loja, itens, chave da nota) e apaga; o cascade leva itens, rateio, histórico do valor e nota. `excluir_nota_importada` chama esta |

- **`security definer`, com a checagem feita à mão.** A trava dos itens recusa qualquer escrita em
  compra finalizada vinda de `authenticated`, então as funções rodam como dono das tabelas. Cada
  uma confere sozinha, com `private.is_family_titular`, que quem chama é titular da família da
  compra, e quem não é da família recebe `P0002` (compra não encontrada) em vez de `42501`, para não
  descobrir que ela existe. Como o RLS não vale dentro delas, toda consulta filtra pela família da
  compra travada, inclusive o item do estoque e o grupo informados.
- **Bypass das travas por `current_user`.** Os triggers de proteção deixam passar quando o papel
  corrente não é `authenticated` nem `anon`. Dentro de uma função `definer` o papel corrente é o
  dono, o mesmo vale para o cascade de chave estrangeira e para o `service_role`, e o padrão é o de
  `proteger_campos_do_convite` (20261004000000).
- **Livro do estoque por item.** O estoque acompanha cada correção pelo que o item anotou em
  `stock_added`, e não pela quantidade, que pode ter mudado. Corrigir soma ou desconta só a
  diferença; remover, tirar a nota e excluir descontam a anotação, agregada por item do estoque,
  sempre com piso zero. O histórico guarda o pedido e o aplicado, que diferem quando o desconto
  pararia abaixo de zero. Item sem anotação nunca somou, e as correções também não mexem no
  estoque por ele.
- **Ordem das travas.** As funções de correção travam a compra, depois os itens em ordem de id,
  depois o item do estoque, a mesma ordem de `ligar_itens_da_nota` e `desfazer_vinculo_do_item`,
  que passaram a travar a compra com `FOR SHARE` antes dos itens. A edição comum de um item do
  carrinho é a exceção inevitável: o Postgres trava a linha do item antes de rodar o trigger, que
  só então trava a compra com `FOR SHARE`. Para essa ordem nunca cruzar com a de quem trava a
  compra primeiro, nada que trava a compra escreve depois em itens de outra operação em curso: a
  finalização só lê os itens (a anotação de `stock_added` vem do trigger do próprio item), e o
  cancelamento de uma compra aberta apaga os itens antes da compra, em vez de deixá-los para o
  cascade. As correções e a conferência da nota rodam em compra finalizada, onde a edição comum já
  é recusada.
- **Adicionar é idempotente.** O id do item adicionado nasce no aparelho. Repetir a adição com o
  mesmo id, depois de uma resposta perdida, devolve o que já foi feito, sem criar outro item nem
  somar o estoque de novo, mesmo que o item já tenha sido removido.
- **Rotas próprias.** As correções de item usam `/finalized-items`, separado de `/items`, porque a
  fila offline usa `/items` e uma correção nunca entra na fila: ela esbarra na permissão do
  titular e mexe no estoque, e a pessoa precisa saber na hora se deu certo. Sem rede, a tela avisa
  que corrigir precisa de internet. Com alterações da compra ainda na fila, os botões esperam a
  sincronização terminar.

### 19. Manutenções de veículo e a nota com dois donos

A nota da oficina é a mesma NF-e ou NFC-e do mercado, então a leitura, a página guardada e o cupom são
os mesmos. O que muda é o dono. `fiscal_notes` aponta para uma compra ou para uma manutenção, e uma
restrição do banco exige exatamente um dos dois.

- **Uma tabela só de notas.** A chave única por família vale entre os dois usos, e a mesma nota não
  vira uma compra e uma manutenção. Uma tabela à parte perderia essa garantia.
- **Chave em uso sem revelar onde.** A nota de uma manutenção privada não aparece para o resto da
  família. `nota_ja_registrada` responde só se a chave está em uso, e a compra é recusada antes de ser
  gravada. A recusa é 422, porque a fila offline lê 409 como alteração já aplicada.
- **Nova tentativa conferida.** O id da manutenção nasce no aparelho. Repetir o envio igual devolve a
  que já foi gravada, e repetir com dados diferentes é recusado, para a correção não se perder.
- **Itens separados.** Os itens da nota de manutenção ficam em `fiscal_note_items`. O estoque e a
  inflação partem de `purchase_items`, então filtro de óleo não chega a nenhum dos dois, sem depender
  de um filtro lembrado em cada consulta. Registrar a manutenção como compra com um marcador foi
  descartado por esse motivo.
- **Um valor por manutenção.** Vários serviços dividem a mesma nota, e não há como saber quanto custou
  cada um. Por isso não existe total por serviço.
- **Visibilidade como a do combustível.** Individual por padrão, compartilhada quando o titular liga
  `families.manutencoes_compartilhadas`. Compartilhada, qualquer membro lança em qualquer veículo, e
  cada um altera e exclui só o que lançou. A nota, os itens e os nomes de serviço seguem a
  visibilidade da manutenção. Com o compartilhamento desligado de novo, quem lançou no carro do outro
  continua vendo o que lançou.
- **Nada some com a conta.** Apagar a conta de um membro deixa `created_by` nulo em vez de apagar as
  manutenções, porque a do casal pode estar no carro do outro.
- **Prévia guardada no servidor.** A nota é lida antes de salvar, para a pessoa conferir. A API guarda
  a leitura em memória por 15 minutos, por pessoa, família e chave, e ao salvar o app manda só o
  conteúdo do QR Code. Itens e total nunca vêm do cliente.

### 20. Leitura de código de barras no navegador

O código de barras da NF-e é um CODE-128 com os 44 números da chave. O Safari não tem o
`BarcodeDetector`, e o jsQR só lê QR Code. O leitor usa, nesta ordem, o detector do navegador, o
`zxing-wasm` e o jsQR.

- **O wasm sai do próprio app.** O pacote buscaria o arquivo num CDN. `scripts/copiar-wasm.mjs` copia
  para `public/wasm` antes de cada build, com a versão no nome, para o cache nunca misturar versões.
- **Os dois formatos são sempre procurados.** O seletor troca só a moldura. Código de barras que não é
  uma chave válida é ignorado e a leitura continua.
- **Só a chave.** Sem o hash do QR Code a SEFAZ exige captcha, então o código de barras não traz valor
  nem itens.
- **Endereço conferido antes da consulta.** O QR Code pode trazer qualquer endereço. Só o que termina
  em `.gov.br` chega ao serviço comunica sefaz, que roda dentro de uma rede de casa.

### 21. Relatórios somados no banco, PDF e e-mail feitos no servidor

- **Soma no banco.** O PostgREST corta listas em mil linhas, e um total feito sobre a lista cortada
  sairia errado em silêncio. Cada relatório é uma função que devolve um único JSON. As funções são
  `security invoker`, então cada pessoa soma só o que pode ver, e a resposta avisa quando o
  combustível ou as manutenções estão no modo individual.
- **O que entra.** Compras finalizadas pela data da compra e pelo valor inteiro, porque o rateio só
  divide quem paga. Compra sem valor fica fora da soma e é contada à parte. Compra aberta não entra.
- **PDF no servidor.** Se o app mandasse o PDF pronto para anexar, qualquer conta enviaria um arquivo
  qualquer pelo nosso remetente. O cliente manda só o tipo, o período, o veículo e o destinatário. O
  `pdfkit` desenha sem navegador, o que mantém a imagem Docker pequena.
- **Limites.** O envio aceita um destinatário e vai até 10 por hora e 30 por dia por pessoa, além do
  limite por IP. A falha do Resend devolve a vaga, mas as tentativas têm teto próprio. O período vai
  até 5 anos e o PDF até 10 mil linhas, e o desenho cede a vez para as outras requisições.
- **Nome sem link.** O nome da pessoa e da família aparece no e-mail e é texto livre. Os sinais que
  formariam um endereço são removidos, para ninguém divulgar golpe pelo remetente do app.

## Modelo de dados

| Entidade | Papel |
|---|---|
| `families` | A casa. Tem um titular (`owner_user_id`) |
| `family_members` | Quem tem acesso. Status `convidado` até o aceite, `ativo` depois |
| `people` | Quem participa do rateio, com ou sem login |
| `stock_groups` | Seções do mercado com ordem de percurso |
| `stock_items` | Itens da despensa com mínimo, ideal e quantidade atual |
| `stock_consumption_events` | Histórico de consumo, base para os comparativos |
| `purchases` / `purchase_items` | Compras e seus itens, de reposição ou avulsas. `stock_added` guarda quanto cada item somou de fato no estoque |
| `purchase_splits` | Contribuição de cada pessoa numa compra |
| `purchase_corrections` | Histórico das correções do titular numa compra finalizada, com o antes, o depois e o que mudou no estoque. Só leitura pela API |
| `vehicles` / `vehicle_maintenances` | Veículos e manutenções, cada uma com um valor |
| `maintenance_services` / `vehicle_maintenance_services` | Nomes de serviço de cada pessoa e os serviços de cada manutenção |
| `fiscal_note_items` | Itens da nota de uma manutenção, fora do estoque e da inflação |
| `fiscal_notes` | Nota fiscal de uma compra ou de uma manutenção: lida pelo QR Code, com itens e a página da SEFAZ, ou informada pela chave ou pelo número |
| `product_links` | Vínculo aprendido entre o produto da nota (CNPJ e código, ou descrição) e o item do estoque, com o fator ou a marca de ignorado |
| `bill_categories` / `bills` / `bill_splits` | Contas da casa e rateio |

A view `shopping_list` expõe os itens abaixo do mínimo, já com a quantidade sugerida e a seção.
Ela usa `security_invoker`, então herda o RLS das tabelas de origem.

## Regras de negócio

**Estoque.** Um item nasce com a quantidade ideal. Quando a quantidade atual chega ao mínimo, ele
entra na lista de compras sugerindo `ideal − atual`. Com arroz em mínimo 1 e ideal 3, sobrar 1
pacote sugere comprar 2; zerar sugere comprar 3.

**Compra.** No mercado a pessoa ajusta a quantidade de cada item conforme coloca no carrinho, e
pode levar mais ou menos que o sugerido. Ao finalizar, o estoque recebe o que foi comprado de
fato. O valor pode ser informado na hora ou depois, e corrigido quando foi digitado errado. Cada
correção aparece no histórico da compra com o valor anterior riscado, o autor e o horário.

**Nota e estoque.** Cada item da nota importada fica pendente, ligado ou ignorado. Ligar soma
`quantidade × fator` no estoque uma única vez; ignorar marca o produto para não perguntar de
novo. O item criado na conferência nasce com o que foi comprado como ideal e mínimo 0, então só
entra na lista de compras quando zerar, até a pessoa definir quando quer repor. Excluir a nota ou
desfazer o vínculo de um item devolve o estoque ao que era, sem passar de zero.

**Correções.** Compra finalizada não muda pelo carrinho. O titular corrige quantidade e preço de
um item (e o nome, se a compra não veio de nota lida pelo QR Code), remove item, adiciona item em
compra sem nota importada, corrige a data, tira a nota que não é daquela compra ou exclui a compra.
O estoque sobe ou desce só pela diferença, sem ficar negativo, e cada correção aparece no histórico
de correções da compra, com o autor e o horário.

**Rateio.** A soma das contribuições precisa fechar exatamente com o total. Compra sem valor
definido não pode ser rateada.

**Permissões.** Todo membro ativo lê e escreve os dados da família, inclusive o valor e o rateio de
uma compra finalizada e o cancelamento de uma compra aberta. Só o titular convida e remove
membros, corrige compra finalizada, exclui compra finalizada e exclui ou tira a nota lida pelo QR
Code.

Combustível e manutenções são a exceção. Cada pessoa vê os próprios registros, e só o titular liga o
compartilhamento, separado para cada um. Mesmo compartilhado, cada um altera e exclui só o que lançou.

## Roadmap

A base (estoque, compras e acesso multi família) está entregue. A próxima fase completa a parte
financeira:

1. **Rateio de compras.** A API existe; falta a tela de pessoas e a de rateio por compra.
2. **Contas da casa.** Tabelas e triggers existem; faltam rotas, telas e as categorias padrão
   (água, luz, internet, gás de cozinha e outras).
3. **Comparativos.** Gastos por pessoa no mês, total mês a mês somando compras e contas, e itens
   consumidos por mês a partir de `stock_consumption_events`.

A ordem importa: os comparativos dependem dos dados produzidos pelas duas etapas anteriores.

## Limitações conhecidas

- O Safari do iOS ignora `user-scalable=no` desde o iOS 10. Lá o duplo toque deixa de dar zoom,
  mas o gesto de pinça continua funcionando.
- A leitura automática da nota depende do serviço comunica sefaz ligado numa internet residencial
  (decisão 15). Com ele desligado, a nota entra só pela chave ou pelo número, sem itens para ligar
  ao estoque.
- A sugestão pelo nome na conferência é uma heurística de palavras em comum. Ela erra com nomes
  muito curtos ou genéricos, e por isso nunca é aplicada sem confirmação (decisão 16).
- Antes da trava no banco (decisão 4), a API antiga aceitava mexer em item de compra finalizada.
  Itens adicionados depois da finalização nunca somaram e ficaram sem `stock_added`, e quantidades
  alteradas depois dela deixaram a anotação calculada pela quantidade atual, que pode não ser a que
  somou. As correções do titular não mexem no estoque por item sem anotação, e o titular acerta o
  resto pelo estoque. O backfill compara o `created_at` do item com o `finalized_at`, que vinha do
  relógio da API, com cinco segundos de margem; um item adicionado depois da finalização dentro
  dessa margem pode ter ficado anotado sem ter somado.
- Na correção de item, preço vazio mantém o preço atual. Não há como apagar o preço unitário de um
  item, só trocá-lo por outro valor.
- Os membros continuam podendo alterar `stock_items` diretamente, como antes, e por isso as
  colunas do vínculo em compra com nota importada ficam liberadas a eles. A trava protege a
  compra e o histórico, não a quantidade em estoque.
- A inflação da sua casa só enxerga produtos das notas lidas pelo QR Code e ligados ao estoque.
  Compras registradas à mão, sem nota ou só com a chave, não entram na conta (decisão 17).
- O código de barras precisa aparecer quase reto na imagem. Muito inclinado ele não é lido, e a foto ou
  a digitação da chave resolvem.
- A NFS-e, nota de serviço da prefeitura, não é lida. A manutenção aceita só o número dela.
- Mudar o valor de uma manutenção não deixa histórico, diferente da compra.
- Um gasto digitado à mão como compra e também como manutenção conta duas vezes no custo total. Só a
  chave da nota protege contra a repetição.
- Prévias de nota e limites de envio de relatório ficam na memória da API e recomeçam quando ela
  reinicia, como a fila do relay.
- Não há gestão de grupos de mercado além da criação: renomear, reordenar e excluir ficaram fora
  do escopo inicial. Excluir um grupo pelo banco devolve os itens para a seção "Outros".

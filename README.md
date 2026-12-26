# Controle Finanças

Web app para organizar as finanças de uma casa em família: controla o estoque da despensa,
monta a lista de compras sozinho, acompanha as compras no mercado e divide as despesas entre
os moradores.

**Versão atual: 1.5.0** · [histórico de versões](#versões) · [decisões de arquitetura](docs/arquitetura.md)

## A dor que ele resolve

Quem cuida das compras da casa conhece o ciclo: descobre que o arroz acabou na hora de cozinhar,
vai ao mercado sem lista e compra por intuição, esquece itens, compra em excesso outros, e no fim
do mês ninguém sabe quanto foi gasto nem quem pagou o quê.

Apps de finanças pessoais registram o dinheiro depois que ele já saiu. O Controle Finanças age
antes: ele sabe o que tem na despensa, avisa o que está acabando e entrega a lista pronta quando
você chega ao mercado. E como a casa é compartilhada, o app também é: cada membro da família
acessa os mesmos dados e as despesas podem ser rateadas.

## A ideia base

Cada item da despensa tem dois números definidos por você:

- **mínimo**: quando o estoque chega nele, é hora de repor
- **ideal**: quanto você gosta de ter em casa

Exemplo: arroz com mínimo 1 e ideal 3. Você cadastra e o app assume que tem 3 pacotes. Toda vez
que abre um pacote, clica em "Abri 1". Quando sobra só 1, o arroz entra automaticamente no
carrinho com a sugestão de comprar 2 (o ideal menos o que ainda tem). Se zerar, a sugestão vira 3.

No mercado, você abre o carrinho no celular, ajusta com os botões de mais e menos conforme coloca
os produtos no carrinho físico (pode levar mais ou menos que o sugerido) e, ao passar no caixa,
clica em "Finalizar". O estoque é atualizado com o que você comprou de fato. O valor pago pode ser
informado na hora ou depois.

A partir daí entram as outras peças: compras avulsas (alguém passou no mercado fora da lista),
rateio de cada compra e das contas da casa entre as pessoas, e comparativos de gastos por mês.

## Funcionalidades

**Acesso e família**
- Cadastro do titular e criação da família
- Convite de membros por e-mail, que criam a própria senha pelo link
- Recuperação de senha por e-mail
- Senha forte validada na API, com checklist dos requisitos enquanto a pessoa digita

**Estoque e compras**
- Estoque com mínimo, ideal, quantidade atual e botão de consumo
- Grupos de mercado por item (limpeza, açougue, congelados e outros), com todas as listas
  organizadas por seção na ordem em que se percorre o supermercado
- Lista de compras automática
- Modo mercado com ajuste de quantidades, itens extras e finalização
- Compras avulsas, só com o valor ou detalhadas por item, com seção própria
- Compra pela nota fiscal: lendo o QR Code da NFC-e, a compra entra com loja, itens (unidade kg ou
  unidade, quantidade, preço unitário, total da linha), valor e forma de pagamento, e a nota fica
  guardada para ver no formato do cupom (DANFE NFC-e) e baixar em PDF. A consulta à SEFAZ passa pelo serviço
  [comunica sefaz](https://github.com/JhonatanMaster/comunica-sefaz), que roda numa internet
  residencial no Brasil
- Leitura pela câmera também do código de barras da NF-e em folha, que traz só a chave: a compra entra
  sem itens, e o valor é informado depois
- Nota fiscal informada à mão: a chave de acesso ou só o número, na compra avulsa, ao finalizar ou
  depois, em Editar, com o botão "Ver na SEFAZ" que copia a chave e abre o portal de consulta
- Itens da nota ligados ao estoque: depois da leitura, cada item da nota é ligado a um item da
  despensa (ou vira um item novo, ou é ignorado sempre), e o estoque sobe com a quantidade
  comprada. O app aprende o vínculo pela loja e pelo código do produto, então a próxima nota da
  mesma loja entra ligada sem perguntar. Itens vendidos a peso pedem quanto 1 kg vale no estoque, e
  um vínculo errado pode ser desfeito item a item

**Manutenções de veículo**
- Cadastro de veículos com marca, modelo, ano, ano de compra e cor. O veículo vendido é arquivado e o
  histórico continua
- Manutenção com vários serviços para um só valor, como a troca de óleo com os filtros na mesma
  nota, e sugestão dos nomes já usados
- Nota da oficina pela câmera, pela chave ou só pelo número. Lida pelo QR Code da NFC-e ela preenche
  valor, data e itens, e fica guardada para ver e baixar, sem mexer no estoque
- Calendário com os meses do ano, ponto vermelho nos dias com manutenção e a lista de cada dia
- Individual por padrão, porque cada um pode ter o próprio carro. O titular pode compartilhar com a
  família inteira, para o casal que divide o custo

**Relatórios**
- Custo total (compras, combustível e manutenção), custo de manutenção (todos os veículos ou um) e
  custo de combustível por tipo, com o mês anterior como período padrão
- Resumo na tela, PDF em A4 e envio do PDF por e-mail

**Gastos**
- Histórico agrupado por semana, mês ou intervalo escolhido no calendário, com o total de cada período
- Gráfico do custo dos últimos três meses
- Inflação da sua casa: compara o preço por unidade dos produtos das notas ligadas ao estoque no
  último mês com o de 3, 6 ou 12 meses antes, e diz quanto a mesma cesta ficou mais cara ou mais
  barata, com os produtos que mais subiram e mais caíram
- Rateio de compras por pessoa, com a soma obrigatoriamente igual ao total (disponível na API,
  tela prevista para a próxima versão)

Próximas etapas: tela de rateio, contas da casa (água, luz, internet, gás e outras) com rateio,
e comparativos de gastos por pessoa, por mês e de itens consumidos. O detalhamento está no
[roadmap](docs/arquitetura.md#roadmap).

## Avaliar localmente

O único pré requisito é o [Docker](https://docs.docker.com/get-docker/) com Docker Compose
(Docker Desktop no Windows e no macOS). Não precisa de Node, de conta no Supabase nem de
configurar nada.

```bash
git clone https://github.com/JhonatanMaster/app-controle-financas.git
cd app-controle-financas
./compose.sh up -d --build
```

Abra [http://localhost:3000](http://localhost:3000) e crie uma conta. O cadastro manda um link para
criar a senha, que no ambiente local aparece no log do backend (veja [E-mails em ambiente
local](#e-mails-em-ambiente-local)). Ao concluir, você entra como titular de uma família nova, que
já nasce com os grupos de mercado padrão.

A primeira subida leva alguns minutos, porque baixa as imagens e compila a aplicação. As seguintes
são rápidas. Para acompanhar até tudo ficar pronto:

```bash
./compose.sh ps
```

O `compose.sh` repassa os argumentos para o `docker compose` e só decide de onde vem o banco, pela
`SUPABASE_URL` do `backend/.env`. Sem um projeto hospedado ali, ele acrescenta o
`docker-compose.local.yml` e sobe o Supabase em containers. Com um projeto hospedado, sobe apenas a
aplicação. Veja [Usando um Supabase hospedado](#usando-um-supabase-hospedado).

### O que sobe

Sem credenciais, o compose monta um Supabase mínimo dentro do Docker, com os mesmos componentes que
o sistema usa em produção, e a aplicação por cima dele:

| Serviço | Papel |
|---|---|
| `db` | Postgres com as extensões e papéis do Supabase |
| `auth` | GoTrue, a autenticação do Supabase |
| `migrate` | Aplica `supabase/migrations` uma única vez e encerra |
| `rest` | PostgREST, a API REST do Supabase |
| `gateway` | Expõe autenticação e REST no formato de caminho do Supabase hospedado |
| `backend` | API Fastify |
| `frontend` | Interface Next.js |

A ordem é garantida pelos healthchecks: o schema só é aplicado depois que a autenticação existe, e
a API REST só sobe com o schema pronto.

### O que testar

1. Em **Estoque**, cadastre "Arroz" no grupo Cozinha, com mínimo 1 e ideal 3
2. Clique em **Abri 1** duas vezes. O item cai no carrinho com sugestão de comprar 2
3. Cadastre mais itens em grupos diferentes e consuma até o mínimo
4. Em **Compras**, abra o carrinho automático e veja os itens separados por seção do mercado
5. **Ir ao mercado**: ajuste as quantidades com + e −, adicione um item avulso escolhendo o grupo
6. **Finalizar compra** com um valor e volte ao Estoque para ver as quantidades atualizadas
7. No histórico, alterne entre semana, mês e período específico, e abra o gráfico no fim da página
8. Em **Família**, convide um e-mail qualquer e abra o link do convite a partir do log
9. Em **Manutenções**, cadastre um veículo e uma manutenção com dois serviços, e abra o mês no
   calendário para ver o ponto vermelho no dia
10. Em **Relatórios**, escolha "Este mês" e baixe o PDF. O envio por e-mail só aparece no log

### E-mails em ambiente local

Nenhum e-mail sai de verdade. Links de cadastro, convites e links de redefinição de senha são
impressos no log do backend, prontos para abrir no navegador:

```bash
docker compose logs -f backend
```

Para testar o envio real, crie um `.env` na raiz a partir do `.env.example` com uma chave do
[Resend](https://resend.com) e rode `docker compose up -d` de novo.

### Endereços

| Serviço | Endereço |
|---|---|
| Aplicação | http://localhost:3000 |
| API | http://localhost:4000 (`/health` informa a versão) |
| Postgres | `postgresql://postgres:postgres-local@localhost:54322/postgres` |

Se alguma porta já estiver ocupada, copie `.env.example` para `.env` na raiz e ajuste.

### Encerrando

```bash
./compose.sh down          # para tudo e preserva os dados
./compose.sh down -v       # para tudo e apaga o banco, a próxima subida recomeça do zero
```

## Desenvolvimento sem Docker

Para trabalhar no código com recarga automática, deixe só a infraestrutura no Docker e rode backend
e frontend no Node 22:

```bash
./compose.sh up -d gateway

cp backend/.env.example backend/.env
cd backend && npm install && npm run dev       # API em http://localhost:4000

cp frontend/.env.example frontend/.env.local
cd frontend && npm install && npm run dev      # app em http://localhost:3000
```

Subir o `gateway` já traz junto banco, autenticação, migrations e REST, porque ele depende de todos.
O `backend/.env.example` vem preenchido com os valores desse ambiente, então não há nada para editar.
Esse caminho vale para quem está sem credenciais de um projeto hospedado, já que é o `SUPABASE_URL`
do `backend/.env` que decide se o banco local existe.

## Usando um Supabase hospedado

Rode `supabase/migrations/20260921000000_schema_inicial.sql` uma vez no SQL Editor do projeto e
coloque no `backend/.env` a URL e as chaves que ficam em Project Settings, API Keys:

```bash
SUPABASE_URL=https://seu-projeto.supabase.co
SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
```

A partir daí o `./compose.sh` sobe só `backend` e `frontend`, apontados para esse projeto, e os
containers de banco, autenticação e REST deixam de existir. A chave secreta dá acesso irrestrito ao
banco e nunca deve ir para o frontend nem para o Git.

Para voltar ao banco local basta comentar o `SUPABASE_URL` ou devolvê-lo ao endereço do gateway,
`http://127.0.0.1:54321`. Também dá para forçar a escolha a qualquer momento:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d   # sempre local
docker compose -f docker-compose.yml up -d                               # sempre hospedado
```

## Como funciona por dentro

```
/frontend   Next.js 16, React 19, Tailwind 4. Interface web responsiva.
/backend    Fastify + TypeScript. API REST, regras de negócio, e-mails.
/supabase   Migrations com tabelas, triggers e políticas de segurança.
/docker     Peças do ambiente local: gateway, papéis do Postgres e aplicação das migrations.
/docs       Decisões de arquitetura.
```

- O **frontend** nunca fala com o banco. Toda leitura e escrita passa pela API do backend, e a
  sessão fica em cookies httpOnly. Nenhuma credencial do Supabase chega ao navegador.
- O **backend** autentica o usuário no Supabase Auth e, nas demais chamadas, acessa o banco com o
  token do próprio usuário. Assim as políticas de Row Level Security do Postgres continuam valendo:
  mesmo que uma rota tenha um bug, uma família não consegue ler dados de outra.
- O **banco** guarda as regras que não podem falhar: o consumo decrementa o estoque, finalizar uma
  compra incrementa o estoque uma única vez, e o rateio bloqueia qualquer soma acima do total. O
  item da nota ligado ao estoque soma uma única vez, e excluir a nota ou desfazer o vínculo tira do
  estoque o que ele somou.
- Os **e-mails** de convite, recuperação de senha e relatório são enviados pelo Resend. O Resend só entrega;
  o conteúdo e a lógica ficam no backend.
- **Erros do banco nunca chegam crus ao cliente**: a API traduz cada código do Postgres para uma
  resposta própria e registra o resto no log.
- A **configuração é validada na subida**: uma URL malformada ou a falta da chave de e-mail em
  produção derrubam o boot com a causa explícita, em vez de falhar silenciosamente depois.

O raciocínio por trás de cada escolha, incluindo as alternativas descartadas, está em
[docs/arquitetura.md](docs/arquitetura.md).

## Estrutura de dados resumida

| Tabela | Para que serve |
|---|---|
| `families`, `family_members` | Família e quem tem acesso (titular e membros convidados) |
| `people` | Pessoas do rateio, com ou sem login |
| `stock_groups` | Seções do mercado, na ordem em que se percorre as gôndolas |
| `stock_items`, `stock_consumption_events` | Itens da despensa e registro de consumo |
| `purchases`, `purchase_items`, `purchase_splits` | Compras, itens do carrinho (com quanto cada um somou no estoque) e rateio |
| `purchase_corrections` | Histórico das correções do titular numa compra finalizada |
| `fiscal_notes` | Nota fiscal de uma compra ou de uma manutenção, lida pelo QR Code ou informada pela chave ou pelo número |
| `vehicles`, `vehicle_maintenances` | Veículos e manutenções, com data e valor |
| `maintenance_services`, `vehicle_maintenance_services` | Nomes de serviço já usados e os serviços de cada manutenção |
| `fiscal_note_items` | Itens da nota de uma manutenção, separados dos itens de compra para não entrar no estoque |
| `product_links` | Vínculo aprendido entre o produto da nota (loja e código, ou descrição) e o item do estoque |
| `bill_categories`, `bills`, `bill_splits` | Contas da casa e rateio (próxima fase) |
| view `shopping_list` | Itens no mínimo, com quantidade sugerida e a seção do item |

## Publicando num domínio

Para pôr o app no ar atrás de um [Traefik](https://traefik.io) que já exista no servidor, aponte os
dois nomes para a máquina no DNS e declare no `.env` da raiz:

```bash
FRONTEND_HOST=compras.seudominio.com
API_HOST=api.compras.seudominio.com
PROXY_NETWORK=dokploy-network     # a rede externa onde o Traefik enxerga os containers
CERT_RESOLVER=letsencrypt         # o certresolver configurado no seu Traefik
```

Com `FRONTEND_HOST` definido, o `./compose.sh` acrescenta o `docker-compose.traefik.yml`, que troca
as portas do host por rotas no proxy, com redirecionamento de HTTP para HTTPS e certificado
automático. O backend passa a aceitar requisições vindas de `https://FRONTEND_HOST`, e o frontend é
compilado chamando `https://API_HOST`.

```bash
./compose.sh up -d --build
```

O `--build` é necessário sempre que `API_HOST` mudar, porque esse endereço vai embutido no bundle do
frontend. Lembre também de usar um `COOKIE_SECRET` próprio no `backend/.env`: num ambiente público o
valor de desenvolvimento não serve.

O DNS precisa estar propagado antes da primeira subida, senão o Let's Encrypt não emite o
certificado. Um `404 page not found` ao abrir o domínio é o próprio Traefik dizendo que nenhuma rota
casou, quase sempre porque os containers subiram sem as labels, ou seja, sem `FRONTEND_HOST`
definido.

Domínios, credenciais do servidor e procedimentos de operação continuam num repositório privado.

## Versões

O projeto segue [Versionamento Semântico](https://semver.org/lang/pt-BR/):

- **MAJOR** quando uma mudança quebra compatibilidade, seja no contrato da API, seja exigindo
  migração manual de dados de quem já usa o sistema
- **MINOR** para funcionalidade nova que não quebra nada existente
- **PATCH** para correções

Cada release tem uma tag `vX.Y.Z` no Git. As versões anteriores à 1.3.0 foram marcadas
retroativamente, sobre os commits que fecharam cada entrega. A linha 1.x começa na primeira
publicação em produção, com dados reais de uso; antes disso não houve release.

### 1.5.0 · versão atual

Manutenções de veículo, relatórios e leitura de código de barras.

- Aba Manutenções: veículos, manutenções com vários serviços e um só valor, nota fiscal da oficina e
  calendário por ano, mês e dia. Criar manutenção sem nota e excluir funcionam sem internet
- Visibilidade como a do combustível: cada pessoa vê os próprios veículos e manutenções, e o titular
  pode compartilhar com a família inteira
- Aba Relatórios: custo total, de manutenção e de combustível, com PDF gerado no servidor e envio por
  e-mail, limitado a 10 por hora e 30 por dia por pessoa
- Código de barras da NF-e lido pela câmera, em compras e em manutenções, inclusive no iPhone. Ele traz
  só a chave, sem valor nem itens
- No celular, Manutenções, Relatórios e Família ficam no menu "Mais"
- A mesma nota não entra duas vezes na família, nem uma como compra e outra como manutenção
- Contraste do roxo e do vermelho corrigido no tema escuro
- Correção: compra registrada depois das 21 horas sem data informada entrava com o dia seguinte
- Correção: alterações feitas sem internet ficam separadas por pessoa no mesmo aparelho, e o que o
  servidor recusa fica avisado até a pessoa dispensar
- Correção: a compra com nota repetida é recusada com aviso, em vez de parecer registrada
- Correção de segurança: Next.js atualizado para a 16.5.3, que corrige falhas críticas publicadas
- Correção de segurança: o endereço lido do QR Code só é consultado quando é da SEFAZ. Antes um QR Code
  forjado fazia o serviço comunica sefaz acessar outro endereço

### 1.4.0

Nota fiscal na compra e itens da nota no estoque.

- Compra registrada pela nota fiscal: lendo o QR Code da NFC-e, a compra entra com loja, itens,
  total e forma de pagamento. A consulta à SEFAZ passa pelo serviço comunica sefaz, que roda numa
  internet residencial, porque o portal recusa conexões de datacenter
- Cupom no leiaute do DANFE NFC-e, com download em PDF gerado no aparelho e da página original da
  SEFAZ
- Nota informada à mão pela chave de acesso ou só pelo número, na compra avulsa, ao finalizar ou
  depois, com "Ver na SEFAZ", botão para copiar a chave e aceite do link do QR Code colado no campo
- Exclusão da nota lida por engano, levando a compra junto, só pelo titular
- Itens da nota ligados ao estoque, com conferência logo depois da leitura ou mais tarde pelo
  detalhe da compra: ligar a um item da despensa, criar um item novo (reaproveitando o que já tem o
  mesmo nome), ignorar sempre ou decidir depois
- Vínculo aprendido pela loja e pelo código do produto, com a descrição como reserva. Os itens já
  conhecidos entram no estoque sozinhos na próxima nota, e os outros chegam com uma sugestão pelo
  nome, que só vale depois de confirmada
- Itens vendidos a peso pedem, na primeira vez, quanto 1 kg da nota vale no estoque
- Desfazer o vínculo de um item tira do estoque o que ele somou e esquece o vínculo aprendido;
  excluir a nota faz o mesmo com todos os itens dela
- Inflação da sua casa em Compras: quanto a cesta que a família compra ficou mais cara em 3, 6 ou
  12 meses, com as mesmas quantidades, e os produtos que mais subiram e mais caíram
- Controle de combustível: aba Combustível para registrar valor, tipo (gasolina ou álcool) e posto
  de cada abastecimento, com filtro por período, gráfico dos últimos três meses e fila offline.
  Cada pessoa vê os próprios registros, e o titular pode compartilhar com a família inteira
- Correção: o mesmo item do estoque em duas linhas do carrinho passou a somar as duas quantidades
  ao finalizar, e a API deixou de aceitar adicionar, alterar ou remover item de compra já
  finalizada
- Correções do titular numa compra finalizada: corrigir quantidade e preço de um item (e o nome,
  se a compra não veio de nota lida pelo QR Code), remover item, adicionar item esquecido em
  compra sem nota lida, corrigir a data e excluir a compra registrada por engano. O estoque sobe ou
  desce só pela diferença, sem ficar negativo, e cada correção fica no histórico de correções da
  compra, com o autor e o horário
- "Esta nota não é desta compra": o titular tira a nota lida na compra errada, com os itens que
  vieram dela, e a compra fica com a data, o valor e o rateio
- A compra finalizada passou a ser protegida no banco: ninguém altera os itens, reabre, troca a
  data ou apaga a compra finalizada fora das correções do titular, nem mesmo chamando o banco
  direto

### 1.3.0

Histórico de gastos e acabamento para uso no celular.

- Histórico de compras agrupado por semana, mês ou intervalo escolhido no calendário, com o total
  de cada período ao lado
- Compras finalizadas sem valor saem da soma e aparecem contadas à parte, para o total não enganar
- Gráfico de barras com o custo dos últimos três meses, incluindo meses sem compra
- Comportamento de app nativo: sem zoom por gesto ou duplo toque, sem pull to refresh e sem realce
  ao tocar
- Tratamento de erros do banco centralizado; a API deixou de devolver mensagens internas do Postgres
- Mensagens da API e e-mails de convite e recuperação de senha revisados
- `/health` passou a informar a versão em execução
- Ambiente local completo com um único `docker compose up`: Postgres, autenticação e API REST do
  Supabase sobem junto com a aplicação, e as migrations são aplicadas sozinhas. O único pré
  requisito é o Docker
- Resend opcional fora de produção: sem chave, os e-mails de convite e senha vão para o log do
  backend. Rodando em https a chave continua obrigatória

### 1.2.0

Organização por seção do mercado.

- Grupos de mercado por item, com sete grupos padrão criados para cada família na ordem em que se
  percorre o supermercado, dos produtos de limpeza até frios e padaria
- Criação de grupo novo direto no formulário do item, entrando no fim da ordem
- Estoque, lista de compras automática e modo mercado agrupados por seção, com os itens sem grupo
  reunidos em "Outros"
- Item avulso da compra com seção própria, já que não tem item de estoque de onde herdar
- Validação que impede marcar um item com grupo de outra família, caso não coberto pelo RLS para
  quem participa de mais de uma casa

### 1.1.0

Segurança de acesso.

- Política de senha forte, com mínimo de seis caracteres e presença de maiúscula, minúscula, número
  e caractere especial, validada na API
- Checklist visual dos requisitos, marcado conforme a pessoa digita, no cadastro, no aceite de
  convite e na redefinição de senha
- Correção: URLs públicas da configuração passaram a exigir endereço completo com https fora de
  localhost. Um valor malformado deixava o CORS quebrado em produção sem nenhum erro no log; agora
  o backend recusa subir e informa a causa

### 1.0.0

Primeira versão em produção.

- Contas multi família com titular, convite de membros por e-mail e recuperação de senha
- Isolamento entre famílias garantido por Row Level Security no banco, além das regras da API
- Estoque com quantidade mínima e ideal e registro de consumo
- Lista de compras montada automaticamente a partir do estoque
- Modo mercado com ajuste de quantidades e finalização com valor informado na hora ou depois
- Compras avulsas, simples ou detalhadas por item
- Rateio de compras na API, com a soma igual ao total garantida por trigger
- Deploy com Docker Compose atrás de Traefik, com HTTPS automático

## Licença

Este é um projeto proprietário. Todos os direitos reservados.

O código está publicado apenas para referência e avaliação. Não é permitido copiar, modificar,
distribuir, sublicenciar ou usar comercialmente qualquer parte deste repositório sem autorização
prévia e por escrito do autor.

# Catraca

Venda de ingressos para eventos pequenos: vitrine pública, área do organizador e API de parceiros. O gateway de pagamento é sempre o simulado; não há chave real em lugar nenhum.

## Como rodar

Pré-requisitos: Docker (com Compose v2), Git e Node 22 (o Node só roda a conferência dos artefatos dos gates), mais `curl` e Bash. Não há `.env` nem `npm install` no host.

Na raiz do repositório:

| Para | Comando |
|---|---|
| Subir tudo, com a seed carregada | `docker compose up -d --build --wait` |
| Derrubar tudo que a subida iniciou | `docker compose down` |
| Rodar os gates (conferência dos artefatos e testes automatizados) | `bash scripts/gates.sh` |

- `docker compose down` não apaga o volume do banco; a seed é idempotente, então subir de novo funciona. Para começar de um banco vazio: `docker compose down -v`.
- Os gates sobem um projeto compose próprio (`catraca-gates`), sem porta publicada, e o derrubam ao terminar, passando ou falhando. Não dependem do produto estar de pé.
- Para subir uma segunda cópia ao lado (outra worktree), exporte `CATRACA_PORT` e `COMPOSE_PROJECT_NAME` antes dos comandos acima.

## Endereços

- Produto (`$WEB`): `http://localhost:4310`
- API de parceiros (`$API`): `http://localhost:4310` (mesma origem do produto). As rotas ficam sob `$API/api/partner/...`: `GET $API/api/partner/events`, `POST $API/api/partner/events/<id>/purchases` e `GET $API/api/partner/tickets/<id>`.

## Credenciais

A seed cria estas contas (definidas em `app/src/seed.js`); o valor da API é o padrão de `PARTNER_API_KEY` no `compose.yaml`.

- Organizador A: `org.a@catraca.test`, senha `catraca123`
- Organizador B: `org.b@catraca.test`, senha `catraca123`
- Participante: `participante@catraca.test`, senha `catraca123`
- Chave de parceiro (cabeçalho `X-Api-Key`): `catraca-parceiro-demo`

Nas chamadas à API: `KEY=catraca-parceiro-demo` e `curl -H "X-Api-Key: $KEY" $API/api/partner/events`.

## Mapa dos artefatos

| Artefato | Caminho |
|---|---|
| PRD (features, grafo, waves, critérios de aceite) | [docs/prd.md](docs/prd.md) |
| Estado das features e relatório mais recente de cada uma | [docs/estado.json](docs/estado.json) |
| Registro do fluxo final do avaliador, executado num clone limpo | [docs/fluxo-final.md](docs/fluxo-final.md) |
| F1 Fundação e contas | [docs/features/f1-fundacao/](docs/features/f1-fundacao/) |
| F2 Eventos e vitrine | [docs/features/f2-eventos/](docs/features/f2-eventos/) |
| F3 Compra e gateway | [docs/features/f3-compra/](docs/features/f3-compra/) |
| F4 API de parceiros | [docs/features/f4-api-parceiros/](docs/features/f4-api-parceiros/) |
| F5 Operação do evento | [docs/features/f5-operacao/](docs/features/f5-operacao/) |
| Entrada dos agentes | [AGENTS.md](AGENTS.md) (`CLAUDE.md` aponta para ele) |
| Avaliador (subagente) | [.claude/agents/avaliador.md](.claude/agents/avaliador.md) |
| Harness: gates e compose | [scripts/gates.sh](scripts/gates.sh), [scripts/check-artifacts.mjs](scripts/check-artifacts.mjs), [compose.yaml](compose.yaml), [compose.test.yaml](compose.test.yaml) |
| Seed e schema | [app/src/seed.js](app/src/seed.js), [app/db/schema.sql](app/db/schema.sql) (aplicados no boot do app, antes do healthcheck ficar verde) |
| Código do produto e testes | [app/](app/) |
| PR da F4 (API de parceiros) | https://github.com/andrellsantos/mba-ia-catraca/pull/1 |
| PR da F5 (Operação do evento) | https://github.com/andrellsantos/mba-ia-catraca/pull/2 |

Cada pasta de feature tem `spec.md`, `plano.md`, `contrato.md` e `relatorios/` (um arquivo por avaliação, nunca editado depois de commitado, cada um em um commit só dele).

F1, F2 e F3 foram commitadas direto na `main`, uma de cada vez. F4 e F5 não dependem uma da outra, então foram implementadas em paralelo, em branches separadas (`feat/f4-api-parceiros` e `feat/f5-operacao`), e integradas na `main` pelos dois PRs acima, com merge commit; o histórico das branches não foi reescrito. Cada branch alterou só o objeto da própria feature em `docs/estado.json`.

Alguns itens dos contratos de F4 e F5 só podem ser exercitados com as duas features juntas (por exemplo, o evento cancelado some da listagem da API e a compra pela API entra no painel e no cancelamento). Ficam na seção `## Verificação pós-integração` do contrato, e o avaliador só os executa quando o commit avaliado é a ponta da `main`. Os relatórios de F4 e F5 feitos nas branches os listam como não executados; a avaliação na `main` gera um relatório novo (o anterior não é editado) e `docs/estado.json` aponta para o mais recente de cada feature.

## Decisões

### Stack

Node 22, Express 5, `pg` e `cookie-session`, com HTML renderizado no servidor (template strings com função de escape): sem build, sem TypeScript, sem `npm install` no host. O servidor entrega as páginas e faz a autorização numa camada só, e a interface pode ser exercitada com `curl` e cookie, que é como os contratos de avaliação a usam. O banco é PostgreSQL 17 em container, com volume nomeado e porta não publicada no host; o `FOR UPDATE` dele é a base da regra de vagas. O esquema (`IF NOT EXISTS`) e a seed (upsert) rodam no boot do app, então `docker compose up -d --build --wait` só retorna com os dados carregados. Valores em centavos inteiros, datas com fuso `-03:00`, senha com `crypto.scrypt` (sem dependência nativa). Organizador só existe pela seed; o cadastro público cria apenas participante.

Limitação conhecida: não há proteção contra CSRF além de `sameSite=lax`.

### R07 sob concorrência

A venda não ultrapassa a lotação porque a compra roda numa transação que começa por `SELECT ... FROM events WHERE id = $1 FOR UPDATE`: com o evento travado, confere se está publicado e não cancelado, conta os ingressos `pending` e `confirmed` e só então insere o ingresso ou responde `sold_out`. As compras do mesmo evento se serializam; não há contador para manter coerente, retry da compra por vaga nem mutex em memória (só a geração do código do ingresso repete o sorteio se houver colisão). A edição de lotação e o cancelamento tomam a mesma trava, então a lotação não cai abaixo das vagas ocupadas, e uma compra concorrente com o cancelamento ou entra antes (e é convertida) ou chega depois e recebe `event_not_available`. O pool do `pg` tem o tamanho padrão (10): o excedente espera na fila em vez de falhar.

A prova está nos gates (`bash scripts/gates.sh`): `app/test/f3-concorrencia.test.js` dispara 30 compras simultâneas, de 30 participantes, contra um evento de 5 vagas, em 5 rodadas, e confere 5 compras aceitas e 25 respostas de esgotado por rodada. `app/test/f4-concorrencia.test.js` repete o cenário pela API de parceiros. O que esses testes não cobrem: carga maior que a do teste e mais de um processo do app (o produto sobe um só).

O cancelamento é síncrono, numa transação: trava o evento, trava os ingressos `confirmed` e `pending` do evento em ordem de `id`, marca o evento como `cancelled`, estorna os confirmados (`refunded`) e cancela os pendentes (`cancelled`). O laço do gateway trava os pendentes vencidos na mesma ordem de `id`; com ordens diferentes, os dois se travavam e o PostgreSQL abortava o cancelamento por deadlock. Mesmo com a ordem única, se o PostgreSQL abortar o cancelamento com `40P01`, ele é refeito, até 3 tentativas no total; um terceiro deadlock seguido chega ao organizador como erro 500, com a transação desfeita. Na medição de estresse registrada na spec de F5 (70 rodadas de cancelamento de 300 ingressos com 4 liquidantes concorrentes), a ordem antiga deu 8 deadlocks e uma resposta 500, e a ordem única deu 0 deadlocks e 70 respostas 302. É uma medição, não uma garantia. Nenhuma chamada ao gateway acontece no estorno: `refunded` é só um status.

### Gateway assíncrono

Na compra, o ingresso nasce `pending` e já grava o resultado que o gateway simulado dará (decidido pelo final do cartão: `0001` aprova e `0002` recusa na faixa rápida; `0003` aprova e `0004` recusa na faixa lenta; qualquer outro final recusa na faixa rápida) e o instante em que ele vale, `gateway_due_at`. A resposta da compra não espera o gateway. As faixas de atraso são de 2 a 4 s (rápida) e de 32 a 38 s (lenta). Um laço de 100 ms, iniciado no boot do servidor, executa uma única instrução `UPDATE tickets ... WHERE status = 'pending' AND gateway_due_at <= now()`: todos os ingressos vencidos são resolvidos de uma vez (30 que vencem juntos não se enfileiram), e uma resposta tardia não altera um ingresso já cancelado ou estornado. O estado fica no banco, não na memória do processo, então um reinício do app não perde ingressos pendentes; isso é consequência do desenho e nenhum item do contrato o exercita. O número do cartão não é gravado em lugar nenhum, só o resultado derivado dele. Recusa libera a vaga, porque a ocupação conta só `pending` e `confirmed`.

Sobre a folga dos tempos: no pior caso o servidor leva 4,0 s mais até 0,1 s do laço, e quem observa pelo `curl` soma mais algumas centenas de milissegundos, algo perto de 4,35 s contra os 5 s exigidos; a faixa lenta chega a cerca de 38,35 s contra 40 s. É uma estimativa, e a máquina carregada pode medir mais. Medido no modo padrão, a confirmação do cartão `0001` apareceu entre 2,2 s e 4,0 s, com pior caso de 4,04 s sob 20 compras simultâneas, e as respostas lentas apareceram entre 32 s e 38 s.

`GATEWAY_DELAY_SCALE` (atrasos reduzidos) existe só no `compose.test.yaml`, para os testes não esperarem segundos; o `compose.yaml` não o define e `scripts/check-artifacts.mjs` falha se o encontrar lá. O gateway é sempre o simulado: não há chave, SDK nem URL de provedor real.

### Isolamento da avaliação

Quem implementa não avalia. Cada feature é avaliada pelo subagente definido em `.claude/agents/avaliador.md`: um subagente novo, de contexto vazio, cuja entrada é só o caminho do contrato e o SHA do commit. Ele cria uma worktree limpa desse SHA, sobe o produto numa porta e num projeto compose próprios (`CATRACA_PORT=4319`, `COMPOSE_PROJECT_NAME=catraca-aval`), executa cada item do contrato e grava um relatório novo com um veredito por item; não edita código. Cada relatório registra ferramenta, modelo (`claude-sonnet-5-5` em todos os relatórios), commit avaliado e a forma de isolamento, e é commitado sozinho, sem edição posterior; se um item reprova, corrige-se o código e uma nova avaliação gera outro arquivo.

O desenvolvimento foi feito com Claude Code em sessões distintas: a implementação e a avaliação não compartilham sessão, e F4 e F5 foram implementadas em sessões separadas, cada uma na sua branch. O mesmo modelo implementa e avalia; o isolamento é de contexto e de entrada (contrato mais SHA, checkout limpo), não de modelo, e isso é uma limitação.

Outras limitações registradas nas specs: a chave de parceiro é uma só para todos os parceiros e a consulta de ingresso da API não filtra por quem comprou; a listagem da API de parceiros faz uma contagem por evento e não foi medida com muitos eventos.

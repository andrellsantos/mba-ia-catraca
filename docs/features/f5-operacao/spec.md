# Spec F5: Operação do evento

Critérios atendidos: F5-AC01 a F5-AC11, XF-06 e XF-07 do PRD. Consome de F2 a página de gestão (`GET /org/events/:id`), a guarda `requireOrganizer`, a posse por `owner_id` e a recusa de edição e publicação de evento cancelado; de F3 a tabela `tickets`, `availableSeats()`, a trava `FOR UPDATE` do evento e o laço do gateway. F5 não cria tabela nem coluna e não altera nenhum arquivo de F4: a wave que entrega as duas features em paralelo depende disso. Os arquivos compartilhados com F4 são só o registro de rotas em `app/src/app.js` e, no fim, `docs/estado.json` e o README.

## Arquivos

`app/src/operations.js` (check-in, painel e cancelamento), seções novas na página de gestão em `app/src/views.js`, registro das rotas em `app/src/app.js`. A recusa de edição e de publicação de evento cancelado já existe em F2 (resposta `409`, guarda numa função compartilhada de `app/src/events.js`); F5 confere que ela vale e, se faltar, a acrescenta ali. Testes em `app/test/f5-*.test.js`, com os nomes da seção final.

## Rotas

Todas na área de organizador, com a ordem de guardas de F2: `requireOrganizer` (visitante recebe `302` para `/login`, participante recebe `403` sem dados) e depois a posse (`WHERE id = $1 AND owner_id = $2`; evento inexistente ou de outro organizador recebe o mesmo `404` genérico, sem eco de nome, local nem número).

| Rota | Comportamento |
|---|---|
| `GET /org/events/:id` | A página de gestão de F2, agora com o painel, o formulário de check-in e, conforme o estado do evento, as ações (abaixo). |
| `POST /org/events/:id/checkin` | Campo `code`. Responde `200` com a página de gestão e o resultado no elemento `<p id="checkin-resultado">MENSAGEM</p>` (a tag inteira em uma linha de HTML). Os cinco resultados são respostas `200`: não são erros de HTTP. |
| `POST /org/events/:id/cancel` | Cancela o evento. Sucesso: `302` para `/org/events/:id`. Evento que não está publicado (rascunho ou já cancelado): `409`, nada muda. |

### Página de gestão

A página tem sempre o painel e o formulário de check-in (`action="/org/events/:id/checkin"`, campo `name="code"`), no mesmo endereço do evento. As ações dependem do estado:

| Estado | Edição (`action="/org/events/:id"`) | Publicar | Cancelar (`action="/org/events/:id/cancel"`) |
|---|---|---|---|
| rascunho | sim | sim | não |
| publicado | sim | não | sim |
| cancelado | não | não | não |

Evento cancelado mostra os dados do evento, o rótulo `cancelado`, o painel e o check-in, mais a frase `Este evento foi cancelado.`. As cinco mensagens do check-in só existem no elemento `checkin-resultado` da resposta do `POST`: a página de gestão (`GET`) nunca as contém, nem a de evento cancelado (que por isso não traz a frase `Evento cancelado`), de modo que achar a mensagem no corpo prova o resultado do check-in.

## Check-in (R10)

Uma transação por check-in, que trava o evento (`SELECT ... FROM events WHERE id = $1 AND owner_id = $2 FOR UPDATE`): a mesma trava da compra e do cancelamento. Isso serializa check-ins do mesmo evento (dois simultâneos do mesmo código liberam a entrada uma vez só) e o check-in com o cancelamento. O código recebido vira `String(code).trim().toUpperCase()` (campo ausente vira texto vazio). A primeira situação verdadeira desta lista define a mensagem, sempre `200`:

1. Nenhum ingresso com `code = $1 AND event_id = $2` (código inexistente, de outro evento ou vazio): `Ingresso inválido para este evento`.
2. Evento `cancelled`: `Evento cancelado` (qualquer status do ingresso, inclusive `refunded` e `cancelled`, e inclusive ingresso que já passou pelo check-in).
3. Ingresso que não está `confirmed` (`pending`, `declined`): `Ingresso não confirmado`.
4. Ingresso com `checked_in` verdadeiro: `Ingresso já utilizado`.
5. Caso contrário, `UPDATE tickets SET checked_in = true WHERE id = $1` e `Entrada liberada`.

Por consequência, em evento cancelado o código de outro evento continua `Ingresso inválido para este evento` (passo 1 antes do 2) e o código do próprio evento é `Evento cancelado`. O campo de check-in permanece na página de evento cancelado, então a lista inteira vale (R10 admite a alternativa de trocar o campo pela mensagem; esta spec fica com a lista).

## Painel (R12)

Seis linhas na página, uma por métrica, no formato `Rótulo: valor` dentro de um elemento (`<li>Confirmados: 3</li>`), na ordem abaixo e cada rótulo uma vez só na página:

| Métrica | Cálculo |
|---|---|
| Confirmados | ingressos `confirmed`, inclusive os que já passaram pelo check-in |
| Pendentes | ingressos `pending` |
| Check-ins | ingressos `confirmed` com `checked_in` verdadeiro |
| Vagas disponíveis | `availableSeats()` de F3 (zero em evento cancelado) |
| Receita | soma de `price_cents` dos ingressos `confirmed` (o preço de cada compra, gravado no ingresso), no formato `R$ 350,00` de F2 |
| Estornados | ingressos `refunded` |

As quatro contagens e a receita saem de uma só consulta (`count(*) FILTER (...)` e `sum(price_cents) FILTER (...)`) sobre `tickets WHERE event_id = $1`; a soma vazia vira `R$ 0,00`. As compras da vitrine e as da API (sem conta) entram igual: o painel não olha `user_id`.

## Cancelamento (R11)

Síncrono, em uma transação:

1. Trava o evento do dono (`FOR UPDATE`). Não encontrado: `404`. Estado diferente de `published`: `409` (rascunho nunca foi publicado; cancelado não tem volta).
2. Trava os ingressos `confirmed` e `pending` do evento em ordem de `id` (`SELECT id FROM tickets WHERE event_id = $1 AND status IN ('confirmed', 'pending') ORDER BY id FOR UPDATE`) e atualiza o evento para `cancelled` (`UPDATE events SET status = 'cancelled'`).
3. `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END WHERE event_id = $1 AND status IN ('confirmed', 'pending')`.
4. Confirma a transação e responde `302`.

Quando a resposta chega, os ingressos já estão estornados e cancelados: o requisito admite até 10 segundos e este desenho usa 0, sem tarefa em segundo plano. `refunded` é só um status: nenhuma chamada ao gateway acontece, e `checked_in` não é alterado (o painel deixa de contar o ingresso em Check-ins porque ele deixou de estar confirmado).

Deadlock: o laço de F3 (`settleDue`) trava os pendentes vencidos também em ordem de `id` (`SELECT id ... ORDER BY id FOR UPDATE` dentro do mesmo comando, seguido do `UPDATE`), a mesma ordem do cancelamento; com a ordem física que o `UPDATE` direto usava, os dois se travavam em ordens opostas. Mesmo assim, se o PostgreSQL abortar a transação do cancelamento com `40P01`, ela é refeita, até 3 tentativas no total; só um terceiro `40P01` seguido chega ao organizador como erro `500` (a transação é desfeita e o evento continua publicado). Em estresse real (70 rodadas de cancelamento de 300 ingressos com 4 liquidantes concorrentes) a ordem antiga deu 8 deadlocks e uma resposta `500`; com a ordem única deu 0 deadlocks e 70 respostas `302`. Isso é uma medição, não uma garantia.

Resposta tardia do gateway: o laço de F3 atualiza só `WHERE status = 'pending' AND gateway_due_at <= now()`. Ingresso cancelado ou estornado nunca é tocado, qualquer que seja o instante da resposta; e quando o laço e o cancelamento disputam a mesma linha, o PostgreSQL reavalia a condição depois do bloqueio: se o laço confirmou primeiro, o cancelamento estorna; se o cancelamento veio primeiro, o laço não encontra mais o ingresso pendente. A compra que disputa o evento com o cancelamento também é serializada pela trava: ou entra antes (e é convertida) ou chega depois e recebe `event_not_available`.

Evento cancelado: sai da vitrine e da página pública (`404`) e deixa de aceitar compra (`404`); aparece na lista do próprio organizador em `/org` com o rótulo `cancelado`; edição e publicação respondem `409` (regra de F2); a página de gestão não oferece edição. Painel de evento cancelado: Vagas disponíveis `0`, Receita `R$ 0,00` e os ingressos antes confirmados em Estornados.

## Acesso (R13)

Check-in, painel (página de gestão) e cancelamento aplicam a posse em cada rota, inclusive nos `POST`: outro organizador recebe `404` e nada muda; participante recebe `403` e visitante `302` para `/login`.

## Depois da integração

Tudo acima é verificável na branch de F5 com compras pela vitrine. A parte que depende da API de F4 (o evento cancelado some de `GET /api/partner/events`, a compra pela API nele responde `404` com `event_not_available`, e compras pela API entram no painel, no check-in e no cancelamento) não pode ser exercitada na branch: são os itens da seção `## Verificação pós-integração` do contrato, executados na main depois que as duas features entram.

## Testes

Rodam com `GATEWAY_DELAY_SCALE=0.05`. O que depende dos atrasos reais é provado só pelos itens cronometrados do contrato, no modo padrão. Compras pela vitrine.

| `describe` | `it` |
|---|---|
| `F5 check-in` | `cinco mensagens de check-in na ordem de R10`; `código de outro evento em evento cancelado é inválido`; `estornado em evento cancelado mostra Evento cancelado`; `código aceito sem diferenciar maiúsculas e sem espaços nas pontas`; `check-ins simultâneos liberam a entrada uma vez só` |
| `F5 painel` | `seis métricas batem com o estado dos ingressos`; `receita usa o preço de cada compra (R$ 350,00)`; `evento cancelado mostra vagas 0 e receita R$ 0,00` |
| `F5 cancelamento` | `confirmados viram estornados e pendentes viram cancelados`; `resposta tardia do gateway não altera ingresso cancelado` (compra 0003, cancelamento antes do vencimento, espera passar o vencimento); `só evento publicado pode ser cancelado`; `edição e publicação de evento cancelado são rejeitadas`; `compra concorrente com o cancelamento`; `laço do gateway e cancelamento com vários pendentes vencendo juntos` (4 compras mais 300 pendentes vencendo no mesmo instante, 12 repetições com 4 liquidantes `settleDue` concorrentes; confere `302` em todas e que `pg_stat_database.deadlocks` não aumentou) |
| `F5 acesso` | `outro organizador recebe 404 em check-in, painel e cancelamento`; `participante recebe 403 e visitante 302` |

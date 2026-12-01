# Spec F3: Compra e gateway

Critérios atendidos: F3-AC01 a F3-AC10, XF-02 e XF-03 do PRD. Consome de F1 a sessão de participante (`requireParticipant`) e de F2 os eventos publicados, a página pública, a edição e a regra de posse. F4 reutiliza `purchase()` e `availableSeats()`; F5 lê e altera os ingressos criados aqui.

## Banco

Tabela `tickets`, acrescentada ao `schema.sql` com `IF NOT EXISTS`. Todas as colunas de que F4 e F5 precisam nascem aqui: as duas features seguintes não alteram o esquema.

| Coluna | Tipo | Observação |
|---|---|---|
| `id` | text, PK | `tkt_` + 12 hex aleatórios |
| `event_id` | text, not null, FK `events(id)` | |
| `user_id` | text, FK `users(id)`, aceita nulo | preenchido na compra pela vitrine; nulo na compra pela API (F4) |
| `buyer_email` | text, not null | e-mail da conta (vitrine) ou o informado pelo parceiro (API) |
| `code` | text, not null, unique | 8 caracteres `[A-Z0-9]`, aleatórios (`crypto.randomInt`); em colisão, sorteia outro (`INSERT ... ON CONFLICT (code) DO NOTHING RETURNING` repetido até gravar) |
| `status` | text, not null | `pending`, `confirmed`, `declined`, `cancelled`, `refunded` (check) |
| `checked_in` | boolean, not null, default false | usado por F5 |
| `price_cents` | integer, not null | preço do evento no instante da compra |
| `gateway_result` | text, not null | `approved` ou `declined`, decidido na compra pelo final do cartão |
| `gateway_due_at` | timestamptz, not null | instante em que a resposta do gateway "chega" |
| `created_at` | timestamptz, not null, default `now()` | |

O número do cartão não é gravado em lugar nenhum (nem em tabela, nem em log): só o resultado derivado dele.

Rótulos em português na interface: `pending` pendente, `confirmed` confirmado, `declined` recusado, `cancelled` cancelado, `refunded` estornado.

## Compra e reserva de vaga

`app/src/purchases.js` exporta `purchase({ eventId, buyerEmail, userId, cardNumber })`, que devolve `{ ticket }` ou `{ error }` com `error` igual a `invalid_request`, `event_not_available` ou `sold_out`. É a função que F4 chama; a rota da vitrine é só um adaptador.

1. Valida `cardNumber` antes de abrir transação: só vale uma string com exatamente 16 dígitos (`^\d{16}$`). Qualquer outra coisa (menos ou mais dígitos, letras, espaços, vazio) é `invalid_request` e nada é gravado.
2. Abre transação e trava o evento: `SELECT ... FROM events WHERE id = $1 FOR UPDATE`. A trava serializa as compras do mesmo evento (compras de eventos diferentes não se bloqueiam) e a mesma trava é tomada pela edição de lotação (abaixo) e, em F5, pelo cancelamento.
3. Evento inexistente, em rascunho ou cancelado: `event_not_available`.
4. Conta os ingressos `pending` e `confirmed` do evento. Se a contagem já é a lotação: `sold_out`.
5. Sorteia o código, calcula `decide(cardNumber)` e insere o ingresso `pending` com `price_cents` igual ao do evento e `gateway_due_at = now() + atraso`, e `created_at` do mesmo `now()` (mesma transação), de modo que `gateway_due_at - created_at` é exatamente o atraso sorteado.
6. Confirma a transação e devolve o ingresso, sem esperar o gateway.

Sem contador para manter: a ocupação é sempre calculada pela contagem dentro da trava. O pool do `pg` tem 10 conexões; compras além disso esperam na fila do pool e nunca viram erro 500. Não há retentativa.

`availableSeats(event)` é a única função que calcula vagas disponíveis (lotação menos `pending` e `confirmed`; zero se o evento estiver `cancelled`). Toda tela que mostra vagas usa essa função.

## Rotas

| Rota | Quem | Comportamento |
|---|---|---|
| `GET /events/:id` | todos | Acrescenta à página pública de F2: `Vagas disponíveis: N`. Com vagas, o formulário de compra (campo `name="cardNumber"`, envia para `POST /events/:id/purchase`). Sem vagas, a frase `Ingressos esgotados` no lugar do formulário. |
| `POST /events/:id/purchase` | participante | Campo `cardNumber`. Sucesso: 302 para `/me/tickets`. `sold_out`: 409 com a página do evento e `Ingressos esgotados`. `invalid_request`: 422 com a mensagem `O número do cartão deve ter 16 dígitos.` e nenhum ingresso criado. `event_not_available`: 404. Visitante: 302 para `/login`. Organizador: 403. |
| `GET /me/tickets` | participante | Título "Meus ingressos" e uma linha de HTML por ingresso do usuário (mais novo primeiro), contendo nome do evento, rótulo do status e código. Os rótulos de status (`pendente`, `confirmado`, `recusado`, `cancelado`, `estornado`) só aparecem nas linhas dos ingressos: nem título, legenda, menu ou texto de ajuda da página os usam. Visitante: 302 para `/login`. Só mostra ingressos com o `user_id` da sessão. |
| `POST /org/events/:id` | dono | A edição de F2 ganha a regra de lotação (abaixo). |

A vitrine (`GET /`) também usa `availableSeats`: cada evento ocupa uma linha de HTML, com o nome do evento e, na mesma linha, `Vagas disponíveis: N` ou, no lugar das vagas de um evento sem vaga, `Ingressos esgotados`. A lista não é paginada. O mesmo participante pode comprar mais de um ingresso do mesmo evento, cada um com a própria vaga e o próprio código.

## Gateway simulado

`app/src/gateway.js`:

- `decide(cardNumber)` devolve `{ result, delayMs }` pelo final do cartão, e multiplica o atraso por `GATEWAY_DELAY_SCALE` (padrão 1):

| Final | Resultado | Atraso sorteado (uniforme) |
|---|---|---|
| 0001 | `approved` | 2000 a 4000 ms |
| 0002 | `declined` | 2000 a 4000 ms |
| 0003 | `approved` | 32000 a 38000 ms |
| 0004 | `declined` | 32000 a 38000 ms |
| qualquer outro | `declined` | 2000 a 4000 ms |

As faixas ficam dentro dos 2 a 5 s e dos 30 a 40 s exigidos, com margem para o laço e para quem observa o resultado (conta abaixo).

- A resposta não é uma chamada em andamento: o resultado e o instante já foram gravados na compra. O laço (`startGatewayLoop`, um `setInterval` de 100 ms) é iniciado por `server.js` no boot e parado no `SIGTERM` e no `SIGINT`; quem apenas carrega os módulos (os testes) não ganha laço. Um tique que ainda não terminou não empilha outro por cima, e uma falha de conexão é registrada uma vez e tentada de novo no tique seguinte. Cada tique executa uma única instrução (`settleDue`):

```
UPDATE tickets
   SET status = CASE gateway_result WHEN 'approved' THEN 'confirmed' ELSE 'declined' END
 WHERE status = 'pending' AND gateway_due_at <= now()
```

Consequências do desenho:

- **Folga dos tempos.** Estimativa de pior caso, medida de quem observa (o `curl` do contrato, que consulta "Meus ingressos" a cada 0,1 s): faixa rápida, 4000 ms de atraso, mais até 100 ms do laço, mais cerca de 190 ms até o observador ver o rótulo (0,1 s de espera mais o `curl`, valor visto num servidor de teste local em Git Bash), mais cerca de 60 ms entre o início do `curl` da compra e o `created_at`: cerca de 4350 ms contra o limite de 5000 ms, folga de cerca de 650 ms. Faixa lenta: 38000 + 100 + 190 + 60, cerca de 38350 ms contra 40000 ms, folga de cerca de 1650 ms (e de 2000 ms do atraso puro até o fim dos 30 a 40 s). Os limites dos itens cronometrados são os do requisito (5000 e 40000 ms); o produto de pé pode medir mais que a estimativa (carga da máquina) e os itens dizem como ler isso. Medido contra o produto no modo padrão: a confirmação do cartão 0001 apareceu entre 2,2 s e 4,0 s, com pior caso de 4043 ms sob carga de 20 compras simultâneas (folga de cerca de 19 % sobre o limite de 5 s); a recusa apareceu em cerca de 2,5 s; a aprovação e a recusa tardias (0003 e 0004) apareceram entre 32 s e 38 s. A prova dos itens cronometrados continua sendo a execução deles, do contrato, contra o produto.
- **Sem fila serial.** Uma única instrução resolve todos os ingressos vencidos de uma vez, então 30 ingressos que vencem juntos não se enfileiram.
- **Resposta tardia inofensiva.** A cláusula `status = 'pending'` faz a instrução não tocar em ingresso que já deixou de estar pendente (cancelado ou estornado por F5, ou resolvido antes). Não existe "callback" que possa chegar atrasado e sobrescrever o status.
- **Estado no banco.** O resultado e o instante moram na linha do ingresso, não em memória do processo. A intenção é que um reinício do app não perca ingressos pendentes (o laço volta a resolvê-los); isso é consequência do desenho e não é coberto por item do contrato.
- Recusa libera a vaga porque a ocupação conta só `pending` e `confirmed`.

`GATEWAY_DELAY_SCALE` existe só no `compose.test.yaml` (valor 0.05, para os testes não esperarem segundos). O `compose.yaml` nunca o define, de modo que o modo padrão é o dos atrasos reais; `check-artifacts.mjs` falha se o encontrar lá (F1).

## Regras de F2 estendidas aqui (R03)

- **Lotação.** Depois da posse (404), da recusa de evento cancelado (409) e da validação R01 (422), a edição de `events.js` abre uma transação, toma a mesma trava `FOR UPDATE` do evento (a leitura trava `WHERE id = $1 AND owner_id = $2`), confere de novo se o evento não foi cancelado, conta os ingressos `pending` e `confirmed` e só grava se a nova lotação não for menor que `N`; do contrário confirma sem alterar nada e responde 422 com `A lotação não pode ficar abaixo das vagas ocupadas (N).`. Igual a `N` e maior são aceitas. Ingresso recusado não conta. O teste de edições e compras simultâneas confere que a lotação nunca fica abaixo das vagas ocupadas.
- **Preço vigente.** O ingresso grava `price_cents` do evento no instante da compra; editar o preço do evento depois não altera ingressos já criados.

## Estrutura

`app/src/purchases.js`: `purchase`, `availableSeats`, as consultas `showcase` e `publishedEvent` (que `events.js` usa na vitrine e na página pública, `GET /` e `GET /events/:id`) e as rotas `POST /events/:id/purchase` e `GET /me/tickets`. `app/src/gateway.js`: `decide`, `settleDue` e `startGatewayLoop`, chamado em `server.js`. `app/src/events.js`: as rotas de F2, incluindo a regra de lotação na edição. `app/src/app.js` só registra os módulos e `app/src/views.js` tem as páginas. Testes em `app/test/f3-*.test.js`, com os nomes abaixo (o contrato procura estes nomes na saída dos gates):

| `describe` | `it` |
|---|---|
| `F3 compra` | cartão inválido não cria ingresso; compra pela vitrine nasce pendente e ocupa vaga; mesmo participante compra duas vezes |
| `F3 vagas disponíveis` | `evento cancelado tem zero vagas disponíveis`; pendente e confirmado ocupam, recusado libera |
| `F3 gateway simulado` | `faixas de atraso dos cinco casos (2 a 4 s e 32 a 38 s), 1000 amostras cada`; `GATEWAY_DELAY_SCALE reduz o atraso na mesma proporção`; recusa libera a vaga; `resposta tardia não altera ingresso que deixou de estar pendente`; `o laço sobrevive a erro de conexão e volta a resolver no tique seguinte` |
| `F3 rajada de compras` | cinco `it`, de nome `rajada: rodada N de 5` (N de 1 a 5): evento novo de lotação 5, 30 compras simultâneas por `Promise.all` na rota da vitrine, com participantes distintos, exatamente 5 sucessos e 25 `sold_out`, 5 ingressos no banco |
| `F3 regras de lotação e preço` | reduzir abaixo das ocupadas é rejeitado, igual e maior são aceitos; ingresso recusado não conta na edição; edições de lotação e compras ao mesmo tempo nunca deixam a lotação abaixo das ocupadas; preço do ingresso fica o da compra |

Os testes rodam com `GATEWAY_DELAY_SCALE=0.05`. O que depende dos atrasos reais (2 a 4 s, 32 a 38 s) é provado só pelos itens cronometrados do contrato, no modo padrão.

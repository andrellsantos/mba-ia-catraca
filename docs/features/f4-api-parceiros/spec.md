# Spec F4: API de parceiros

Critérios atendidos: F4-AC01 a F4-AC09, XF-04, XF-05 e XF-08 do PRD. Consome de F1 a chave `PARTNER_API_KEY` (ambiente e README), de F2 os eventos publicados e a serialização de `startsAt` com `-03:00`, e de F3 `purchase()`, `availableSeats()`, a tabela `tickets` e o gateway simulado. F4 não cria tabela nem coluna e não altera nenhum arquivo de F5: a wave que entrega as duas features em paralelo depende disso.

## Arquivos

`app/src/partner.js` exporta `register(app)`, como os módulos de F1 a F3 (`app/src/app.js` só lista as chamadas), e dentro dele monta o router com `app.use('/api/partner', router)`. Testes em `app/test/f4-*.test.js`, com os `describe` e `it` da seção final (o contrato procura estes nomes na saída dos gates). A chave já está no README de F1; F4 só altera o README se faltar a linha da chave (formato na seção "Chave"). `docs/estado.json` e o README são compartilhados com F5: cada branch altera só a linha da sua feature em `docs/estado.json`, e o conflito é resolvido no merge do segundo pull request.

## Chave

- Toda rota exige o cabeçalho `X-Api-Key`, comparado com `process.env.PARTNER_API_KEY` por hash SHA-256 de cada lado e `crypto.timingSafeEqual`. Sem o cabeçalho, com valor diferente ou repetido (mais de um valor), a resposta é `401` com o corpo exato `{"error":"unauthorized"}`.
- Sem `PARTNER_API_KEY` no ambiente (ou vazia), nenhuma chave vale: as três rotas respondem `401`. O `compose.yaml` de F1 define o default, então isso só acontece por configuração errada.
- A conferência é o primeiro middleware do router, antes do parser de JSON: `401` vence corpo malformado, evento inexistente e ticket inexistente. São seis casos nos testes: as três rotas, cada uma sem o cabeçalho e com chave errada.
- README: na seção `## Credenciais`, a chave fica em uma linha que contém a palavra `chave` e termina com o valor (por exemplo `- Chave de parceiro (cabeçalho X-Api-Key): catraca-parceiro-demo`). O contrato lê a chave dali, como lê as senhas das contas (a última palavra da linha, sem crases; espaços e CR no fim são tolerados). É o mesmo formato fixado na spec de F1.

## Rotas

Todas as respostas são JSON (`Content-Type: application/json`) e os erros têm só a chave `error`. Rota ou método fora das três acima responde `404` `{"error":"not_found"}` (com chave válida; sem ela, `401`).

| Rota | Sucesso | Erros |
|---|---|---|
| `GET /api/partner/events` | `200` e um array com um objeto por evento publicado e não cancelado, ordenado por `startsAt` e `id`: exatamente `id`, `name`, `startsAt` (`AAAA-MM-DDTHH:mm:ss-03:00`), `priceCents` (inteiro) e `availableSeats` (inteiro) | `401` |
| `POST /api/partner/events/{eventId}/purchases` | `202` e `{"ticketId":"tkt_...","code":"XXXXXXXX","status":"pending"}` (exatamente estas três chaves) | `401`, `422`, `404`, `409` (ordem abaixo) |
| `GET /api/partner/tickets/{ticketId}` | `200` e `{"ticketId":"tkt_...","code":"XXXXXXXX","eventId":"evt_...","status":"confirmed","checkedIn":false}` (exatamente estas cinco chaves; `status` entre `pending`, `confirmed`, `declined`, `cancelled`, `refunded`; `checkedIn` booleano) | `401`, `404` `{"error":"ticket_not_found"}` |

`availableSeats` vem de `availableSeats()` de F3, a única função que calcula vagas: a listagem e a vitrine nunca divergem. A listagem faz uma contagem por evento, o que serve ao MVP e não foi medido com muitos eventos. A consulta de ingresso serve qualquer ingresso, comprado na vitrine ou pela API, a quem tem a chave: a chave é uma só para todos os parceiros e a consulta não filtra por quem comprou (limitação do MVP).

## Compra e ordem dos erros

Depois da chave, as verificações seguem esta ordem e a primeira que falha define a resposta:

1. **`422` `{"error":"invalid_request"}`**: corpo que não é um objeto JSON; `buyerEmail` ausente, não string ou fora do formato `^[^\s@]+@[^\s@]+\.[^\s@]+$` (até 254 caracteres); `cardNumber` ausente, não string (um número JSON, por exemplo) ou diferente de `^\d{16}$`; JSON malformado; corpo que não é JSON (sem `Content-Type: application/json`). O erro de leitura do corpo (`entity.parse.failed` e semelhantes, qualquer erro 4xx do parser) é tratado no próprio router e responde `422` com o mesmo corpo. Campos extras são ignorados.
2. **`404` `{"error":"event_not_available"}`**: evento inexistente, em rascunho ou cancelado (vem de `purchase()`).
3. **`409` `{"error":"sold_out"}`**: sem vaga (vem de `purchase()`).

Consequências que os testes e o contrato fixam: corpo inválido contra evento inexistente, rascunho, cancelado ou lotado é sempre `422`; corpo válido contra rascunho ou cancelado lotado é `404`, não `409`; só evento publicado e lotado dá `409`. A validação do corpo roda antes de qualquer consulta ao banco, então o `422` não toca em evento nenhum.

Corpo válido e evento com vaga: `purchase({ eventId, buyerEmail, userId: null, cardNumber })` de F3 cria o ingresso `pending`, que já ocupa vaga, e a resposta sai sem esperar o gateway. `user_id` fica nulo e `buyer_email` guarda o e-mail informado: a compra não pertence a nenhuma conta de participante e não aparece em "Meus ingressos" de ninguém. O número do cartão não é gravado nem registrado em log (regra de F3), inclusive nas respostas de erro.

## Concorrência e gateway

- A reserva de vaga é a de F3 (`SELECT ... FOR UPDATE` no evento dentro da transação): 30 compras simultâneas pela API em evento de lotação 5 resultam em 5 respostas `202` e 25 `409`, nunca `500`. O pool de 10 conexões faz as compras excedentes esperarem na fila, sem erro. Nenhum caminho do router devolve `500` para entrada de cliente: erro inesperado responde `500` com `{"error":"internal_error"}` e é registrado no log do app, mas nenhum caso do contrato deve produzi-lo.
- O gateway é o de F3, sem alteração: 0001 confirma em 2 a 4 s, 0004 fica `pending` por 32 a 38 s e depois `declined`, devolvendo a vaga. A API não conhece o gateway, só lê o status do ingresso.

## F4-AC09 e a verificação depois da integração

A parte de lotação (compra pela API ocupa vaga, aparece na vitrine e na API, esgota o evento nos dois canais e a recusa devolve a vaga) é verificável na branch de F4 e tem item no contrato. Painel, check-in e cancelamento são de F5, que não existe na branch de F4: essas partes são os itens da seção `## Verificação pós-integração` do contrato, executados na main depois que as duas features entram.

## Testes

Rodam com `GATEWAY_DELAY_SCALE=0.05`. O que depende dos atrasos reais é provado só pelos itens cronometrados do contrato.

| `describe` | `it` |
|---|---|
| `F4 autenticação` | `seis casos de 401 nas três rotas`; `401 vem antes de corpo malformado e de evento inexistente` |
| `F4 listagem de eventos` | `só publicados e não cancelados, com exatamente cinco campos`; `availableSeats é igual às vagas disponíveis da vitrine` |
| `F4 compra` | `202 com ticketId, code e status pending, sem vínculo a conta`; `corpos inválidos respondem 422`; `JSON malformado responde 422`; `ordem 401, 422, 404 e 409 com casos combinados` |
| `F4 consulta de ingresso` | `200 com cinco campos, inclusive para ingresso da vitrine`; `404 ticket_not_found` |
| `F4 rajada pela API` | dois `it`, de nome `rajada pela API: rodada N de 2` (N de 1 a 2): evento novo de lotação 5, 30 compras simultâneas por `Promise.all` contra `/api/partner`, exatamente 5 respostas `202`, 25 `409` e 5 ingressos no banco |
| `F4 canais` | `compra pela API e pela vitrine disputam as mesmas vagas` |

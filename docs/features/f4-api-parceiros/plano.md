# Plano F4: API de parceiros

Entrega em branch própria (`feat/f4-api-parceiros`, wave W4) com pull request para a main, em paralelo com F5, depois de F1, F2 e F3 na main. Cada etapa termina com a verificação indicada.

1. **Router, chave e esqueleto das três rotas.** `partner.js` (exporta `register(app)`, a convenção de F1) montado em `/api/partner`, com a conferência de `X-Api-Key` como primeiro middleware e as três rotas respondendo.
   Verificação: as três rotas, sem o cabeçalho e com chave errada, respondem seis vezes `{"error":"unauthorized"}` com status `401`; com a chave do ambiente, `GET /api/partner/events` responde `200`.
2. **Listagem e consulta de ingresso.** `GET /events` (publicados e não cancelados, `startsAt` com `-03:00`, `availableSeats` de `availableSeats()`) e `GET /tickets/{id}` (cinco campos; `404` `ticket_not_found`).
   Verificação: rascunho fora da listagem, publicado dentro com exatamente `id,name,startsAt,priceCents,availableSeats`; ingresso comprado na vitrine aparece na consulta com o status que o gateway decidiu.
3. **Compra, ordem dos erros e rajada.** `POST /events/{id}/purchases` com validação do corpo, erro de JSON malformado tratado no router, `purchase()` de F3 sem `userId` e mapeamento para `202`, `404` e `409`; testes das combinações de erro e da rajada de 30 compras (2 rodadas).
   Verificação: corpo inválido contra evento inexistente responde `422`; corpo válido contra rascunho responde `404`; `bash scripts/gates.sh` lista as 2 rodadas `ok` e sai com 0.
4. **Chave depois de derrubar e subir.** Conferir que a chave documentada no README autentica as três rotas antes e depois de `docker compose down` e `docker compose up -d --build --wait`.
5. **Avaliação.** Com tudo commitado na branch, o avaliador (contexto novo, só o contrato e o SHA) exercita cada item `F4-C` de `contrato.md` e grava um relatório novo em `relatorios/`, que lista os itens de `## Verificação pós-integração` como não executados na branch. Os itens `F4-P` são executados na main depois que as duas features entram. Se aprovada, marcar F4 em `docs/estado.json` apontando para o relatório; o arquivo é compartilhado com F5, cada branch altera só a linha da sua feature e o conflito é resolvido no merge do segundo pull request.

# Spec F2: Eventos do organizador e vitrine

Critérios atendidos: F2-AC01 a F2-AC07 e XF-01 do PRD. Consome de F1 a sessão com papel, `requireOrganizer` e os organizadores da seed. F3, F4 e F5 consomem os eventos publicados e a página de gestão criados aqui.

## Banco

Tabela `events`, acrescentada ao `schema.sql` de F1 com `IF NOT EXISTS`:

| Coluna | Tipo | Observação |
|---|---|---|
| `id` | text, PK | `evt_` + 12 hex aleatórios; é o que aparece na URL |
| `owner_id` | text, not null, FK `users(id)` | dono do evento |
| `name` | text, not null | |
| `starts_at` | timestamptz, not null | instante absoluto |
| `venue` | text, not null | local |
| `capacity` | integer, not null, check `capacity >= 1` | |
| `price_cents` | integer, not null, check `price_cents > 0` | dinheiro sempre em centavos inteiros |
| `status` | text, not null, default `draft` | `draft`, `published` ou `cancelled` (check) |
| `created_at` | timestamptz, not null, default `now()` | |

O cancelamento é de F5; F2 só garante que o estado `cancelled` seja reconhecido.

## Dinheiro e datas

- Preço digitado em reais aceita `100`, `100,00` e `100.00` (regex `^\d+([.,]\d{1,2})?$`), convertido para centavos por manipulação de string, sem ponto flutuante. Zero, negativo, vazio e texto são rejeitados.
- Exibição `R$ 350,00`: milhares com ponto, vírgula decimal, espaço comum entre `R$` e o valor (não usar `Intl`, que insere espaço não separável e quebraria a conferência por texto).
- Fuso fixo `-03:00`. O campo `datetime-local` (`AAAA-MM-DDTHH:mm`) é interpretado como `-03:00`; a comparação "no futuro" é por instante absoluto contra o relógio do servidor; o formulário reapresenta a data no mesmo formato e a vitrine exibe `dd/mm/aaaa HH:mm`. `startsAt` serializado em JSON (API de F4) usa `-03:00`.

## Validação (R01)

Aplicada igual na criação e na edição, antes de gravar; a primeira falha encontrada, nesta ordem, define a mensagem:

| Campo | Regra | Mensagem |
|---|---|---|
| `name` | não vazio depois de `trim` | `Informe o nome do evento.` |
| `name` | no máximo 200 caracteres | `O nome deve ter no máximo 200 caracteres.` |
| `startsAt` | presente, formato válido | `Informe a data e a hora de início.` |
| `startsAt` | instante posterior a agora | `A data de início precisa estar no futuro.` |
| `venue` | não vazio | `Informe o local do evento.` |
| `venue` | no máximo 200 caracteres | `O local deve ter no máximo 200 caracteres.` |
| `capacity` | inteiro, mínimo 1 | `A lotação precisa ser um número inteiro de pelo menos 1.` |
| `price` | formato aceito e maior que zero | `Informe um preço em reais maior que zero.` |

Falha: status 422, mesma página com a mensagem e os valores digitados; nada é gravado. A regra de F3 (lotação não pode ficar abaixo das vagas ocupadas) já está na edição de `events.js`, dentro de uma transação que trava o evento (`FOR UPDATE`); ver a spec de F3.

## Rotas

| Rota | Quem | Comportamento |
|---|---|---|
| `GET /` | todos | Vitrine: eventos com status `published`, ordenados por data, cada um com nome, data, local, preço e link para a página pública. Sem evento: texto "Nenhum evento à venda". |
| `GET /events/:id` | todos | Página pública: nome, data, local e preço. 404 se não existir ou se não estiver `published`. F3 acrescenta vagas e compra nesta página. |
| `GET /org` | organizador | Substitui a página mínima de F1 (mesma rota e mesma guarda). Lista só os eventos do próprio organizador (status em rótulo: rascunho, publicado, cancelado, com link para a gestão) e o formulário de criação. |
| `POST /org/events` | organizador | Cria em `draft` com o usuário da sessão como dono. Sucesso: 302 para `/org/events/:id`. Falha: 422 em `/org` com mensagem. |
| `GET /org/events/:id` | dono | Página de gestão, com endereço próprio: dados do evento, formulário de edição (`POST /org/events/:id`) e, se for rascunho, o botão de publicar (`POST /org/events/:id/publish`). F5 acrescenta check-in, painel e cancelamento nesta página. |
| `POST /org/events/:id` | dono | Edita nome, data, local, lotação e preço com a validação acima. Sucesso: 302 para a gestão. Falha: 422. |
| `POST /org/events/:id/publish` | dono | `draft` vira `published`; já publicado não muda nada; sucesso: 302 para a gestão. |

Ordem das guardas em `/org*`: primeiro `requireOrganizer` de F1 (visitante 302 para `/login`, participante 403 sem dados), depois a posse.

Posse (R13): toda leitura e escrita de evento na área de organizador usa `WHERE id = $1 AND owner_id = $2`. Quando não encontra, a resposta é um 404 genérico que não ecoa nome, local nem número algum. Vale para a página de gestão e para cada `POST`, de modo que o endereço direto do evento de outro organizador não exibe nem altera nada.

Edição e publicação de evento `cancelled` são recusadas no servidor com 409 (a mesma resposta, definida em `events.js`, serve às duas rotas; a edição confere o status de novo depois de tomar a trava do evento); a prova é de F5.

## Estrutura

`app/src/events.js` tem a validação (R01), as consultas de posse (`ownEvent`, `ownEvents`) e todas as rotas da tabela acima (vitrine, página pública, `/org*`); é registrado em `app/src/app.js` por `register(app)` como os demais módulos. As consultas de leitura pública (`showcase` e `publishedEvent`) ficam em `app/src/purchases.js`, porque trazem as vagas calculadas por `availableSeats` (F3), e `events.js` as importa. Páginas em `app/src/views.js`; testes em `app/test/f2-*.test.js`, com `describe('F2 ...')` para que apareçam nos gates.

Testes: data passada na criação e na edição, lotação 0, preço 0, campo faltando, os três formatos de preço, rascunho por padrão, rascunho fora da vitrine e publicado dentro, organizador B recebe 404 na URL de A (leitura, edição e publicação) e não vê o evento na lista, participante 403, visitante 302.

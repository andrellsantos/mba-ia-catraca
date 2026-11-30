# PRD: Catraca

## Visão

A Catraca vende ingressos para eventos pequenos: shows em bar, workshops, meetups. O MVP atende quatro papéis:

- **Visitante**: sem login, vê a vitrine de eventos.
- **Participante**: cria a própria conta (nome, e-mail e senha), entra, sai, compra ingressos e vê os próprios ingressos.
- **Organizador**: não se cadastra pelo produto; as contas vêm da seed. Cria e opera os próprios eventos.
- **Parceiro**: sistema externo que vende ingressos pela API de parceiros, autenticado por uma chave.

O pagamento passa por um gateway externo. No modo padrão o gateway é simulado e responde conforme o final do cartão (0001 aprovado e 0002 recusado em 2 a 5 s; 0003 aprovado e 0004 recusado em 30 a 40 s; qualquer outro recusado em 2 a 5 s). O número do cartão tem 16 dígitos.

Status do ingresso (rótulo na interface, valor na API): pendente (`pending`), confirmado (`confirmed`), recusado (`declined`), cancelado (`cancelled`, estava pendente quando o evento foi cancelado), estornado (`refunded`, estava confirmado quando o evento foi cancelado). Ter passado pelo check-in não é um status: é o campo `checkedIn`.

As regras R01 a R13 do brief são rastreadas nos critérios de aceite abaixo. O produto é validado pelo conjunto: cada feature só vale se continuar valendo quando as outras se encontram com ela, por isso há critérios cross-feature para cada dependência.

## Features

### F1 — Fundação e contas
- Provê: ambiente reproduzível (subir, derrubar e rodar gates com um comando cada, com seed idempotente de dois organizadores, um participante e a chave de parceiro), gateway no modo simulado sem chave real, cadastro, login e logout de participante, sessão com papel e guarda de acesso da área de organizador, AGENTS.md e README com como rodar, endereços e credenciais.
- Consome: nada (é a raiz do grafo).

### F2 — Eventos do organizador e vitrine
- Provê: criação, edição e publicação de eventos com as validações de R01, rascunho por padrão (R02), página de gestão com endereço próprio (R04), lista de eventos do próprio organizador e isolamento por dono (R13), vitrine pública e página pública do evento.
- Consome: F1 (sessão e papel de organizador, organizadores da seed).

### F3 — Compra e gateway
- Provê: compra de um ingresso pela vitrine, reserva atômica de vaga sob concorrência (R05 a R07), função de compra e função de vagas disponíveis reutilizáveis por outros canais, gateway simulado assíncrono (R08), código único do ingresso e "Meus ingressos" (R09), regra de lotação contra vagas ocupadas e preço vigente por compra (R03), e os dados do ingresso (status, valor pago, check-in, resultado do gateway) que outras features leem.
- Consome: F1 (sessão de participante), F2 (eventos publicados, lotação e preço).

### F4 — API de parceiros
- Provê: as três rotas de `/api/partner` com contrato fixo: eventos à venda, compra de um ingresso e consulta de ingresso, com autenticação por chave e ordem de erros definida.
- Consome: F1 (chave de parceiro no ambiente e no README), F2 (eventos publicados e seus dados), F3 (compra, vagas disponíveis, ingressos e gateway).

### F5 — Operação do evento
- Provê: check-in com as mensagens de R10, painel do evento (R12) e cancelamento irreversível de evento publicado com estorno e cancelamento dos ingressos (R11), sempre dentro da página de gestão.
- Consome: F2 (página de gestão, dono do evento, estado do evento), F3 (ingressos e seus status, valor pago, gateway assíncrono, vagas disponíveis).

## Grafo de dependências

Cada linha é uma aresta `provedora->consumidora: o que flui`.

- F1->F2: sessão com papel de organizador e organizadores da seed, que F2 usa para proteger a área `/org` e para atribuir o dono de cada evento.
- F1->F3: sessão de participante (cadastro e login de F1), que F3 usa para exigir login na compra e vincular o ingresso à conta em "Meus ingressos".
- F1->F4: chave de parceiro carregada pelo ambiente de F1 e documentada no README, que F4 compara com o cabeçalho `X-Api-Key` das três rotas.
- F2->F3: eventos publicados com lotação e preço, que F3 usa para aceitar compras, calcular vagas e gravar o preço vigente; F3 estende a edição de F2 com a regra de lotação contra ocupadas.
- F2->F4: eventos publicados com nome, data, preço e lotação, que a listagem e a compra da API expõem.
- F3->F4: função de compra, vagas disponíveis, ingressos e gateway, que a API usa para vender, informar `availableSeats` e consultar ingressos.
- F2->F5: página de gestão, dono do evento e estado do evento, nos quais F5 pendura check-in, painel e cancelamento.
- F3->F5: ingressos com status, valor pago e `checkedIn`, e o gateway assíncrono, que F5 lê no painel e no check-in e altera no cancelamento.

```mermaid
graph LR
  F1 --> F2
  F1 --> F3
  F1 --> F4
  F2 --> F3
  F2 --> F4
  F3 --> F4
  F2 --> F5
  F3 --> F5
```

## Waves

| Wave | Features | Como são entregues |
|---|---|---|
| W1 | F1 | sequencial, direto na main |
| W2 | F2 | sequencial, direto na main |
| W3 | F3 | sequencial, direto na main |
| W4 | F4, F5 | em paralelo: uma branch (worktree) por feature, integradas à main por PRs |

F4 e F5 não dependem uma da outra: F4 consome F1, F2 e F3, e F5 consome F2 e F3, todas de waves anteriores, o que as torna a wave paralela.

## Critérios de aceite

### Critérios de F1

- **F1-AC01** Em um clone limpo, o comando de subida deixa o produto acessível, com a seed carregada, sem nenhum outro passo.
- **F1-AC02** Depois de derrubar, subir de novo funciona sem erro, inclusive na seed (dois organizadores e um participante), e as credenciais da seed continuam funcionando.
- **F1-AC03** O comando de derrubar encerra tudo que a subida iniciou: nenhuma porta do produto responde e nenhum container do projeto continua rodando.
- **F1-AC04** O comando de gates roda testes automatizados e passa na main.
- **F1-AC05** O produto sobe e vende no modo simulado, sem nenhuma chave de pagamento.
- **F1-AC06** O AGENTS.md da raiz traz os comandos de subir, derrubar e gates e o mapa dos artefatos; o arquivo específico da ferramenta aponta para ele.
- **F1-AC07** O participante cria a conta com nome, e-mail e senha, entra e sai; o cadastro pelo produto não cria organizador, mesmo se o formulário tentar informar o papel.
- **F1-AC08** (R13) Visitante e participante não acessam a área de organizador: o visitante é levado ao login e o participante recebe recusa sem nenhum dado; os organizadores da seed entram.
- **F1-AC09** O README traz como rodar, os endereços do produto e da API e as credenciais dos organizadores A e B, do participante e a chave de parceiro, e cada credencial listada funciona no produto subido.

### Critérios de F2

- **F2-AC01** (R01) O evento é criado com nome, data e hora de início, local, lotação (inteiro, mínimo 1) e preço (em reais, maior que zero); lotação 0, preço 0 ou campo faltando são rejeitados com mensagem.
- **F2-AC02** (R01) Data de início no passado é rejeitada ao criar e ao editar.
- **F2-AC03** (R02) Todo evento nasce como rascunho; o rascunho não aparece na vitrine, e o evento publicado aparece.
- **F2-AC04** (R04) Cada evento tem uma página de gestão com endereço (URL) próprio, onde o organizador edita e publica o evento.
- **F2-AC05** (R01) Edição de nome, data, local, lotação e preço de um evento sem ingressos é aceita e a vitrine mostra os valores novos, com o preço exibido em reais (ex.: R$ 100,00).
- **F2-AC06** (R13) Cada organizador vê na própria lista só os próprios eventos; o endereço direto da página de gestão de evento de outro organizador, e as ações de editar e publicar nele, não exibem nem alteram nenhum dado.
- **F2-AC07** (R02) A página pública de um evento publicado mostra nome, data, local e preço; a de um rascunho não existe para o público.

### Critérios de F3

- **F3-AC01** (R06) O participante logado compra um ingresso de um evento publicado pela vitrine; a compra nasce pendente, já ocupa vaga e é respondida sem esperar o gateway.
- **F3-AC02** (R05) As vagas disponíveis exibidas são a lotação menos os ingressos pendentes e confirmados; em evento cancelado são zero.
- **F3-AC03** (R07) Sem vaga, a vitrine exibe **Ingressos esgotados**, no lugar da compra e como resposta à tentativa de compra.
- **F3-AC04** (R07) Em cinco rodadas, cada uma em evento novo com lotação 5, 30 compras simultâneas resultam em exatamente 5 ingressos criados e 25 recusas por falta de vaga; as vagas ocupadas não passam da lotação.
- **F3-AC05** (R08) Com o cartão final 0001 o ingresso fica confirmado em até 5 segundos; os finais 0002 e outros ficam recusados em 2 a 5 segundos; o final 0003 confirma e o 0004 recusa entre 30 e 40 segundos.
- **F3-AC06** (R05, R08) A compra pendente ocupa vaga até a resposta do gateway, e a recusa libera a vaga.
- **F3-AC07** (R09) Cada ingresso tem um código único; em "Meus ingressos" o participante vê o evento, o status (com o rótulo) e o código de cada ingresso que comprou.
- **F3-AC08** (R06) Número de cartão que não tem exatamente 16 dígitos é rejeitado antes de criar o ingresso.
- **F3-AC09** (R03) Reduzir a lotação abaixo das vagas ocupadas é rejeitado; aumentar é aceito.
- **F3-AC10** (R03) Mudança de preço vale só para as compras feitas depois dela: cada ingresso guarda o valor da compra.

### Critérios de F4

- **F4-AC01** (R02) `GET /api/partner/events` lista só eventos publicados e não cancelados, cada um com exatamente `id`, `name`, `startsAt` (ISO com `-03:00`), `priceCents` e `availableSeats`; rascunho fica fora e o evento publicado aparece.
- **F4-AC02** (R05) `availableSeats` é igual às vagas disponíveis da regra de vagas.
- **F4-AC03** (R06) `POST /api/partner/events/{eventId}/purchases` com corpo válido responde `202` com `ticketId`, `code` e `status` `pending`, e a compra não fica vinculada a conta de participante.
- **F4-AC04** (R07) Depois da chave, os erros da compra seguem a ordem: corpo inválido (campo faltando, e-mail mal formado, cartão sem 16 dígitos, JSON malformado) responde `422` com `invalid_request`; evento inexistente, em rascunho ou cancelado responde `404` com `event_not_available`; falta de vaga responde `409` com `sold_out`; em casos combinados vale o primeiro erro da ordem.
- **F4-AC05** Sem o cabeçalho `X-Api-Key` ou com chave inválida, as três rotas respondem `401` com `{"error":"unauthorized"}`.
- **F4-AC06** `GET /api/partner/tickets/{ticketId}` responde `200` com `ticketId`, `code`, `eventId`, `status` e `checkedIn`, inclusive para ingresso comprado na vitrine; ingresso inexistente responde `404` com `ticket_not_found`.
- **F4-AC07** (R07) Em duas rodadas, cada uma em evento novo com lotação 5, 30 compras simultâneas pela API resultam em exatamente 5 respostas `202` e 25 respostas `409`.
- **F4-AC08** (R08) A compra pela API segue o gateway simulado: com 0001 fica `confirmed` em até 5 segundos; com 0004 fica `pending` por pelo menos 30 segundos e depois `declined`, devolvendo a vaga.
- **F4-AC09** (R06) Compras pela API contam na lotação, no painel, no check-in e no cancelamento como as da vitrine. A parte de lotação é verificável na branch de F4; painel, check-in e cancelamento pertencem a F5 e são verificados na main depois da integração da wave W4.

### Critérios de F5

- **F5-AC01** (R10) No check-in, código inexistente ou de outro evento exibe **Ingresso inválido para este evento**.
- **F5-AC02** (R10) Em evento cancelado, um código do próprio evento exibe **Evento cancelado**, mesmo que o ingresso não esteja confirmado; código de outro evento continua exibindo **Ingresso inválido para este evento**.
- **F5-AC03** (R10) Ingresso do evento que não está confirmado (pendente ou recusado) exibe **Ingresso não confirmado**.
- **F5-AC04** (R10) Ingresso confirmado: o primeiro check-in exibe **Entrada liberada**, o seguinte exibe **Ingresso já utilizado**; o código é aceito sem diferenciar maiúsculas de minúsculas e sem espaços nas pontas.
- **F5-AC05** (R12) O painel da página de gestão mostra Confirmados (inclui os que já passaram pelo check-in), Pendentes, Check-ins (confirmados com check-in), Vagas disponíveis (regra de vagas), Receita e Estornados, e cada número bate com o estado dos ingressos.
- **F5-AC06** (R12, R03) A receita soma o valor pago pelos ingressos confirmados com o preço vigente em cada compra, formatada em reais (ex.: R$ 350,00 para dois ingressos a R$ 100,00 e um a R$ 150,00).
- **F5-AC07** (R11) Só evento publicado pode ser cancelado; o cancelamento é irreversível: o evento sai da vitrine, recusa novas compras, e o servidor rejeita editá-lo ou publicá-lo de novo; a página de gestão não oferece edição.
- **F5-AC08** (R11) Em até 10 segundos após o cancelamento, os ingressos confirmados passam a estornados e os pendentes a cancelados, e continuam assim depois que o gateway responde.
- **F5-AC09** (R05, R12) Em evento cancelado, o painel mostra Vagas disponíveis 0, Receita R$ 0,00 e os ingressos estornados em Estornados.
- **F5-AC10** (R04) A página de gestão, no mesmo endereço próprio do evento, reúne editar, publicar, cancelar, check-in e painel.
- **F5-AC11** (R13) Check-in, painel e cancelamento só funcionam para o dono: outro organizador não vê nem altera dado do evento, e participante e visitante não acessam essas ações.

### Cross-feature

- **XF-01** (F1->F2) F1 provê a sessão com papel e os organizadores da seed; F2 os consome. Organizador A, entrando pelo login de F1, cria um evento que passa a ser dele na lista de F2; participante da seed e visitante não conseguem criar nem abrir a gestão de evento.
- **XF-02** (F1->F3) F1 provê o cadastro e a sessão de participante; F3 os consome. Uma conta nova criada pela interface de F1 compra um ingresso e o vê em "Meus ingressos" com evento, status e código; visitante que tenta comprar é levado ao login; um participante não vê os ingressos de outro.
- **XF-03** (F2->F3) F2 provê eventos publicados com lotação e preço; F3 os consome. Evento publicado em F2 aceita compra e tem vagas igual à lotação; rascunho não tem página nem aceita compra; preço editado em F2 vale só para compras depois da edição; reduzir a lotação em F2 abaixo das ocupadas é rejeitado (R03).
- **XF-04** (F2->F4) F2 provê eventos publicados; F4 os consome. Evento em rascunho não aparece em `GET /api/partner/events`, o mesmo evento publicado em F2 aparece com `name`, `startsAt` com `-03:00` e `priceCents` convertido do preço em reais (R$ 100,00 vira 10000).
- **XF-05** (F3->F4) F3 provê a compra, as vagas e os ingressos; F4 os consome. Compra pela API e compra pela vitrine disputam as mesmas vagas (a esgotada por um canal esgota no outro), `availableSeats` da API coincide com as vagas da vitrine, e o ingresso comprado pela vitrine é consultável por `GET /api/partner/tickets/{ticketId}` com o status que o gateway de F3 decidiu.
- **XF-06** (F2->F5) F2 provê a página de gestão, o dono e o estado do evento; F5 os consome. O evento cancelado em F5 sai da vitrine e da listagem de F2 e da API, uma compra pela API nesse evento responde `404` com `event_not_available`, e F2 rejeita editar e publicar o evento cancelado; outro organizador não opera check-in, painel nem cancelamento no evento de A.
- **XF-07** (F3->F5) F3 provê os ingressos, o gateway e as vagas; F5 os consome. O painel conta os ingressos de F3 (vitrine e API) com a receita pelo valor pago de cada compra; o check-in aceita o código de F3 e só de ingresso confirmado; o cancelamento converte confirmados em estornados e pendentes em cancelados, a resposta tardia do gateway de F3 não altera o resultado, e compra pela API entra em todos esses números (verificado na main depois da integração da wave W4).
- **XF-08** (F1->F4) F1 provê a chave de parceiro no ambiente e no README; F4 a consome. A chave documentada no README autentica as três rotas de `/api/partner`; sem o cabeçalho ou com outra chave as três respondem `401`; a chave continua valendo depois de derrubar e subir de novo.

## Fora de escopo

- Deploy e qualquer ambiente além do local.
- Gateway de pagamento real, e-mail e notificações.
- App mobile e qualidade visual: nenhum critério avalia design.
- Cadastro de organizador pelo produto (as contas vêm da seed).
- Mais de um ingresso por compra, mapa de assentos, cancelamento ou transferência de ingresso pelo participante.
- Atualização em tempo real: recarregar a página para ver o status novo basta.
- Fuso horário configurável: o produto usa um fuso fixo (`-03:00`).

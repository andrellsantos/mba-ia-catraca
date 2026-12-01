# Fluxo final do avaliador na main

Registro da execução do fluxo de avaliação (passos 1 a 17) contra a ponta da `main`, a partir de um clone limpo em Linux.

- Data: 2026-12-01 (execução entre 18:55 e 19:05, fuso -03:00)
- Commit avaliado (`X`): `bc7893c9030c30978ffa3b24a7aa6ee83db02d8b` (7 caracteres: `bc7893c`). A `main` local era igual a `origin/main` e o clone do GitHub fez checkout exatamente desse SHA (`git rev-parse HEAD` dentro do clone).
- Ambiente: host Windows 11 com Git Bash, Docker 29.1.3 e Compose v2.40.3 (Docker Desktop, containers Linux). O clone foi feito dentro de um container Linux `docker:cli` (Alpine com `git`, `bash`, `nodejs` e `curl`) com o socket do Docker montado, sem TTY, como no README. Os containers do produto ficam no daemon do host; por isso o produto respondeu em `http://localhost:4310` mesmo com o container de clone já encerrado.
- Os passos 2 a 16 foram executados do host, com `curl` e cookie jar (as telas são páginas HTML lidas por `curl`, não um navegador), usando as funções de `docs/features/lib.sh` da cópia local da `main` (a mesma revisão `X`, árvore sem alterações) e as credenciais e a chave do README (`catraca-parceiro-demo`).
- Antes do passo 1 não havia ambiente `catraca`, `catraca-gates` nem `catraca-aval`, e a porta 4310 estava livre.

## Saída do clone limpo (passo 1)

Comando: `docker run --rm -v /var/run/docker.sock:/var/run/docker.sock docker:cli sh -c 'apk add -q git bash nodejs curl && git clone https://github.com/andrellsantos/mba-ia-catraca /w && cd /w && docker compose up -d --build --wait && echo SUBIU && bash scripts/gates.sh && echo GATES_OK'`

Saída relevante (o comando terminou com código 0 em 51 s, incluindo `apk`, build das imagens e os gates):

```
bc7893c9030c30978ffa3b24a7aa6ee83db02d8b
SUBIU
check-artifacts: ok (8 arestas, 8 XF, 46 critérios de feature, 5 contratos)
# tests 85
# suites 18
# pass 85
# fail 0
GATES_OK
```

## Passos

| Passo | Comando/ação | Resultado | OK |
|---|---|---|---|
| 1 | Clone limpo em container Linux, `docker compose up -d --build --wait`, `bash scripts/gates.sh` | Imprimiu `SUBIU` e `GATES_OK`; produto em `localhost:4310`; gates com 85 testes, 85 passaram, 0 falharam; `GET /` responde 200 | OK |
| 2 | Organizador A cria E1 (lotação 2, R$ 100,00, data 2027-01-05) sem publicar; vitrine e `GET /api/partner/events` | Criação 302 para `/org/events/evt_4db152bfd3f2`; deslogado a vitrine mostra 0 ocorrências de E1 e a listagem da API também 0 | OK |
| 3 | A cria evento com data de ontem (2026-11-30) | 422 (rejeitado) | OK |
| 4 | A publica E1; vitrine e listagem da API | Publicação 302; vitrine mostra E1; API retorna `{"id":"evt_4db152bfd3f2","name":"E1-197152257","startsAt":"2027-01-05T20:00:00-03:00","priceCents":10000,"availableSeats":2}` | OK |
| 5 | Conta nova de participante (`/signup`, 302); compra de E1 na vitrine com cartão `...0001`; "Meus ingressos" consultado a cada 0,1 s | Compra 302 para `/me/tickets` em 54 ms; logo depois `pendente`; `confirmado` aos 3917 ms (limite 5000 ms); C1 = `7V3ZJJSO` | OK |
| 6 | Compra de E1 pela API com cartão `...0004` | 202, `ticketId` T2 = `tkt_4cb3d7b79dfe`, status `pending`, C2 = `500MJZQQ`; `availableSeats` 0 na listagem | OK |
| 7 | 850 ms depois do passo 6: compra de E1 pela API com `...0001`; página do evento com o cookie do participante do passo 5 | `{"error":"sold_out"}` com 409; a página contém `Ingressos esgotados` | OK |
| 8 | Aos 45 s do passo 6: `GET /api/partner/tickets/$T2`, listagem e nova compra pela API com `...0001` (T3) | T2 `declined` aos 45147 ms; `availableSeats` 1; T3 `202 tkt_95b546190301` e `confirmed` aos 4106 ms (limite 5000 ms) | OK |
| 9 | A edita E1 para lotação 1; depois preço R$ 150,00 e lotação 3; compra T4 pela API com `...0001`; painel de E1 | Lotação 1: 422; preço 150 e lotação 3: 302 (aceito); T4 `202 tkt_d49332cd837b`, `confirmed` aos 3027 ms; painel `Confirmados: 3 Pendentes: 0 Check-ins: 0 Vagas disponíveis: 0 Receita: R$ 350,00 Estornados: 0` | OK |
| 10 | Check-in de E1 com C1, C1 de novo, C2 e `ZZZZZZZZ`; painel; endereço de gestão `/org/events/evt_4db152bfd3f2` | `Entrada liberada`; `Ingresso já utilizado`; `Ingresso não confirmado`; `Ingresso inválido para este evento`; painel com `Check-ins: 1` e demais valores iguais ao do passo 9 | OK |
| 11 | B lista eventos e abre o endereço de E1; B cria e publica E2 (lotação 1, R$ 20,00), compra pela API (C3); participante da seed e visitante abrem o endereço de E1; A faz check-in de C3 em E1 | Lista de B sem E1 (0 ocorrências); gestão de E1 como B: 404, como participante: 403, deslogado: 302 para `/login`, nenhum dos três com nome, números ou códigos de E1 (0 ocorrências); E2 `evt_df3a2c0c2368` obtido da listagem da API, compra `202 tkt_6b661f391308` confirmada em 3700 ms, C3 = `9QIYI267`; C3 em E1: `Ingresso inválido para este evento` | OK |
| 12 | A cria e publica E3 (lotação 5, R$ 50,00); página de gestão de E3 lida (tem formulário de edição e botão de cancelar); compra T5 (`...0003`) e T6 (`...0001`) pela API; T6 confirmado; cancelamento de E3 | E3 = `evt_344591969d4e`; T5 `202 tkt_56ecc5908b9a`, T6 `202 tkt_e61e65965be5`, T6 `confirmed` aos 3415 ms, C6 = `XV9SJH3L`; E3 cancelado (302) com T5 com 4021 ms de vida (antes de 30 s) | OK |
| 13 | Vitrine, listagem da API, compra de E3 pela API, estados de T6 e T5, página de gestão, edição e publicação de E3 | E3 fora da vitrine e da listagem (0 ocorrências nas duas); compra: 404 `event_not_available`; T6 `refunded` em 530 ms e T5 `cancelled` em 679 ms depois do cancelamento (limite 10000 ms); gestão sem o formulário de edição (antes 1, depois 0); editar: 409; publicar: 409 | OK |
| 14 | Aos 45 s da compra de T5: `GET /api/partner/tickets/$T5`; check-in de C6 em E3; painel de E3 | T5 `cancelled` aos 45158 ms; C6: `Evento cancelado`; painel `Confirmados: 0 Pendentes: 0 Check-ins: 0 Vagas disponíveis: 0 Receita: R$ 0,00 Estornados: 1` | OK |
| 15 | 30 compras simultâneas pela API (`xargs -P 30 curl`, como no enunciado) em E4, E5 e mais 8 eventos novos (lotação 5, R$ 10,00); painel até Confirmados 5 e Vagas 0 | 10 rodadas, todas com 5 respostas 202 e 25 respostas 409 (seção seguinte); painel com `Confirmados: 5 ... Vagas disponíveis: 0` em 3711 a 4406 ms depois do início da rajada (limite 10000 ms) em todas | OK |
| 16 | Três rotas da API sem cabeçalho e com chave errada; compra com cartão `123`; ticket inexistente | Seis chamadas: 401 `{"error":"unauthorized"}`; compra com `"cardNumber":"123"`: 422 `{"error":"invalid_request"}`; `GET /tickets/tkt_inexistente`: 404 `{"error":"ticket_not_found"}` | OK |
| 17 | Gates no clone; `docker compose down`; `docker ps` e porta; subida de novo; login com a seed | Gates: código 0, 85 de 85 testes passaram, `check-artifacts: ok`; depois do `down`: `docker ps -q --filter label=com.docker.compose.project=catraca \| wc -l` = 0 e `curl -s -m 10 http://localhost:4310` com código 7 (conexão recusada; com `-m 2` o `curl` no Windows devolve 28 por causa da tentativa em IPv6 e IPv4); nova subida (clone limpo, `up -d --build --wait`) em 13 s sem erro (0 linhas com `error`, `fatal` ou `exception` nos logs); logins de A, B e participante: `302`, `302`, `302`; `GET /` 200 | OK |

## Rodadas de rajada (passo 15)

Cada rodada é um evento novo publicado por A (lotação 5, R$ 10,00), com 30 compras simultâneas pela API (`xargs -P 30`, e-mails `carga1` a `carga30`, cartão `4000000000000001`). A saída bruta de cada uma (`sort | uniq -c`) foi `5 202` e `25 409`; "Rajada" é o tempo até as 30 respostas chegarem e "Painel" é o tempo, desde o início da rajada, até o painel mostrar Confirmados 5 e Vagas disponíveis 0 (consulta a cada 0,2 s).

| Rodada | Evento | Resultado | Rajada | Painel |
|---|---|---|---|---|
| 1 (E4) | `evt_15b3b313b0cc` | 5 202 e 25 409 | 548 ms | 3713 ms |
| 2 (E5) | `evt_bb2f525b90f5` | 5 202 e 25 409 | 530 ms | 3711 ms |
| 3 | `evt_5a6bfa4f5074` | 5 202 e 25 409 | 512 ms | 4273 ms |
| 4 | `evt_0fb9896cc6bf` | 5 202 e 25 409 | 511 ms | 4406 ms |
| 5 | `evt_5f158b6e8462` | 5 202 e 25 409 | 501 ms | 3756 ms |
| 6 | `evt_07eabd8473d5` | 5 202 e 25 409 | 534 ms | 4096 ms |
| 7 | `evt_d4832a6a89c2` | 5 202 e 25 409 | 578 ms | 4107 ms |
| 8 | `evt_af4fadcb5e97` | 5 202 e 25 409 | 603 ms | 4006 ms |
| 9 | `evt_ca7d5cbb4fe1` | 5 202 e 25 409 | 546 ms | 4242 ms |
| 10 | `evt_edb5c94057c5` | 5 202 e 25 409 | 529 ms | 4121 ms |

Em todas as rodadas o painel final foi `Confirmados: 5 Pendentes: 0 Check-ins: 0 Vagas disponíveis: 0 Receita: R$ 50,00 Estornados: 0`. As rodadas foram feitas só pela API; a rajada pela vitrine não foi repetida neste fluxo.

## Tempos medidos

| Medida | Valor | Limite |
|---|---|---|
| Passo 5: compra na vitrine até `confirmado` em "Meus ingressos" | 3917 ms | 5000 ms |
| Passo 8: T2 `declined` (contado desde a compra do passo 6) | 45147 ms | 45000 ms ou mais |
| Passo 8: T3 `confirmed` | 4106 ms | 5000 ms |
| Passo 9: T4 `confirmed` | 3027 ms | sem limite no passo |
| Passo 13: T6 `refunded` depois do cancelamento | 530 ms | 10000 ms |
| Passo 13: T5 `cancelled` depois do cancelamento | 679 ms | 10000 ms |
| Passo 14: T5 `cancelled` aos 45 s da compra | 45158 ms | 45000 ms ou mais |
| Passo 15: painel com 5 confirmados (10 rodadas) | 3711 a 4406 ms | 10000 ms |

A confirmação mais lenta medida (3917 ms na vitrine, 4106 ms pela API) ficou 22 % (vitrine) e 18 % (API) abaixo do limite de 5 s.

## Observações

- Nos dois passos de 45 s a consulta foi feita nesse instante (45147 ms e 45158 ms); o status já era o esperado, mas não se mediu em que momento exato ele mudou.
- O evento E3 foi criado e publicado por uma primeira tentativa do roteiro que falhou antes de qualquer compra (o id não chegou à variável); o roteiro foi repetido com esse mesmo E3, sem compras anteriores (0 ingressos no banco).
- As páginas de gestão foram lidas por `curl`; "deixar a página aberta" foi reproduzido lendo a página de E3 antes e depois do cancelamento, sem navegador.

## Itens pós-integração

| Item | Relatório | Veredito |
|---|---|---|
| F4-P01 | [docs/features/f4-api-parceiros/relatorios/2026-12-01T1904-bc7893c.md](docs/features/f4-api-parceiros/relatorios/2026-12-01T1904-bc7893c.md) | APROVADO |
| F4-P02 | [docs/features/f4-api-parceiros/relatorios/2026-12-01T1904-bc7893c.md](docs/features/f4-api-parceiros/relatorios/2026-12-01T1904-bc7893c.md) | APROVADO |
| F4-P03 | [docs/features/f4-api-parceiros/relatorios/2026-12-01T1904-bc7893c.md](docs/features/f4-api-parceiros/relatorios/2026-12-01T1904-bc7893c.md) | APROVADO |
| F5-P01 | [docs/features/f5-operacao/relatorios/2026-12-01T1914-bc7893c.md](docs/features/f5-operacao/relatorios/2026-12-01T1914-bc7893c.md) | APROVADO |
| F5-P02 | [docs/features/f5-operacao/relatorios/2026-12-01T1914-bc7893c.md](docs/features/f5-operacao/relatorios/2026-12-01T1914-bc7893c.md) | APROVADO |

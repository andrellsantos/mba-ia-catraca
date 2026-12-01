# Spec F1: Fundação e contas

Critérios atendidos: F1-AC01 a F1-AC09 do PRD. Esta feature é a raiz do grafo: provê o ambiente, as contas e a chave de parceiro que F2, F3 e F4 consomem.

## Stack

| Peça | Escolha | Motivo |
|---|---|---|
| Runtime | Node 22 (imagem `node:22-alpine`) | O Node é a única dependência de host dos scripts de verificação; sem build e sem TypeScript. |
| HTTP | Express 5 | Poucas peças; rotas, formulários e JSON no mesmo servidor. |
| Banco | PostgreSQL 17 (`postgres:17-alpine`) via `pg` | Precisa de `SELECT ... FOR UPDATE` para a reserva de vaga de F3 e de escrita concorrente. |
| Sessão | `cookie-session` (cookie assinado com `SESSION_SECRET`, `httpOnly`, `sameSite=lax`) | Sem tabela de sessões; o papel vai no cookie assinado. |
| Senha | `crypto.scrypt` do Node, sal aleatório por usuário, formato `sal:hash` em hex | Sem dependência nativa. |
| Interface | HTML renderizado no servidor, com template strings e uma função `esc()` aplicada a todo dado interpolado | Não há problema de deep link, a autorização fica no servidor e as telas são verificáveis por `curl` com cookie jar. |

Não há proteção contra CSRF além de `sameSite=lax`: é uma limitação conhecida do MVP.

## Endereços e ambiente

- Web e API na mesma origem: `http://localhost:4310`. No README, `$WEB` e `$API` apontam para ela.
- Porta do host sobrescrevível por `CATRACA_PORT` (usada só por worktrees e pelo avaliador); nome do projeto compose `catraca`, sobrescrevível por `COMPOSE_PROJECT_NAME`.
- O serviço `db` não publica porta no host. Banco `postgres`, usuário `postgres`, senha `catraca` (valor local de desenvolvimento, com default no `compose.yaml`).

| Variável | Serviço | Default no `compose.yaml` |
|---|---|---|
| `DATABASE_URL` | app | `postgres://postgres:catraca@db:5432/postgres` |
| `SESSION_SECRET` | app | valor fixo de desenvolvimento |
| `PARTNER_API_KEY` | app | `catraca-parceiro-demo` |
| `POSTGRES_PASSWORD` | db | `catraca` |

Nada depende de `.env` nem de `env_file`: um clone limpo sobe só com os três comandos do README. Nenhuma chave de pagamento existe no produto; o gateway é sempre o simulado (F3).

## Comandos

- Subir: `docker compose up -d --build --wait`. O healthcheck do app só fica verde depois da migração e da seed, então o `--wait` só retorna com o produto pronto.
- Derrubar: `docker compose down` (não apaga o volume nomeado do banco; a seed é idempotente).
- Gates: `bash scripts/gates.sh`.

## Estrutura

```
compose.yaml            produção local (db + app)
compose.test.yaml       gates (db + app + tests)
app/Dockerfile          node:22-alpine, npm ci --omit=dev
app/package.json
app/db/schema.sql       CREATE TABLE IF NOT EXISTS, aplicado em todo boot
app/src/server.js       boot: migra, semeia, escuta
app/src/app.js          cria o Express e registra os módulos de rota
app/src/db.js           pool pg
app/src/seed.js         seed idempotente
app/src/auth.js         senha, sessão, guardas de papel
app/src/views.js        layout, esc(), páginas de F1
app/test/f1-*.test.js
scripts/gates.sh
scripts/check-artifacts.mjs
docs/features/lib.sh    funções e variáveis dos contratos de aceite (login, mkevent, WEB, J, ...), carregadas por cada item
```

Cada módulo de rota exporta `register(app)`, e `app/src/app.js` só lista as chamadas, uma por linha. Assim as features da wave paralela acrescentam uma linha cada e o conflito de merge fica pequeno.

## Banco

Tabela `users`:

| Coluna | Tipo | Observação |
|---|---|---|
| `id` | text, PK | `usr_` + 12 hex aleatórios |
| `name` | text, not null | |
| `email` | text, not null, unique | minúsculas, sem espaços nas pontas |
| `password_hash` | text, not null | `sal:hash` do scrypt |
| `role` | text, not null | `organizer` ou `participant` (check) |

A migração é `schema.sql` com `IF NOT EXISTS`, aplicado em todo boot. Features seguintes acrescentam as próprias tabelas ao mesmo arquivo.

## Boot e seed

Ordem do `server.js`: aplica `schema.sql`, executa a seed, e só então chama `listen`. A seed faz `INSERT ... ON CONFLICT (email) DO UPDATE` de três usuários, então subir de novo, com ou sem volume, não falha nem duplica. Ao terminar registra no log a linha `seed ok: 3 usuarios`; se falhar, registra `seed falhou: <motivo>` e o processo sai com código diferente de 0 (o contrato confere essas duas linhas, não a palavra `error`).

| Papel | Nome | E-mail | Senha |
|---|---|---|---|
| Organizador A | Organizador A | `org.a@catraca.test` | `catraca123` |
| Organizador B | Organizador B | `org.b@catraca.test` | `catraca123` |
| Participante | Participante | `participante@catraca.test` | `catraca123` |

A chave de parceiro `catraca-parceiro-demo` não é um usuário: vem de `PARTNER_API_KEY`. Organizadores só existem pela seed.

## Rotas de F1

| Rota | Comportamento |
|---|---|
| `GET /health` | 200, corpo `ok` (usado pelo healthcheck). |
| `GET /signup`, `POST /signup` | Formulário e criação de conta com `name`, `email`, `password`. O papel é sempre `participant`; qualquer campo `role` do formulário é ignorado. Dados inválidos ou e-mail já usado: 422 com mensagem na página. Sucesso: abre a sessão e responde 302 para `/`. |
| `GET /login`, `POST /login` | Formulário e entrada por `email` e `password`. Sucesso: 302 para `/` (organizador: `/org`). Credencial errada: 422 com mensagem na página (como todo erro de formulário), sem revelar se o e-mail existe. |
| `POST /logout` | Limpa a sessão e responde 302 para `/`. |
| `GET /org` | Atrás de `requireOrganizer`. Página mínima do organizador: 200, cabeçalho e o título "Área do organizador", sem dado de evento nem de usuário. É o destino do login de organizador e dá rota aos critérios de acesso desta feature; F2 troca o conteúdo pela lista de eventos e pelo formulário de criação, na mesma rota. |
| `GET /` | Layout com cabeçalho (entrar, cadastrar ou sair) e, enquanto F2 não existir, vitrine vazia. F2 preenche a vitrine. |

Guardas em `auth.js`, usadas por F2 a F5:

- `requireOrganizer` (rotas `/org*`): visitante recebe 302 para `/login`; participante recebe 403 com uma página que não mostra dado algum; organizador passa.
- `requireParticipant` (compra e "Meus ingressos", usados por F3): visitante recebe 302 para `/login`.

Erro de formulário em toda a aplicação: status 422 e a mensagem na própria página.

## Gates

`bash scripts/gates.sh` (com `set -eu`):

1. Roda `node scripts/check-artifacts.mjs` no host, sem dependências: confere PRD, contratos, estado e relatórios.
2. Sobe `compose.test.yaml` num projeto próprio, `-p catraca-gates` (fixo, não muda com `COMPOSE_PROJECT_NAME`), sem porta publicada: `db`, `app` e `tests` (mesma imagem, `node --test test/`, `BASE_URL=http://app:3000`), com `up --abort-on-container-exit --exit-code-from tests --no-log-prefix`. Sem `--no-log-prefix` o compose antepõe `<serviço>-1  | ` a cada linha e os resumos `# pass` e `# fail` deixam de começar a linha; os contratos filtram por `^# pass` e `^# fail`.
3. Um `trap` em `EXIT` derruba o projeto com `down -v --remove-orphans`, passe ou falhe.

`GATEWAY_DELAY_SCALE` existe só no `compose.test.yaml`; o `compose.yaml` nunca o define, e `check-artifacts.mjs` falha se o encontrar lá.

Testes de F1: a seed rodada duas vezes seguidas não falha; as três contas entram; o cadastro nunca cria organizador, mesmo com `role=organizer` no formulário; a guarda de `/org` responde 302, 403 e 200 conforme o papel.

## README

Seções `## Como rodar` (pré-requisitos Docker, Git e Node LTS, e os três comandos), `## Endereços` (`$WEB` e `$API`) e `## Credenciais` (organizadores A e B, participante e a chave de parceiro). Os valores são os da seed e do default de `PARTNER_API_KEY` no `compose.yaml`. Na seção `## Credenciais`, cada conta ocupa uma linha com o e-mail e, como última palavra da linha, a senha (por exemplo `- Organizador A: org.a@catraca.test, senha catraca123`), e a chave de parceiro ocupa uma linha da mesma seção que contém a palavra `chave` e termina com o valor (por exemplo `- Chave de parceiro (cabeçalho X-Api-Key): catraca-parceiro-demo`). Formato: uma linha por credencial, com a senha ou a chave como última palavra da linha, sem texto depois (nem parêntese nem ponto final); crases em volta do valor, espaços e CR no fim da linha são tolerados, e a primeira linha da seção que contém `chave` é a da chave de parceiro. O contrato lê a senha e a chave dali e faz o login com elas. Outras seções (mapa dos artefatos, PRs) são acrescentadas ao longo da entrega.

## AGENTS.md

Na raiz: comandos, regras do projeto, mapa dos artefatos e protocolo de avaliação. `CLAUDE.md` contém só `@AGENTS.md`.

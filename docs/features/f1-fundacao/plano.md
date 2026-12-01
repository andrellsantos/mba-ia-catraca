# Plano F1: Fundação e contas

Entrega direta na main (wave W1). Cada etapa termina com a verificação indicada.

1. **Ambiente de pé.** `compose.yaml` (`db` com volume nomeado e healthcheck, `app` com porta `${CATRACA_PORT:-4310}:3000` e healthcheck em `/health`), `app/Dockerfile`, `package.json` com `package-lock.json`, `schema.sql` com `users`, `seed.js` e `server.js` (migra, semeia, escuta).
   Verificação: `docker compose up -d --build --wait` retorna 0; `GET /health` responde `ok`; num banco novo a tabela `users` tem as 3 contas; derrubar e subir de novo retorna 0, com `seed ok` uma vez e nenhum `seed falhou` nos logs; depois de derrubar, nenhum container do projeto e nenhuma porta respondendo.
2. **Contas e guardas.** `auth.js` (scrypt, sessão, `requireOrganizer`, `requireParticipant`), `views.js` (layout, `esc()`), rotas `/signup`, `/login`, `/logout`, `/` e a página mínima `GET /org` (200 sem dados, atrás de `requireOrganizer`).
   Verificação: com `curl` e cookie jar, as três contas da seed entram; cadastro com `role=organizer` cria participante; `GET /org` responde 302 ao visitante, 403 ao participante e 200 aos organizadores; login errado responde 422.
3. **Gates, testes e README.** `compose.test.yaml`, `scripts/gates.sh`, `scripts/check-artifacts.mjs`, testes `f1-*`, `README.md` inicial. Na seção `## Credenciais`, uma linha por credencial com a senha ou a chave como última palavra da linha; a linha da chave de parceiro contém `chave` e termina com o valor (o contrato de F1 e o de F4 leem os valores assim).
   Verificação: `bash scripts/gates.sh` (com `--no-log-prefix` no `up`) sai com 0, imprime `# pass` com pelo menos 4 testes e `# fail 0`, e não deixa container do projeto `catraca-gates`; as guardas do `check-artifacts.mjs` falham quando o `compose.yaml` ganha `GATEWAY_DELAY_SCALE` ou quando uma aresta do PRD fica sem critério cross-feature.
4. **Avaliação.** Com tudo commitado, o avaliador (contexto novo, só o contrato e o SHA) exercita cada item de `contrato.md` e grava um relatório novo em `relatorios/`; se aprovado integralmente, `docs/estado.json` marca F1 como concluída apontando para esse relatório.

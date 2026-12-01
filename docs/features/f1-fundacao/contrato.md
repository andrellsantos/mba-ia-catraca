# Contrato F1: Fundação e contas

O avaliador executa cada item na ordem, na raiz de um checkout limpo do commit avaliado. Cada item é autossuficiente: começa com `. docs/features/lib.sh` e não depende de funções nem de variáveis de chamadas anteriores, então pode rodar numa chamada de shell nova. A ordem continua importando só para o estado do produto (de pé ou derrubado) e para os dados já criados. Cada item é aprovado só se o resultado observado bate com o esperado.

## Pré-requisitos

- Docker com Compose v2, Git, Node 22, `curl` e Bash no ambiente; nenhum arquivo `.env` e nenhuma variável de ambiente do produto definida.
- `docs/features/lib.sh` (versionado) é a biblioteca do contrato, carregada com `source` por todos os itens, também os de F2 a F5. Ela fornece as variáveis `WEB` (URL do produto), `PROJ` (projeto compose), `J` (diretório de trabalho em `/tmp/catraca-aval-<pasta>`), `TAG`, `NEXT`, `NEXT2` e `PAST`, e as funções `fresh`, `login`, `logins`, `mkevent`, `edev`, `q` (consulta SQL), `keep`, `day`, `brt` e `br`. O estado entre itens fica em arquivos de `$J` (cookies, ids de evento, portas), não no shell.
- Padrões: `WEB=http://localhost:4310` e `PROJ=catraca`. Para avaliar em outra porta ou projeto (por exemplo `CATRACA_PORT=4319 COMPOSE_PROJECT_NAME=catraca-aval`), exporte as duas variáveis na chamada do F1-C01: `fresh` as grava em `$J/env` e os itens seguintes as leem sozinhos. Os resultados esperados abaixo usam `$WEB`, que vale `http://localhost:4310` nos padrões.
- Contas da seed (senha `catraca123`): `org.a@catraca.test` (organizador A), `org.b@catraca.test` (organizador B), `participante@catraca.test` (participante). Chave de parceiro: `catraca-parceiro-demo` (variável `PARTNER_API_KEY`). No README, seção `## Credenciais`: uma linha por credencial, com a senha ou a chave como última palavra da linha; a linha da chave contém a palavra `chave` e termina com o valor (F1-C09 e o contrato de F4 leem os valores assim).
- Comando de subida do produto: `docker compose up -d --build --wait`.

## Itens

| Item | Comando ou efeito observável | Resultado esperado |
|---|---|---|
| F1-C01 | `. docs/features/lib.sh; fresh; docker compose down -v --remove-orphans; docker compose up -d --build --wait; echo $?; curl -s -w ' %{http_code}\n' $WEB/health; q "select count(*) from users"; logins` | `0`, depois `ok 200`; `3` (a seed carregou num banco criado agora, pois o volume foi apagado antes); três linhas `302` (as três contas entram). Nenhum outro passo foi dado antes (sem `.env`, sem `npm install`). |
| F1-C02 | `. docs/features/lib.sh; docker compose down; docker compose up -d --build --wait; echo $?; docker compose logs app > $J/app.log; grep -c 'seed falhou' $J/app.log; grep -c 'seed ok' $J/app.log; q "select count(*) from users"; logins` | `0`; `0` ocorrências de `seed falhou`; `1` ocorrência de `seed ok` (a seed rodou uma vez neste boot, sobre o volume já populado); `3` usuários (sem duplicar); três linhas `302` (as credenciais continuam válidas). |
| F1-C03 | `. docs/features/lib.sh; docker compose down; docker ps -q --filter label=com.docker.compose.project=$PROJ > $J/ps.txt; wc -l < $J/ps.txt; curl -s -m 2 $WEB/health; echo $?` | `0` container do projeto; o `curl` não imprime corpo e o código de saída é diferente de `0`. |
| F1-C04 | `. docs/features/lib.sh; docker compose up -d --build --wait; bash scripts/gates.sh > $J/gates.log 2>&1; echo $?; grep -E '^# pass' $J/gates.log; grep -E '^# fail' $J/gates.log; docker ps -aq --filter label=com.docker.compose.project=catraca-gates > $J/g.txt; wc -l < $J/g.txt` | `0`; `# pass N` com N maior ou igual a 4 e `# fail 0` (os gates rodam com `--no-log-prefix`, então as linhas começam em `# `); `0` containers do projeto `catraca-gates` depois dos gates (o nome desse projeto é fixo, independe de `COMPOSE_PROJECT_NAME`). |
| F1-C05 | `. docs/features/lib.sh; docker compose exec -T app printenv > $J/env.txt; tr A-Z a-z < $J/env.txt > $J/env.lc; grep -c -e stripe -e mercado -e pagar -e payment -e card $J/env.lc; git grep -ni -e sk_live -e stripe -e mercadopago -e pagar.me -- app compose.yaml compose.test.yaml scripts; git grep -n -e env_file -e '[.]env' -- compose.yaml; grep -c GATEWAY_DELAY_SCALE compose.yaml; test ! -e .env && echo sem-env` | `0`; os dois `git grep` sem saída (o primeiro só no código e na configuração); `0`; `sem-env`. O produto sobe e funciona no modo simulado sem nenhuma chave de pagamento. |
| F1-C06 | `for c in 'docker compose up -d --build --wait' 'docker compose down' 'bash scripts/gates.sh'; do if ! grep -qF "$c" AGENTS.md; then echo FALTA "$c"; fi; done; for s in 'Comandos' 'Regras do projeto' 'Mapa dos artefatos' 'Protocolo de avaliação'; do if ! grep -q "^## $s" AGENTS.md; then echo FALTA $s; fi; done; for p in docs/prd.md docs/estado.json docs/features/f1-fundacao docs/features/f5-operacao; do if ! grep -qF "$p" AGENTS.md; then echo FALTA $p; fi; done; cat CLAUDE.md` | Nenhuma linha `FALTA`; `CLAUDE.md` contém `@AGENTS.md`. |
| F1-C07 | `. docs/features/lib.sh; N=nova$RANDOM$RANDOM; curl -s -c $J/n.jar -o /dev/null -w '%{http_code}\n' --data-urlencode "name=Nova $N" --data-urlencode "email=$N@example.com" -d 'password=x12345&role=organizer' $WEB/signup; curl -s -b $J/n.jar -o /dev/null -w '%{http_code}\n' $WEB/org; q "select role from users where email='$N@example.com'"; curl -s -b $J/n.jar -c $J/n.jar -o /dev/null -X POST $WEB/logout; curl -s -b $J/n.jar -o /dev/null -w '%{http_code}\n' $WEB/org; login n2 $N@example.com x12345` | `302`; `403` (a conta nova não é organizadora, mesmo com `role=organizer` no formulário); `participant`; depois do logout `/org` responde `302`; o login da conta nova responde `302`. O item pode ser repetido: cada execução usa um e-mail novo. |
| F1-C08 | `. docs/features/lib.sh; logins > /dev/null; curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' $WEB/org; curl -s -b $J/p.jar -o $J/p.html -w '%{http_code}\n' $WEB/org; tr A-Z a-z < $J/p.html > $J/p.lc; grep -c -e 'org[.]a@' -e 'org[.]b@' -e '<table' $J/p.lc; curl -s -b $J/a.jar -o /dev/null -w '%{http_code}\n' $WEB/org; curl -s -b $J/b.jar -o /dev/null -w '%{http_code}\n' $WEB/org` | `302 $WEB/login` para o visitante; `403` para o participante e `0` ocorrências de dados na página recusada; `200` para A; `200` para B. |
| F1-C09 | `. docs/features/lib.sh; S=$(awk '{sub(/\r$/,"")} /^## /{p=($0=="## Credenciais")} p' README.md); w() { sed 's/[[:space:]]*$//; s/.*[[:space:]]//; s/`//g'; }; for u in org.a@catraca.test org.b@catraca.test participante@catraca.test; do l=$(grep -m1 -F "$u" <<<"$S"); p=$(w <<<"$l"); if [ -z "$l" ]; then echo FALTA $u; fi; login "r$u" $u "$p"; done; K=$(docker compose exec -T app printenv PARTNER_API_KEY); K=${K//$'\r'/}; echo $K; l=$(grep -m1 -i 'chave' <<<"$S"); if ! { [ -n "$K" ] && [ "$(w <<<"$l")" = "$K" ]; }; then echo FALTA chave; fi; for s in 'Como rodar' 'Endereços' 'Credenciais'; do if ! grep -q "^## $s" README.md; then echo FALTA $s; fi; done; grep -c 'http://localhost:4310' README.md` | Nenhum `FALTA`; três linhas `302` (a senha de cada conta é lida da linha da conta na seção `## Credenciais` do README, a última palavra da linha, sem crases nem espaços ou CR no fim, e a conta entra com ela); a chave impressa é `catraca-parceiro-demo` e é a última palavra da primeira linha da seção `## Credenciais` que contém `chave`; o README cita o endereço padrão `http://localhost:4310` pelo menos uma vez. |

## Mapeamento

| Critério | Itens |
|---|---|
| F1-AC01 | F1-C01 |
| F1-AC02 | F1-C02 |
| F1-AC03 | F1-C03 |
| F1-AC04 | F1-C04 |
| F1-AC05 | F1-C05 |
| F1-AC06 | F1-C06 |
| F1-AC07 | F1-C07 |
| F1-AC08 | F1-C08 |
| F1-AC09 | F1-C09, F1-C02 |

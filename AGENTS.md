# AGENTS.md

Catraca: venda de ingressos com vitrine pública, área do organizador e API de parceiros. Este arquivo é a porta de entrada dos agentes. `CLAUDE.md` só aponta para ele.

## Comandos

Na raiz do repositório, com Docker (Compose v2), Git, Node 22, `curl` e Bash. Não há `.env` nem `npm install` no host.

| Para | Comando |
|---|---|
| Subir tudo, com a seed carregada | `docker compose up -d --build --wait` |
| Derrubar tudo que a subida iniciou | `docker compose down` |
| Rodar os gates (conferência dos artefatos + testes automatizados) | `bash scripts/gates.sh` |

- O produto responde em `http://localhost:4310` (web e API na mesma origem). Credenciais da seed e chave de parceiro: seção `## Credenciais` do `README.md`.
- `docker compose down` não apaga o volume do banco; a seed é idempotente. Para começar de um banco vazio: `docker compose down -v`.
- Os gates sobem um projeto compose próprio e fixo, `catraca-gates`, sem porta publicada, e o derrubam ao terminar (passando ou falhando). Não dependem do produto de pé.
- Worktree ou avaliação ao lado de outra instância: exporte `CATRACA_PORT` (porta do host, padrão `4310`) e `COMPOSE_PROJECT_NAME` (padrão `catraca`) antes dos comandos acima, por exemplo `CATRACA_PORT=4319 COMPOSE_PROJECT_NAME=catraca-aval`. Cada worktree usa um par diferente.
- `GATEWAY_DELAY_SCALE` (atrasos do gateway reduzidos) existe só no `compose.test.yaml`. O `compose.yaml` não o define; o modo padrão tem os atrasos reais.

## Regras do projeto

- **Relatórios de avaliação são imutáveis.** Cada avaliação gera um arquivo novo em `docs/features/<feature>/relatorios/`; nunca se edita nem se apaga um relatório já commitado. Item reprovado: corrige-se o código e roda-se uma nova avaliação, que gera outro arquivo. Cada relatório vai num commit só dele, de modo que `git log -- <relatório>` mostre uma linha.
- **Quem implementa não avalia.** A avaliação de uma feature é feita pelo subagente `avaliador` (`.claude/agents/avaliador.md`), em contexto novo, que recebe só o caminho do contrato e o SHA do commit. O implementador não escreve relatório nem veredito.
- **Gateway de pagamento real é proibido.** O gateway é sempre o simulado. Não coloque chave, SDK nem URL de provedor de pagamento no repositório.
- **O contrato fixo da API de parceiros não muda.** Endpoints, corpos, códigos de status e a ordem de validação estão no PRD e em `docs/features/f4-api-parceiros/contrato.md`.
- **Não reescreva o histórico das branches da wave paralela.** Sem `rebase`, `commit --amend`, `push --force` nem `reset` que descarte ou mova commit já publicado, em branch de feature já publicada; conflito se resolve com `git merge main` na branch. Os PRs são integrados com merge commit.
- **Arquivos de texto terminam linha em LF** (`.gitattributes`). Scripts `.sh` com CRLF quebram nos containers Linux.
- **Sem segredo no repositório.** A chave de parceiro e a senha da seed são valores de demonstração e ficam no `compose.yaml`, na seed e no README; nada além disso vai para o repositório.
- **Mensagens de commit** seguem Conventional Commits em português: `tipo(escopo opcional): descrição curta`, sem coautor nem atribuição de ferramenta.
- **Estado.** Quando uma avaliação aprova todos os itens, `docs/estado.json` marca a feature como `concluida` e aponta para o relatório mais recente, em commit separado do relatório. Em branch de wave paralela, cada branch altera só o objeto da sua feature.

## Mapa dos artefatos

| Artefato | Caminho | O que é |
|---|---|---|
| PRD | `docs/prd.md` | Features, grafo de dependências, waves, critérios de aceite (`F2-AC03`, cross-feature `XF-01`) e fora de escopo |
| Estado | `docs/estado.json` | Status e relatório mais recente de cada feature |
| Fluxo final | `docs/fluxo-final.md` | Registro do fluxo do avaliador executado num clone limpo, com os itens de pós-integração |
| F1 Fundação e contas | `docs/features/f1-fundacao/` | `spec.md`, `plano.md`, `contrato.md`, `relatorios/` |
| F2 Eventos e vitrine | `docs/features/f2-eventos/` | idem |
| F3 Compra e gateway | `docs/features/f3-compra/` | idem |
| F4 API de parceiros | `docs/features/f4-api-parceiros/` | idem |
| F5 Operação do evento | `docs/features/f5-operacao/` | idem |
| Biblioteca dos contratos | `docs/features/lib.sh` | Funções e variáveis (`WEB`, `login`, `mkevent`, `buy`, `api`, ...) que os itens dos contratos carregam com `source` |
| Avaliador | `.claude/agents/avaliador.md` | Definição do subagente que avalia uma feature |
| Gates | `scripts/gates.sh`, `scripts/check-artifacts.mjs`, `compose.test.yaml` | Conferência dos artefatos no host e testes automatizados em container |
| README | `README.md` | Como rodar, endereços, credenciais, decisões e mapa de entrega |
| Código do produto | `app/` | Servidor Express, schema, seed e testes (`app/test/`) |

Cada feature tem `spec.md` (decisões técnicas), `plano.md` (etapas) e `contrato.md` (o que o avaliador exercita). O contrato tem `## Pré-requisitos`, `## Itens` (`F2-C04`: comando e resultado esperado), `## Mapeamento` (cada critério do PRD ligado a itens) e, em F4 e F5, `## Verificação pós-integração` (itens `F4-Pnn` e `F5-Pnn`, que dependem das duas features juntas).

Ordem das waves: W1 F1, W2 F2, W3 F3, depois F4 e F5 em paralelo (uma branch por feature, integradas por PR).

## Protocolo de avaliação

1. Commit-se tudo da feature e anota-se o SHA (`git rev-parse HEAD`).
2. Invoca-se o subagente `avaliador` com **só** o caminho do contrato e o SHA. Ele cria uma worktree do SHA, sobe o produto numa porta e num projeto compose próprios, executa cada item do contrato com `docs/features/lib.sh` e grava um relatório novo.
3. O relatório vai num commit só dele (na branch em que a feature foi avaliada), com a mensagem `docs(relatorios): avaliar <F> em <sha7>` (por exemplo `docs(relatorios): avaliar F1 em 3fa9c21`). Se houve item reprovado, não se edita o relatório: corrige-se e avalia-se de novo.
4. Se todos os itens foram aprovados, atualiza-se `docs/estado.json` em commit separado.

Itens de `## Verificação pós-integração`: o avaliador só os executa quando o SHA é a ponta de `main` (as duas features já integradas). Em branch, ou num commit que não é a ponta de `main`, o relatório os lista como não executados.

Arquivo do relatório: `docs/features/<feature>/relatorios/AAAA-MM-DDTHHMM-<sha7>.md` (data e hora da avaliação no fuso -03:00, o mesmo do cabeçalho; `sha7` = 7 primeiros caracteres do SHA avaliado).

Formato:

```
# Relatório de avaliação: <Fn> <nome>

- Data: <AAAA-MM-DDTHH:MM:SS-03:00>
- Commit avaliado: <SHA completo>
- Ferramenta: <ferramenta e versão, ex.: Claude Code 2.1.x>
- Modelo: <identificador do modelo>
- Contrato: <caminho do contrato>
- Isolamento: <como o avaliador ficou separado do implementador: subagente novo, contexto vazio, entrada = contrato + SHA, worktree do SHA>
- Resultado: <APROVADO se todos os itens aprovados; REPROVADO se algum reprovado>

## Vereditos

| Item | Veredito | Evidência |
|---|---|---|
| F1-C01 | APROVADO | resumo do que foi observado, com os valores |

## Saídas

### F1-C01

(bloco de código com o comando executado e a saída colada)

## Itens não executados

(só em branch: os itens `Pnn` de `## Verificação pós-integração`, com o motivo)
```

- Veredito é `APROVADO` ou `REPROVADO`, um por item `Fx-Cnn` do contrato (e, na ponta de `main`, também por item `Fx-Pnn`); item que não pôde ser executado é `REPROVADO`, com o motivo.
- Evidência é saída de comando ou resposta HTTP colada em bloco, com os números reais observados (status, tempos, contagens). A coluna `Evidência` da tabela resume os valores; a saída completa fica na seção `## Saídas`.
- A palavra `REPROVADO` só aparece no relatório como veredito de item ou em `Resultado`; um relatório todo aprovado não a contém. As linhas que começam com `- Data:`, `- Commit avaliado:`, `- Ferramenta:`, `- Modelo:` e `- Isolamento:` aparecem uma vez cada.

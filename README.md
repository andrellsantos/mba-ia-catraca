# Catraca

Venda de ingressos para eventos pequenos: vitrine pública, área do organizador e API de parceiros. O gateway de pagamento é sempre o simulado; não há chave real em lugar nenhum.

## Como rodar

Pré-requisitos: Docker (com Compose v2), Git e Node LTS (o Node só roda a conferência dos artefatos dos gates), mais `curl` e Bash. Não há `.env` nem `npm install` no host.

Na raiz do repositório:

| Para | Comando |
|---|---|
| Subir tudo, com a seed carregada | `docker compose up -d --build --wait` |
| Derrubar tudo que a subida iniciou | `docker compose down` |
| Rodar os gates (conferência dos artefatos e testes automatizados) | `bash scripts/gates.sh` |

- `docker compose down` não apaga o volume do banco; a seed é idempotente, então subir de novo funciona. Para começar de um banco vazio: `docker compose down -v`.
- Os gates sobem um projeto compose próprio (`catraca-gates`), sem porta publicada, e o derrubam ao terminar, passando ou falhando. Não dependem do produto estar de pé.
- Para subir uma segunda cópia ao lado (outra worktree), exporte `CATRACA_PORT` e `COMPOSE_PROJECT_NAME` antes dos comandos acima.

## Endereços

- Produto (`$WEB`): `http://localhost:4310`
- API de parceiros (`$API`): `http://localhost:4310/api/partner` (mesma origem do produto). A API de parceiros só existe a partir da feature F4 (API de parceiros); antes disso o endereço não responde.

## Credenciais

A seed cria estas contas, e os mesmos valores são o padrão do `compose.yaml`.

- Organizador A: `org.a@catraca.test`, senha `catraca123`
- Organizador B: `org.b@catraca.test`, senha `catraca123`
- Participante: `participante@catraca.test`, senha `catraca123`
- Chave de parceiro (cabeçalho `X-Api-Key`): `catraca-parceiro-demo`

## Mapa dos artefatos

| Artefato | Caminho |
|---|---|
| PRD (features, grafo, waves, critérios de aceite) | `docs/prd.md` |
| Estado das features e relatório mais recente de cada uma | `docs/estado.json` |
| F1 Fundação e contas | `docs/features/f1-fundacao/` |
| F2 Eventos e vitrine | `docs/features/f2-eventos/` |
| F3 Compra e gateway | `docs/features/f3-compra/` |
| F4 API de parceiros | `docs/features/f4-api-parceiros/` |
| F5 Operação do evento | `docs/features/f5-operacao/` |
| Entrada dos agentes | `AGENTS.md` (`CLAUDE.md` aponta para ele) |
| Avaliador | `.claude/agents/avaliador.md` |
| Gates | `scripts/gates.sh`, `scripts/check-artifacts.mjs`, `compose.test.yaml` |
| Código do produto e testes | `app/` |

Cada pasta de feature tem `spec.md`, `plano.md`, `contrato.md` e `relatorios/` (um arquivo por avaliação, nunca editado depois de commitado).

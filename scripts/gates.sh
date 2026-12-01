#!/usr/bin/env bash
# Gates: confere os artefatos no host e roda os testes automatizados em container.
# Projeto compose fixo (catraca-gates), sem porta publicada, derrubado ao terminar.
set -eu
cd "$(dirname "$0")/.."

node scripts/check-artifacts.mjs

trap 'docker compose -p catraca-gates -f compose.test.yaml down -v --remove-orphans' EXIT
# --no-log-prefix: sem ele cada linha ganha "<servico>-1  | " e o resumo "# pass" não começa a linha.
docker compose -p catraca-gates -f compose.test.yaml up --build --abort-on-container-exit --exit-code-from tests --no-log-prefix

# Plano F3: Compra e gateway

Entrega direta na main (wave W3), depois de F2 concluída. Cada etapa termina com a verificação indicada.

1. **Compra pela vitrine com reserva atômica de vaga.** Tabela `tickets`, `purchases.js` com `purchase()` e `availableSeats()` (transação com `FOR UPDATE` no evento), rota `POST /events/:id/purchase`, vagas e "Ingressos esgotados" na página do evento e na vitrine (uma linha de HTML por evento, com nome e vagas ou o aviso de esgotado), `GET /me/tickets`; testes de cartão inválido, ocupação e compra repetida.
   Verificação: cartão `123` responde 422 e a contagem de ingressos não muda; compra válida responde 302 e o ingresso aparece em "Meus ingressos" como pendente com um código de 8 caracteres; evento de lotação 1 já ocupado mostra "Ingressos esgotados" e a nova compra responde 409.
2. **Gateway simulado assíncrono.** `decide()` com as faixas dos cinco casos, faixa rápida de 2000 a 4000 ms e lenta de 32000 a 38000 ms, laço de 100 ms com uma única instrução `UPDATE`, `GATEWAY_DELAY_SCALE` só no `compose.test.yaml`.
   Verificação: no modo padrão, compra com final 0001 aparece confirmada em até 5 s (pior caso estimado de cerca de 4,35 s); compra com final 0004 continua pendente aos 25 s e aparece recusada antes de 40 s (pior caso estimado de cerca de 38,35 s), com a vaga devolvida; `grep -c GATEWAY_DELAY_SCALE compose.yaml` imprime 0.
3. **Regras de lotação e preço (R03) e prova de concorrência.** Edição de lotação com a mesma trava e contagem de ocupadas; teste de rajada com 5 rodadas de 30 compras simultâneas para lotação 5.
   Verificação: com 2 ocupadas, lotação 1 responde 422 e lotação 3 responde 302; `bash scripts/gates.sh` lista as 5 rodadas `ok` e sai com 0; três execuções seguidas dos gates saem com 0.
4. **Avaliação.** Com tudo commitado, o avaliador (contexto novo, só o contrato e o SHA) exercita cada item de `contrato.md`, cronometra a confirmação do cartão 0001 e grava um relatório novo em `relatorios/`; se aprovado integralmente, `docs/estado.json` marca F3 como concluída apontando para esse relatório.

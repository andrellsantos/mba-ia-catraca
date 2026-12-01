# Plano F5: Operação do evento

Entrega em branch própria (`feat/f5-operacao`, wave W4) com pull request para a main, em paralelo com F4, depois de F1, F2 e F3 na main. Cada etapa termina com a verificação indicada. Todas as verificações da branch usam compras pela vitrine (F4 não existe nela).

1. **Check-in (R10).** `POST /org/events/:id/checkin` com a transação travada no evento, a ordem das cinco mensagens e a normalização do código; formulário e elemento `checkin-resultado` na página de gestão.
   Verificação: código inexistente e de outro evento respondem `Ingresso inválido para este evento`; recusado e pendente respondem `Ingresso não confirmado`; confirmado responde `Entrada liberada` e depois `Ingresso já utilizado`; o código em minúsculas e com espaços nas pontas é aceito.
2. **Painel (R12).** As seis métricas na página de gestão, com a consulta única e a receita em reais.
   Verificação: o cenário de dois ingressos a R$ 100,00 e um a R$ 150,00 mostra `Receita: R$ 350,00`; cada número bate com a contagem feita no banco.
3. **Cancelamento (R11).** `POST /org/events/:id/cancel` síncrono com a transação do evento; página de gestão de evento cancelado sem edição, publicação nem cancelamento; confirmação de que edição e publicação de cancelado respondem `409`.
   Verificação: com um ingresso confirmado e um pendente (cartão 0003), logo após o cancelamento "Meus ingressos" mostra `estornado` e `cancelado`, e depois de passar o instante da resposta do gateway continua assim; o painel do evento cancelado mostra `Vagas disponíveis: 0` e `Receita: R$ 0,00`.
4. **Acesso e testes.** Posse em cada rota; testes dos quatro `describe` (inclusive a corrida entre cancelamento e gateway, com `GATEWAY_DELAY_SCALE=0.05`).
   Verificação: outro organizador recebe `404`, participante `403` e visitante `302` nas três ações; `bash scripts/gates.sh` sai com 0 listando os testes `F5`; três execuções seguidas dos gates saem com 0.
5. **Avaliação.** Com tudo commitado na branch, o avaliador (contexto novo, só o contrato e o SHA) exercita cada item `F5-C` de `contrato.md` e grava um relatório novo em `relatorios/`, que lista os itens de `## Verificação pós-integração` como não executados na branch. Os itens `F5-P` são executados na main depois que as duas features entram. Se aprovada, marcar F5 em `docs/estado.json` apontando para o relatório; o arquivo é compartilhado com F4, cada branch altera só a linha da sua feature e o conflito é resolvido no merge do segundo pull request.

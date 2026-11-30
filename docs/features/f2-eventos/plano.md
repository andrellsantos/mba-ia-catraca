# Plano F2: Eventos do organizador e vitrine

Entrega direta na main (wave W2), depois de F1 concluída. Cada etapa termina com a verificação indicada.

1. **Eventos: criar, editar e publicar (R01).** Tabela `events` no `schema.sql`, `events.js` com a validação de dinheiro e data (fuso `-03:00`), rotas `POST /org/events`, `POST /org/events/:id`, `POST /org/events/:id/publish` e a página de gestão `GET /org/events/:id`; testes de validação.
   Verificação: com o organizador A logado, criar com a data de ontem responde 422; com data do mês seguinte responde 302 para `/org/events/evt_...`; lotação 0, preço 0 e campo faltando respondem 422; o evento nasce em rascunho.
2. **Vitrine e posse (R02, R13).** `GET /` e `GET /events/:id` só com eventos publicados; `GET /org` só com os eventos do dono; consulta por `id` e `owner_id` em toda rota de gestão.
   Verificação: antes de publicar o nome do evento não aparece na vitrine e depois aparece; o organizador B recebe 404 sem dados na URL de A e não o vê na lista; participante recebe 403 e visitante 302; `bash scripts/gates.sh` sai com 0 listando os testes `F2`.
3. **Avaliação.** Com tudo commitado, o avaliador (contexto novo, só o contrato e o SHA) exercita cada item de `contrato.md` e grava um relatório novo em `relatorios/`; se aprovado integralmente, `docs/estado.json` marca F2 como concluída apontando para esse relatório.

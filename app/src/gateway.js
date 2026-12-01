const crypto = require('node:crypto');
const pool = require('./db');

const FAST = [2000, 4000];
const SLOW = [32000, 38000];
const TICK_MS = 100;
// Final do cartão -> resultado e faixa de atraso (ms); qualquer outro final recusa na faixa rápida.
const BY_LAST4 = {
  '0001': ['approved', FAST],
  '0002': ['declined', FAST],
  '0003': ['approved', SLOW],
  '0004': ['declined', SLOW],
};

// Gateway simulado: o resultado e o instante da resposta são decididos na compra e gravados no ingresso.
function decide(cardNumber) {
  const [result, [min, max]] = BY_LAST4[cardNumber.slice(-4)] ?? ['declined', FAST];
  const scale = Number(process.env.GATEWAY_DELAY_SCALE) || 1;
  return { result, delayMs: Math.round(crypto.randomInt(min, max + 1) * scale) };
}

// Aplica de uma vez todas as respostas vencidas. `status = 'pending'` torna inofensiva a resposta que chega
// depois de o ingresso ter sido cancelado ou estornado: essa linha nem entra no UPDATE.
// As linhas são travadas em ordem de id, a mesma do cancelamento de evento: ordens opostas gerariam deadlock.
async function settleDue() {
  await pool.query(
    `WITH due AS (
       SELECT id FROM tickets WHERE status = 'pending' AND gateway_due_at <= now() ORDER BY id FOR UPDATE
     )
     UPDATE tickets
        SET status = CASE gateway_result WHEN 'approved' THEN 'confirmed' ELSE 'declined' END
       FROM due
      WHERE tickets.id = due.id AND tickets.status = 'pending'`,
  );
}

// Laço de 100 ms que lê o prazo do banco (nada fica na memória do processo, então um reinício não perde ingressos).
// Só o server.js o inicia; quem apenas faz `require` dos módulos (os testes) não ganha laço nenhum.
// Devolve a função que o para.
function startGatewayLoop() {
  let running = false; // um tique lento não empilha outro por cima
  let failing = false; // loga a queda uma vez, não a cada 100 ms
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await settleDue();
      if (failing) console.log('gateway: laço voltou a falar com o banco');
      failing = false;
    } catch (err) {
      if (!failing) console.error(`gateway: laço falhou, tenta de novo no próximo tique: ${err.message}`);
      failing = true;
    } finally {
      running = false;
    }
  }, TICK_MS);
  return () => clearInterval(timer);
}

module.exports = { decide, settleDue, startGatewayLoop };

const crypto = require('node:crypto');

const FAST = [2000, 4000];
const SLOW = [32000, 38000];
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

module.exports = { decide };

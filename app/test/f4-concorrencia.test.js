const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/db');
const { world } = require('../support/http');

// Os arquivos de teste rodam em paralelo no mesmo banco: tudo é filtrado pelos eventos criados aqui.
const TAG = `f4c-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const { newEvent } = world(TAG);
const KEY = process.env.PARTNER_API_KEY ?? 'catraca-parceiro-demo';
const LOTACAO = 5;
const COMPRADORES = 30;

after(() => pool.end());

async function comprar(eventId, i) {
  const res = await fetch(`${process.env.BASE_URL}/api/partner/events/${eventId}/purchases`, {
    method: 'POST',
    headers: { 'x-api-key': KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ buyerEmail: `r${i}-${TAG}@example.com`, cardNumber: '4000000000000003' }),
    signal: AbortSignal.timeout(20000),
  });
  return { status: res.status, body: await res.text() };
}

describe('F4 rajada pela API', () => {
  for (let rodada = 1; rodada <= 2; rodada++) {
    test(`rajada pela API: rodada ${rodada} de 2`, async () => {
      const ev = await newEvent({ capacity: LOTACAO });
      const respostas = await Promise.all(Array.from({ length: COMPRADORES }, (_, i) => comprar(ev.id, i)));

      const aceitas = respostas.filter((r) => r.status === 202);
      const esgotadas = respostas.filter((r) => r.status === 409 && r.body === '{"error":"sold_out"}');
      assert.equal(aceitas.length, LOTACAO);
      assert.equal(esgotadas.length, COMPRADORES - LOTACAO);
      assert.equal(aceitas.length + esgotadas.length, COMPRADORES, 'nenhum outro status, nenhum 500');

      const { rows } = await pool.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE status IN ('pending', 'confirmed'))::int AS ocupadas FROM tickets WHERE event_id = $1", [ev.id]);
      assert.deepEqual(rows[0], { n: LOTACAO, ocupadas: LOTACAO });
    });
  }
});

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/db');
const { world, buy } = require('../support/http');

// Os arquivos de teste rodam em paralelo no mesmo banco: tudo é filtrado pelos eventos e contas criados aqui.
const TAG = `f3c-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const { newParticipant, newEvent } = world(TAG);
const LOTACAO = 5;
const COMPRADORES = 30;

after(() => pool.end());

describe('F3 rajada de compras', () => {
  let participantes;
  before(async () => {
    participantes = await Promise.all(Array.from({ length: COMPRADORES }, newParticipant));
  });

  for (let rodada = 1; rodada <= 5; rodada++) {
    test(`rajada: rodada ${rodada} de 5`, async () => {
      const ev = await newEvent({ capacity: LOTACAO });
      // A mesma rota da vitrine, 30 participantes distintos ao mesmo tempo.
      const respostas = await Promise.all(participantes.map((http) => buy(http, ev.id, '4000000000000003')));

      const sucessos = respostas.filter((r) => r.status === 302 && r.location === '/me/tickets');
      const esgotados = respostas.filter((r) => r.status === 409 && r.body.includes('Ingressos esgotados'));
      assert.equal(sucessos.length, LOTACAO);
      assert.equal(esgotados.length, COMPRADORES - LOTACAO);
      assert.equal(sucessos.length + esgotados.length, COMPRADORES, 'nenhum outro status');

      const { rows } = await pool.query('SELECT count(*)::int AS n, count(DISTINCT user_id)::int AS compradores FROM tickets WHERE event_id = $1', [ev.id]);
      assert.deepEqual(rows[0], { n: LOTACAO, compradores: LOTACAO });
    });
  }
});

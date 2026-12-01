const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/db');
const { toInputDate } = require('../src/views');
const { world, buy } = require('../support/http');

const TAG = `f3r-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const { newParticipant, newEvent } = world(TAG);
const MSG = (n) => `A lotação não pode ficar abaixo das vagas ocupadas (${n}).`;

after(() => pool.end());

// Reenvia o formulário de edição do evento com os campos alterados.
const edit = (ev, over) =>
  ev.a(`/org/events/${ev.id}`, {
    method: 'POST',
    form: { name: ev.name, venue: ev.venue, capacity: '3', price: '100,00', startsAt: toInputDate(new Date(Date.now() + 40 * 864e5)), ...over },
  });
const capacity = async (id) => (await pool.query('SELECT capacity FROM events WHERE id = $1', [id])).rows[0].capacity;
// Mantém os ingressos do evento pendentes durante o teste, qualquer que seja a velocidade do gateway.
const hold = (id) => pool.query("UPDATE tickets SET gateway_due_at = now() + interval '1 day' WHERE event_id = $1", [id]);

describe('F3 regras de lotação e preço', () => {
  test('reduzir a lotação abaixo das vagas ocupadas é rejeitado; igual e maior são aceitos', async () => {
    const ev = await newEvent({ capacity: 4 });
    for (let i = 0; i < 2; i++) assert.equal((await buy(await newParticipant(), ev.id, '4000000000000003')).status, 302);
    await hold(ev.id);

    const baixo = await edit(ev, { capacity: '1' });
    assert.equal(baixo.status, 422);
    assert.ok(baixo.body.includes(MSG(2)));
    assert.equal(await capacity(ev.id), 4);

    assert.equal((await edit(ev, { capacity: '2' })).status, 302);
    assert.equal(await capacity(ev.id), 2);
    assert.equal((await edit(ev, { capacity: '6' })).status, 302);
    assert.equal(await capacity(ev.id), 6);
  });

  test('ingresso recusado não conta como vaga ocupada na edição', async () => {
    const ev = await newEvent({ capacity: 2 });
    for (let i = 0; i < 2; i++) assert.equal((await buy(await newParticipant(), ev.id, '4000000000000003')).status, 302);
    await hold(ev.id);
    assert.equal((await edit(ev, { capacity: '1' })).status, 422);

    await pool.query("UPDATE tickets SET status = 'declined' WHERE id = (SELECT id FROM tickets WHERE event_id = $1 ORDER BY created_at LIMIT 1)", [ev.id]);
    assert.equal((await edit(ev, { capacity: '1' })).status, 302);
    assert.equal(await capacity(ev.id), 1);
  });

  test('edições de lotação e compras ao mesmo tempo: a lotação nunca fica abaixo das vagas ocupadas', async () => {
    // Sem a trava de evento na edição, o invariante quebra em parte dos eventos (não em todos): por isso repete-se em vários eventos.
    const ps = await Promise.all(Array.from({ length: 12 }, newParticipant));
    const violacoes = [];
    for (let i = 0; i < 15; i++) {
      const ev = await newEvent({ capacity: 12 });
      // Seis edições (lotação 9 a 4) e doze compras de participantes distintos, todas ao mesmo tempo.
      const [edicoes, compras] = await Promise.all([
        Promise.all([9, 8, 7, 6, 5, 4].map((c) => edit(ev, { capacity: String(c) }))),
        Promise.all(ps.map((p) => buy(p, ev.id, '4000000000000003'))),
      ]);
      await hold(ev.id);
      const ocupadas = (await pool.query("SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')", [ev.id])).rows[0].n;
      const lotacao = await capacity(ev.id);
      if (lotacao < ocupadas) violacoes.push(`evento ${i}: lotação ${lotacao} < ocupadas ${ocupadas}`);
      assert.ok(edicoes.every((e) => [302, 422].includes(e.status)), `evento ${i}: status de edição ${edicoes.map((e) => e.status)}`);
      assert.equal(compras.filter((c) => c.status === 302).length, ocupadas, `evento ${i}: compras aceitas diferem das ocupadas`);
      assert.ok(compras.every((c) => [302, 409].includes(c.status)), `evento ${i}: status de compra ${compras.map((c) => c.status)}`);
    }
    assert.deepEqual(violacoes, []);
  });

  test('o ingresso guarda o preço do evento no instante da compra; mudar o preço depois não o altera', async () => {
    const ev = await newEvent({ capacity: 5, price: '100,00' });
    assert.equal((await buy(await newParticipant(), ev.id, '4000000000000003')).status, 302);
    assert.equal((await edit(ev, { capacity: '5', price: '150,00' })).status, 302);
    assert.equal((await buy(await newParticipant(), ev.id, '4000000000000003')).status, 302);
    const { rows } = await pool.query('SELECT price_cents FROM tickets WHERE event_id = $1 ORDER BY created_at', [ev.id]);
    assert.deepEqual(rows.map((r) => r.price_cents), [10000, 15000]);
    assert.equal((await pool.query('SELECT price_cents FROM events WHERE id = $1', [ev.id])).rows[0].price_cents, 15000);
  });
});

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/db');
const { toInputDate } = require('../src/views');
const { decide, startGatewayLoop } = require('../src/gateway');

const BASE = process.env.BASE_URL;
// Os arquivos de teste rodam em paralelo no mesmo banco: tudo é filtrado pelos eventos e contas criados aqui.
const TAG = `f3g-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const CARDS = { aprova_rapido: '4000000000000001', recusa_rapido: '4000000000000002', aprova_lento: '4000000000000003', recusa_lento: '4000000000000004', outro: '4111111111111111' };

// Sessão mínima: guarda os cookies da resposta e os reenvia; não segue redirecionamentos.
function client() {
  const jar = new Map();
  return async (path, { method = 'GET', form } = {}) => {
    const headers = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
    const res = await fetch(BASE + path, { method, headers, body: form && new URLSearchParams(form), redirect: 'manual', signal: AbortSignal.timeout(10000) });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const value = pair.slice(i + 1);
      if (value) jar.set(pair.slice(0, i), value);
      else jar.delete(pair.slice(0, i));
    }
    return { status: res.status, location: res.headers.get('location'), body: await res.text() };
  };
}

let seq = 0;
async function newParticipant() {
  const http = client();
  const res = await http('/signup', { method: 'POST', form: { name: `Part ${TAG} ${++seq}`, email: `${TAG}-${seq}@example.com`, password: 'x12345' } });
  assert.equal(res.status, 302);
  return http;
}

async function newEvent(capacity) {
  const a = client();
  assert.equal((await a('/login', { method: 'POST', form: { email: 'org.a@catraca.test', password: 'catraca123' } })).status, 302);
  const form = { name: `Evento ${TAG} ${++seq}`, venue: `Bar ${TAG}`, capacity: String(capacity), price: '100,00', startsAt: toInputDate(new Date(Date.now() + 35 * 864e5)) };
  const res = await a('/org/events', { method: 'POST', form });
  assert.equal(res.status, 302, res.body);
  const id = res.location.slice(res.location.lastIndexOf('/') + 1);
  assert.equal((await a(`/org/events/${id}/publish`, { method: 'POST' })).status, 302);
  return id;
}

const buy = (http, eventId, cardNumber) => http(`/events/${eventId}/purchase`, { method: 'POST', form: { cardNumber } });
const tickets = async (eventId) => (await pool.query('SELECT * FROM tickets WHERE event_id = $1 ORDER BY created_at, id', [eventId])).rows;
const seatsLine = (body) => /Vagas disponíveis: (\d+)/.exec(body)?.[1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Espera (até 8 s) o ingresso sair de `pending` pelo laço do app, que roda com os atrasos reduzidos.
async function settled(id) {
  for (let i = 0; i < 80; i++) {
    const { rows } = await pool.query('SELECT status FROM tickets WHERE id = $1', [id]);
    if (rows[0].status !== 'pending') return rows[0].status;
    await sleep(100);
  }
  assert.fail(`ingresso ${id} continuou pendente`);
}

after(() => pool.end());

describe('F3 gateway simulado', () => {
  test('faixas de atraso dos cinco casos (2 a 4 s e 32 a 38 s), 1000 amostras cada', () => {
    const escala = process.env.GATEWAY_DELAY_SCALE;
    delete process.env.GATEWAY_DELAY_SCALE; // a prova é nas faixas reais, não nas reduzidas dos testes
    try {
      const casos = [
        ['aprova_rapido', 'approved', 2000, 4000],
        ['recusa_rapido', 'declined', 2000, 4000],
        ['aprova_lento', 'approved', 32000, 38000],
        ['recusa_lento', 'declined', 32000, 38000],
        ['outro', 'declined', 2000, 4000],
      ];
      for (const [nome, result, min, max] of casos) {
        const atrasos = [];
        for (let i = 0; i < 1000; i++) {
          const d = decide(CARDS[nome]);
          assert.equal(d.result, result, nome);
          atrasos.push(d.delayMs);
        }
        assert.ok(Math.min(...atrasos) >= min && Math.max(...atrasos) <= max, `${nome}: ${Math.min(...atrasos)}..${Math.max(...atrasos)}`);
        assert.ok(new Set(atrasos).size > 100, `${nome}: o atraso é sorteado, não fixo`);
      }
    } finally {
      if (escala !== undefined) process.env.GATEWAY_DELAY_SCALE = escala;
    }
  });

  test('GATEWAY_DELAY_SCALE reduz o atraso na mesma proporção', () => {
    const escala = process.env.GATEWAY_DELAY_SCALE;
    process.env.GATEWAY_DELAY_SCALE = '0.05';
    try {
      for (let i = 0; i < 200; i++) {
        const { delayMs } = decide(CARDS.aprova_lento);
        assert.ok(delayMs >= 1600 && delayMs <= 1900, String(delayMs));
      }
    } finally {
      if (escala === undefined) delete process.env.GATEWAY_DELAY_SCALE;
      else process.env.GATEWAY_DELAY_SCALE = escala;
    }
  });

  test('a resposta vencida aplica o resultado gravado: 0001 confirma, 0002 e outro final recusam', async () => {
    const ev = await newEvent(5);
    const http = await newParticipant();
    for (const c of [CARDS.aprova_rapido, CARDS.recusa_rapido, CARDS.outro]) assert.equal((await buy(http, ev, c)).status, 302);
    const ts = await tickets(ev);
    assert.deepEqual(await Promise.all(ts.map((t) => settled(t.id))), ['confirmed', 'declined', 'declined']);
  });

  test('recusa libera a vaga', async () => {
    const ev = await newEvent(1);
    const p1 = await newParticipant();
    const p2 = await newParticipant();
    assert.equal((await buy(p1, ev, CARDS.recusa_rapido)).status, 302);
    const [t] = await tickets(ev);
    assert.equal(await settled(t.id), 'declined');

    assert.equal(seatsLine((await p2(`/events/${ev}`)).body), '1');
    assert.equal((await buy(p2, ev, CARDS.aprova_rapido)).status, 302); // a vaga devolvida é vendida de novo
  });

  test('resposta tardia não altera ingresso que deixou de estar pendente', async () => {
    const ev = await newEvent(5);
    const http = await newParticipant();
    for (let i = 0; i < 3; i++) assert.equal((await buy(http, ev, CARDS.aprova_lento)).status, 302);
    const [cancelado, estornado, pendente] = await tickets(ev);
    // Numa instrução só: um cancelado e um estornado (o que F5 faz) e os três com a resposta do gateway já vencida.
    await pool.query(
      `UPDATE tickets SET status = CASE id WHEN $1 THEN 'cancelled' WHEN $2 THEN 'refunded' ELSE status END,
                          gateway_due_at = now() - interval '1 minute'
        WHERE event_id = $3`,
      [cancelado.id, estornado.id, ev],
    );
    // O terceiro ainda pendente prova que o laço passou por essas linhas.
    assert.equal(await settled(pendente.id), 'confirmed');
    await sleep(350); // mais três tiques
    const depois = Object.fromEntries((await tickets(ev)).map((t) => [t.id, t.status]));
    assert.equal(depois[cancelado.id], 'cancelled');
    assert.equal(depois[estornado.id], 'refunded');
    assert.equal(depois[pendente.id], 'confirmed');
    assert.equal(seatsLine((await http(`/events/${ev}`)).body), '4');
  });

  test('o laço sobrevive a erro de conexão e volta a resolver no tique seguinte', async () => {
    const original = pool.query;
    let chamadas = 0;
    pool.query = async () => {
      chamadas++;
      throw new Error('conexão caiu');
    };
    const silencio = console.error;
    console.error = () => {};
    const parar = startGatewayLoop();
    try {
      await sleep(450);
      assert.ok(chamadas >= 3, `o laço parou de tentar: ${chamadas} chamadas`);
      const antes = chamadas;
      pool.query = async () => (chamadas++, { rows: [] });
      await sleep(350);
      assert.ok(chamadas > antes, 'o laço não voltou');
    } finally {
      parar();
      console.error = silencio;
      pool.query = original;
    }
  });
});

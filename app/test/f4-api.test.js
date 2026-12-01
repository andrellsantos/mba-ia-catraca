const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/db');
const { world, buy } = require('../support/http');

// Os arquivos de teste rodam em paralelo no mesmo banco: tudo é filtrado pelos eventos e contas criados aqui.
const TAG = `f4a-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const { newParticipant, newEvent } = world(TAG);
const KEY = process.env.PARTNER_API_KEY ?? 'catraca-parceiro-demo';
const BASE = process.env.BASE_URL;
const OK_BODY = { buyerEmail: `ana-${TAG}@example.com`, cardNumber: '4000000000000003' };

// key: null não envia o cabeçalho (undefined usa a chave correta). body: objeto vira JSON; string vai crua, com o tipo informado.
async function api(method, path, { key = KEY, body, type = 'application/json' } = {}) {
  const headers = {};
  if (key !== null) headers['x-api-key'] = key;
  if (body !== undefined) headers['content-type'] = type;
  const res = await fetch(`${BASE}/api/partner${path}`, {
    method,
    headers,
    body: typeof body === 'object' ? JSON.stringify(body) : body,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, type: res.headers.get('content-type'), text, json };
}

const setStatus = (id, status) => pool.query('UPDATE events SET status = $1 WHERE id = $2', [status, id]);
const ticketsOf = async (eventId) => (await pool.query('SELECT * FROM tickets WHERE event_id = $1 ORDER BY created_at, id', [eventId])).rows;
const apiBuy = (eventId, body = OK_BODY) => api('POST', `/events/${eventId}/purchases`, { body });
const apiSeats = async (eventId) => (await api('GET', '/events')).json.find((e) => e.id === eventId).availableSeats;

after(() => pool.end());

describe('F4 autenticação', () => {
  const rotas = [['GET', '/events'], ['POST', '/events/x/purchases'], ['GET', '/tickets/x']];

  test('seis casos de 401 nas três rotas', async () => {
    for (const [method, path] of rotas) {
      for (const key of [null, 'errada']) {
        const r = await api(method, path, { key });
        assert.equal(r.status, 401, `${method} ${path} chave ${key}`);
        assert.equal(r.text, '{"error":"unauthorized"}');
        assert.match(r.type, /^application\/json/);
      }
    }
  });

  test('chave repetida, vazia, prefixo ou com sobra é 401', async () => {
    for (const key of [`${KEY}, ${KEY}`, '', KEY.slice(0, -1), `${KEY}x`]) {
      assert.equal((await api('GET', '/events', { key })).status, 401, `chave "${key}"`);
    }
    assert.equal((await api('GET', '/events')).status, 200);
  });

  test('401 vem antes de corpo malformado e de evento inexistente', async () => {
    const malformado = await api('POST', '/events/evt_nada/purchases', { key: 'errada', body: '{"buyerEmail":' });
    assert.deepEqual([malformado.status, malformado.json], [401, { error: 'unauthorized' }]);
    const invalido = await api('POST', '/events/evt_nada/purchases', { key: null, body: { buyerEmail: 'x', cardNumber: '1' } });
    assert.deepEqual([invalido.status, invalido.json], [401, { error: 'unauthorized' }]);
    const ticket = await api('GET', '/tickets/tkt_inexistente', { key: null });
    assert.deepEqual([ticket.status, ticket.json], [401, { error: 'unauthorized' }]);
  });

  test('401 vem antes de formulário grande, e rota fora do contrato é 404 em JSON', async () => {
    const grande = await api('POST', '/events/x/purchases', { key: 'errada', body: `a=${'x'.repeat(300 * 1024)}`, type: 'application/x-www-form-urlencoded' });
    assert.deepEqual([grande.status, grande.text], [401, '{"error":"unauthorized"}']);
    for (const [method, path] of [['GET', '/nada'], ['DELETE', '/events'], ['PUT', '/tickets/x']]) {
      const sem = await api(method, path, { key: null });
      assert.deepEqual([sem.status, sem.text], [401, '{"error":"unauthorized"}'], `${method} ${path} sem chave`);
      const com = await api(method, path);
      assert.deepEqual([com.status, com.text], [404, '{"error":"not_found"}'], `${method} ${path} com chave`);
      assert.match(com.type, /^application\/json/);
    }
  });
});

describe('F4 listagem de eventos', () => {
  test('só publicados e não cancelados, com exatamente cinco campos', async () => {
    const pub = await newEvent({ capacity: 3, price: '100,00' });
    const rascunho = await newEvent({ capacity: 2 });
    const cancelado = await newEvent({ capacity: 3 });
    await setStatus(rascunho.id, 'draft');
    await setStatus(cancelado.id, 'cancelled');

    const r = await api('GET', '/events');
    assert.equal(r.status, 200);
    assert.match(r.type, /^application\/json/);
    assert.ok(Array.isArray(r.json));
    assert.equal(r.json.filter((e) => [rascunho.id, cancelado.id].includes(e.id)).length, 0);
    const e = r.json.find((x) => x.id === pub.id);
    assert.deepEqual(Object.keys(e), ['id', 'name', 'startsAt', 'priceCents', 'availableSeats']);
    assert.equal(typeof e.id, 'string');
    assert.equal(e.name, pub.name);
    assert.match(e.startsAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00-03:00$/);
    assert.equal(e.priceCents, 10000);
    assert.equal(e.availableSeats, 3);

    const datas = r.json.map((x) => x.startsAt);
    assert.deepEqual(datas, [...datas].sort(), 'ordenada por startsAt');
  });

  test('availableSeats é igual às vagas disponíveis da vitrine', async () => {
    const ev = await newEvent({ capacity: 3 });
    const compradores = [await newParticipant(), await newParticipant()];
    for (let comprados = 0; comprados <= 2; comprados++) {
      const esperado = 3 - comprados;
      const pagina = (await compradores[0](`/events/${ev.id}`)).body;
      assert.equal(await apiSeats(ev.id), esperado);
      assert.match(pagina, new RegExp(`Vagas disponíveis: ${esperado}`));
      if (comprados < 2) await buy(compradores[comprados], ev.id, '4000000000000003');
    }
  });
});

describe('F4 compra', () => {
  test('202 com ticketId, code e status pending, sem vínculo a conta', async () => {
    const ev = await newEvent({ capacity: 3 });
    const r = await apiBuy(ev.id);
    assert.equal(r.status, 202);
    assert.match(r.type, /^application\/json/);
    assert.deepEqual(Object.keys(r.json), ['ticketId', 'code', 'status']);
    assert.match(r.json.ticketId, /^tkt_/);
    assert.match(r.json.code, /^[A-Z0-9]{8}$/);
    assert.equal(r.json.status, 'pending');

    const [t] = await ticketsOf(ev.id);
    assert.equal(t.id, r.json.ticketId);
    assert.equal(t.code, r.json.code);
    assert.equal(t.user_id, null);
    assert.equal(t.buyer_email, OK_BODY.buyerEmail);
    assert.equal(t.price_cents, 10000);
    assert.equal(await apiSeats(ev.id), 2, 'o pendente já ocupa vaga');
  });

  test('corpos inválidos respondem 422', async () => {
    const ev = await newEvent({ capacity: 3 });
    const bons = { buyerEmail: 'ana@example.com', cardNumber: '4000000000000001' };
    const corpos = [
      {}, { buyerEmail: bons.buyerEmail }, { cardNumber: bons.cardNumber },
      { ...bons, buyerEmail: 'ana' }, { ...bons, buyerEmail: 'ana@' }, { ...bons, buyerEmail: '' },
      { ...bons, buyerEmail: 'a b@example.com' }, { ...bons, buyerEmail: 'a\u0000@b.co' },{ ...bons, buyerEmail: `${'a'.repeat(250)}@example.com` }, { ...bons, buyerEmail: 42 },
      { ...bons, cardNumber: '123' }, { ...bons, cardNumber: '400000000000000' }, { ...bons, cardNumber: '40000000000000011' },
      { ...bons, cardNumber: 'abcd000000000001' }, { ...bons, cardNumber: 4000000000000001 }, { ...bons, cardNumber: '4000000000000001\n' },
      [], null,
    ];
    for (const body of corpos) {
      const r = await api('POST', `/events/${ev.id}/purchases`, { body: JSON.stringify(body) });
      assert.deepEqual([r.status, r.text], [422, '{"error":"invalid_request"}'], JSON.stringify(body)?.slice(0, 60));
    }
    const form = await api('POST', `/events/${ev.id}/purchases`, { body: 'buyerEmail=ana@example.com&cardNumber=4000000000000001', type: 'application/x-www-form-urlencoded' });
    assert.deepEqual([form.status, form.text], [422, '{"error":"invalid_request"}']);
    const texto = await api('POST', `/events/${ev.id}/purchases`, { body: JSON.stringify(bons), type: 'text/plain' });
    assert.deepEqual([texto.status, texto.text], [422, '{"error":"invalid_request"}']);
    assert.equal((await ticketsOf(ev.id)).length, 0);
  });

  test('JSON malformado responde 422', async () => {
    const ev = await newEvent({ capacity: 3 });
    for (const body of ['{"buyerEmail":', '{', 'não é json', '{"buyerEmail":"a@b.co","cardNumber":"4000000000000001",}']) {
      const r = await api('POST', `/events/${ev.id}/purchases`, { body });
      assert.deepEqual([r.status, r.text], [422, '{"error":"invalid_request"}'], body);
      assert.match(r.type, /^application\/json/);
    }
    assert.equal((await ticketsOf(ev.id)).length, 0);
  });

  test('ordem 401, 422, 404 e 409 com casos combinados', async () => {
    const invalido = { buyerEmail: 'ana', cardNumber: '1' };
    const rascunho = await newEvent({ capacity: 1 });
    await setStatus(rascunho.id, 'draft');
    const cheio = await newEvent({ capacity: 1 });
    assert.equal((await apiBuy(cheio.id)).status, 202);
    const cancelado = await newEvent({ capacity: 1 });
    assert.equal((await apiBuy(cancelado.id)).status, 202);
    await setStatus(cancelado.id, 'cancelled');
    const revertido = await newEvent({ capacity: 1 });
    assert.equal((await apiBuy(revertido.id)).status, 202);
    await setStatus(revertido.id, 'draft');

    // 422 vence o 404 e o 409
    for (const id of ['evt_nada', rascunho.id, cheio.id]) {
      const r = await api('POST', `/events/${id}/purchases`, { body: invalido });
      assert.deepEqual([r.status, r.json], [422, { error: 'invalid_request' }], id);
    }
    // 404 vence o 409: inexistente, rascunho, cancelado e publicado revertido a rascunho (os dois últimos lotados), e id com NUL
    for (const id of ['evt_nada', rascunho.id, cancelado.id, revertido.id, 'evt_%00']) {
      const r = await apiBuy(id);
      assert.deepEqual([r.status, r.json], [404, { error: 'event_not_available' }], id);
    }
    // 409 só em evento publicado e lotado
    const lotado = await apiBuy(cheio.id);
    assert.deepEqual([lotado.status, lotado.json], [409, { error: 'sold_out' }]);
    // 401 vence tudo
    const semChave = await api('POST', '/events/evt_nada/purchases', { key: 'errada', body: invalido });
    assert.deepEqual([semChave.status, semChave.json], [401, { error: 'unauthorized' }]);

    const { rows } = await pool.query('SELECT count(*)::int AS n FROM tickets WHERE event_id = ANY($1)', [[rascunho.id, cheio.id, cancelado.id, revertido.id]]);
    assert.equal(rows[0].n, 3, 'só as três compras de preparação');
  });
});

describe('F4 consulta de ingresso', () => {
  test('200 com cinco campos, inclusive para ingresso da vitrine', async () => {
    const ev = await newEvent({ capacity: 3 });
    const viaApi = await apiBuy(ev.id);
    const p = await newParticipant();
    assert.equal((await buy(p, ev.id, '4000000000000003')).status, 302);
    const { rows } = await pool.query('SELECT * FROM tickets WHERE event_id = $1 AND user_id IS NOT NULL', [ev.id]);
    assert.equal(rows.length, 1);

    for (const t of [{ id: viaApi.json.ticketId, code: viaApi.json.code }, { id: rows[0].id, code: rows[0].code }]) {
      const r = await api('GET', `/tickets/${t.id}`);
      assert.equal(r.status, 200);
      assert.match(r.type, /^application\/json/);
      assert.deepEqual(Object.keys(r.json), ['ticketId', 'code', 'eventId', 'status', 'checkedIn']);
      assert.deepEqual(r.json, { ticketId: t.id, code: t.code, eventId: ev.id, status: 'pending', checkedIn: false });
    }

    await pool.query("UPDATE tickets SET status = 'confirmed', checked_in = true WHERE id = $1", [viaApi.json.ticketId]);
    const r = await api('GET', `/tickets/${viaApi.json.ticketId}`);
    assert.deepEqual([r.json.status, r.json.checkedIn], ['confirmed', true]);
  });

  test('404 ticket_not_found', async () => {
    for (const id of ['tkt_inexistente', 'tkt_%00']) {
      const r = await api('GET', `/tickets/${id}`);
      assert.deepEqual([r.status, r.text], [404, '{"error":"ticket_not_found"}'], id);
    }
  });
});

describe('F4 canais', () => {
  test('compra pela API e pela vitrine disputam as mesmas vagas', async () => {
    const ev = await newEvent({ capacity: 2 });
    const [p1, p2] = [await newParticipant(), await newParticipant()];
    assert.equal((await buy(p1, ev.id, '4000000000000003')).status, 302);
    assert.equal((await apiBuy(ev.id)).status, 202);
    const vitrine = await buy(p2, ev.id, '4000000000000001');
    assert.equal(vitrine.status, 409);
    assert.match(vitrine.body, /Ingressos esgotados/);
    const r = await apiBuy(ev.id);
    assert.deepEqual([r.status, r.json], [409, { error: 'sold_out' }]);
    assert.equal(await apiSeats(ev.id), 0);
    const { rows } = await pool.query('SELECT count(*)::int AS n, count(*) FILTER (WHERE user_id IS NULL)::int AS sem_conta FROM tickets WHERE event_id = $1', [ev.id]);
    assert.deepEqual(rows[0], { n: 2, sem_conta: 1 });
  });
});

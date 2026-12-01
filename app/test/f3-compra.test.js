const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/db');
const { toInputDate } = require('../src/views');
const { availableSeats } = require('../src/purchases');

const BASE = process.env.BASE_URL;
// Os arquivos de teste rodam em paralelo no mesmo banco: tudo é filtrado pelos eventos e contas criados aqui.
const TAG = `f3-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const MSG_CARTAO = 'O número do cartão deve ter 16 dígitos.';
const LABELS = ['pendente', 'confirmado', 'recusado', 'cancelado', 'estornado'];

// Sessão mínima: guarda os cookies da resposta e os reenvia; não segue redirecionamentos.
function client() {
  const jar = new Map();
  return async (path, { method = 'GET', form } = {}) => {
    const headers = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
    const res = await fetch(BASE + path, {
      method,
      headers,
      body: form && new URLSearchParams(form),
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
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

async function loggedIn(email) {
  const http = client();
  const res = await http('/login', { method: 'POST', form: { email, password: 'catraca123' } });
  assert.equal(res.status, 302, email);
  return http;
}

let seq = 0;
// Participante novo, criado pela tela de cadastro.
async function newParticipant() {
  const http = client();
  const email = `${TAG}-${++seq}@example.com`;
  const res = await http('/signup', { method: 'POST', form: { name: `Part ${TAG} ${seq}`, email, password: 'x12345' } });
  assert.equal(res.status, 302);
  return { http, email };
}

// O organizador A cria e publica um evento (ou o deixa em rascunho) e devolve o id.
async function newEvent({ capacity = 3, price = '100,00', publish = true } = {}) {
  const a = await loggedIn('org.a@catraca.test');
  const form = { name: `Evento ${TAG} ${++seq}`, venue: `Bar ${TAG}`, capacity: String(capacity), price, startsAt: toInputDate(new Date(Date.now() + 35 * 864e5)) };
  const res = await a('/org/events', { method: 'POST', form });
  assert.equal(res.status, 302, res.body);
  const id = res.location.slice(res.location.lastIndexOf('/') + 1);
  if (publish) assert.equal((await a(`/org/events/${id}/publish`, { method: 'POST' })).status, 302);
  return { id, name: form.name, a };
}

const buy = (http, eventId, cardNumber) => http(`/events/${eventId}/purchase`, { method: 'POST', form: { cardNumber } });
const tickets = async (eventId) => (await pool.query('SELECT * FROM tickets WHERE event_id = $1 ORDER BY created_at', [eventId])).rows;
// Mantém os ingressos do evento pendentes durante o teste, qualquer que seja a velocidade do gateway.
const hold = (eventId) => pool.query("UPDATE tickets SET gateway_due_at = now() + interval '1 day' WHERE event_id = $1", [eventId]);
const seatsLine = (body) => /Vagas disponíveis: (\d+)/.exec(body)?.[1];

after(() => pool.end());

describe('F3 compra', () => {
  test('cartão inválido não cria ingresso e responde 422 com a mensagem', async () => {
    const ev = await newEvent();
    const { http } = await newParticipant();
    for (const card of ['123', '400000000000000', '40000000000000011', 'abcd000000000001', '4000 0000 0000 0001', '']) {
      const res = await buy(http, ev.id, card);
      assert.equal(res.status, 422, JSON.stringify(card));
      assert.ok(res.body.includes(MSG_CARTAO), card);
    }
    const res = await http(`/events/${ev.id}/purchase`, { method: 'POST' }); // corpo ausente
    assert.equal(res.status, 422);
    assert.equal((await tickets(ev.id)).length, 0);
    assert.equal(seatsLine((await http(`/events/${ev.id}`)).body), '3');
  });

  test('compra pela vitrine nasce pendente, ocupa vaga e aparece em Meus ingressos com o código', async () => {
    const ev = await newEvent({ capacity: 3 });
    const { http, email } = await newParticipant();
    const res = await buy(http, ev.id, '4000000000000003');
    assert.equal(res.status, 302);
    assert.equal(res.location, '/me/tickets');
    await hold(ev.id);

    const [t] = await tickets(ev.id);
    assert.equal(t.status, 'pending');
    assert.equal(t.checked_in, false);
    assert.equal(t.price_cents, 10000);
    assert.equal(t.buyer_email, email);
    assert.equal(t.gateway_result, 'approved');
    assert.match(t.code, /^[A-Z0-9]{8}$/);
    assert.ok(t.gateway_due_at > t.created_at);
    assert.equal(seatsLine((await http(`/events/${ev.id}`)).body), '2');

    const mine = await http('/me/tickets');
    assert.equal(mine.status, 200);
    const rows = mine.body.split('\n').filter((l) => l.includes(ev.name));
    assert.equal(rows.length, 1);
    assert.ok(rows[0].includes('pendente') && rows[0].includes(t.code));
    // Os rótulos de status só existem dentro das linhas dos ingressos.
    const fora = mine.body.split('\n').filter((l) => !l.includes(ev.name)).join('\n');
    for (const l of LABELS) assert.ok(!fora.includes(l), l);
  });

  test('o número do cartão não é gravado em lugar nenhum do ingresso', async () => {
    const ev = await newEvent();
    const { http } = await newParticipant();
    await buy(http, ev.id, '4111111111111234');
    const [t] = await tickets(ev.id);
    assert.ok(!JSON.stringify(t).includes('4111111111111234'));
    assert.equal(t.gateway_result, 'declined');
  });

  test('o mesmo participante compra duas vezes o mesmo evento, cada uma com a sua vaga e o seu código', async () => {
    const ev = await newEvent({ capacity: 3 });
    const { http } = await newParticipant();
    assert.equal((await buy(http, ev.id, '4000000000000003')).status, 302);
    assert.equal((await buy(http, ev.id, '4000000000000003')).status, 302);
    await hold(ev.id);
    const ts = await tickets(ev.id);
    assert.equal(ts.length, 2);
    assert.notEqual(ts[0].code, ts[1].code);
    assert.equal(ts[0].user_id, ts[1].user_id);
    assert.equal(seatsLine((await http(`/events/${ev.id}`)).body), '1');
  });

  test('sem vaga: Ingressos esgotados no lugar do formulário e 409 na compra, sem ingresso novo', async () => {
    const ev = await newEvent({ capacity: 1 });
    const p1 = await newParticipant();
    const p2 = await newParticipant();
    assert.equal((await buy(p1.http, ev.id, '4000000000000003')).status, 302);
    await hold(ev.id);

    const page = await p2.http(`/events/${ev.id}`);
    assert.ok(page.body.includes('Ingressos esgotados'));
    assert.ok(!page.body.includes('cardNumber'));
    const res = await buy(p2.http, ev.id, '4000000000000001');
    assert.equal(res.status, 409);
    assert.ok(res.body.includes('Ingressos esgotados'));
    assert.equal((await tickets(ev.id)).length, 1);
  });

  test('visitante vai ao login, organizador recebe 403, rascunho e id desconhecido ou com NUL dão 404, e nenhum cria ingresso', async () => {
    const ev = await newEvent();
    const draft = await newEvent({ publish: false });
    const visitante = client();
    const res = await buy(visitante, ev.id, '4000000000000001');
    assert.equal(res.status, 302);
    assert.equal(res.location, '/login');
    assert.equal((await buy(ev.a, ev.id, '4000000000000001')).status, 403);
    assert.equal((await visitante('/me/tickets')).location, '/login');
    assert.equal((await ev.a('/me/tickets')).status, 403);

    const { http } = await newParticipant();
    assert.equal((await buy(http, draft.id, '4000000000000001')).status, 404);
    assert.equal((await buy(http, 'evt_inexistente', '4000000000000001')).status, 404);
    assert.equal((await buy(http, 'evt_%00x', '4000000000000001')).status, 404);
    assert.equal((await http('/events/evt_%00x')).status, 404);
    assert.equal((await tickets(ev.id)).length + (await tickets(draft.id)).length, 0);
  });

  test('cada participante vê só os próprios ingressos', async () => {
    const ev = await newEvent();
    const p1 = await newParticipant();
    const p2 = await newParticipant();
    await buy(p1.http, ev.id, '4000000000000003');
    const [t] = await tickets(ev.id);
    assert.ok((await p1.http('/me/tickets')).body.includes(t.code));
    const other = await p2.http('/me/tickets');
    assert.ok(!other.body.includes(t.code));
    assert.ok(other.body.includes('Você ainda não comprou ingressos.'));
  });
});

describe('F3 vagas disponíveis', () => {
  test('evento cancelado tem zero vagas disponíveis', () => {
    assert.equal(availableSeats({ status: 'cancelled', capacity: 5, occupied: 0 }), 0);
    assert.equal(availableSeats({ status: 'published', capacity: 5, occupied: 2 }), 3);
    assert.equal(availableSeats({ status: 'published', capacity: 5, occupied: 5 }), 0);
  });

  test('pendente e confirmado ocupam vaga; recusado, cancelado e estornado liberam', async () => {
    const ev = await newEvent({ capacity: 5 });
    const ps = await Promise.all([newParticipant(), newParticipant(), newParticipant(), newParticipant()]);
    for (const p of ps) assert.equal((await buy(p.http, ev.id, '4000000000000003')).status, 302);
    await hold(ev.id);
    const seats = async () => seatsLine((await ps[0].http(`/events/${ev.id}`)).body);
    assert.equal(await seats(), '1');

    const ids = (await tickets(ev.id)).map((t) => t.id);
    await pool.query("UPDATE tickets SET status = 'declined' WHERE id = $1", [ids[0]]);
    assert.equal(await seats(), '2');
    await pool.query("UPDATE tickets SET status = 'confirmed' WHERE id = $1", [ids[1]]);
    assert.equal(await seats(), '2');
    await pool.query("UPDATE tickets SET status = 'cancelled' WHERE id = $1", [ids[2]]);
    await pool.query("UPDATE tickets SET status = 'refunded' WHERE id = $1", [ids[3]]);
    assert.equal(await seats(), '4');

    const mine = (await ps[0].http('/me/tickets')).body;
    assert.ok(mine.split('\n').some((l) => l.includes(ev.name) && l.includes('recusado')));
  });

  test('a vitrine mostra uma linha por evento com as vagas, ou Ingressos esgotados no lugar delas', async () => {
    const ev = await newEvent({ capacity: 1 });
    const { http } = await newParticipant();
    const linha = async () => (await http('/')).body.split('\n').filter((l) => l.includes(ev.name));
    let rows = await linha();
    assert.equal(rows.length, 1);
    assert.ok(rows[0].includes('Vagas disponíveis: 1'));

    await buy(http, ev.id, '4000000000000003');
    await hold(ev.id);
    rows = await linha();
    assert.equal(rows.length, 1);
    assert.ok(rows[0].includes('Ingressos esgotados'));
    assert.ok(!rows[0].includes('Vagas disponíveis'));
  });
});

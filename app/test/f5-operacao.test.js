const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/db');
const { settleDue } = require('../src/gateway');
const { toInputDate } = require('../src/views');

const BASE = process.env.BASE_URL;
// Os arquivos de teste rodam em paralelo no mesmo banco: tudo é filtrado pelos eventos e contas criados aqui.
const TAG = `f5-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const OK = '4000000000000001';
const DECLINED = '4000000000000002';
const SLOW_OK = '4000000000000003';
const SLOW_DECLINED = '4000000000000004';
const MSG = {
  invalid: 'Ingresso inválido para este evento',
  cancelled: 'Evento cancelado',
  notConfirmed: 'Ingresso não confirmado',
  used: 'Ingresso já utilizado',
  ok: 'Entrada liberada',
};
const LABELS = ['Confirmados', 'Pendentes', 'Check-ins', 'Vagas disponíveis', 'Receita', 'Estornados'];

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
async function login(email) {
  const http = client();
  assert.equal((await http('/login', { method: 'POST', form: { email, password: 'catraca123' } })).status, 302);
  return http;
}
const organizerA = () => login('org.a@catraca.test');
const organizerB = () => login('org.b@catraca.test');

async function newParticipant() {
  const http = client();
  const res = await http('/signup', { method: 'POST', form: { name: `Part ${TAG} ${++seq}`, email: `${TAG}-${seq}@example.com`, password: 'x12345' } });
  assert.equal(res.status, 302);
  return http;
}

const eventForm = (capacity, price) => ({ name: `Evento ${TAG} ${++seq}`, venue: `Bar ${TAG}`, capacity: String(capacity), price, startsAt: toInputDate(new Date(Date.now() + 35 * 864e5)) });

// Evento do organizador A, publicado a menos que `publish` seja false.
async function newEvent(a, { capacity = 5, price = '100,00', publish = true } = {}) {
  const res = await a('/org/events', { method: 'POST', form: eventForm(capacity, price) });
  assert.equal(res.status, 302, res.body);
  const id = res.location.slice(res.location.lastIndexOf('/') + 1);
  if (publish) assert.equal((await a(`/org/events/${id}/publish`, { method: 'POST' })).status, 302);
  return id;
}

const buy = (http, eventId, cardNumber) => http(`/events/${eventId}/purchase`, { method: 'POST', form: { cardNumber } });
const tickets = async (eventId) => (await pool.query('SELECT * FROM tickets WHERE event_id = $1 ORDER BY created_at, id', [eventId])).rows;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Compra e devolve o ingresso gravado (um comprador novo por chamada, então o mais novo do evento é o dele).
async function buyTicket(eventId, cardNumber) {
  const res = await buy(await newParticipant(), eventId, cardNumber);
  assert.equal(res.status, 302, res.body);
  const all = await tickets(eventId);
  return all[all.length - 1];
}

// Espera (até 8 s) o ingresso chegar ao status; o laço do app roda com os atrasos reduzidos.
async function untilStatus(id, status) {
  for (let i = 0; i < 80; i++) {
    const { rows } = await pool.query('SELECT status FROM tickets WHERE id = $1', [id]);
    if (rows[0].status === status) return;
    await sleep(100);
  }
  assert.fail(`ingresso ${id} não chegou a ${status}`);
}

const confirmedTicket = async (eventId) => {
  const t = await buyTicket(eventId, OK);
  await untilStatus(t.id, 'confirmed');
  return t;
};

const checkin = async (http, eventId, code) => {
  const res = await http(`/org/events/${eventId}/checkin`, { method: 'POST', form: { code } });
  return { ...res, message: /<p id="checkin-resultado">([^<]*)<\/p>/.exec(res.body)?.[1] };
};

// Painel da página de gestão: { Rótulo: valor }, na ordem em que aparece.
const panelOf = (body) => Object.fromEntries([...body.matchAll(/<li>([^:<]+): ([^<]*)<\/li>/g)].map((m) => [m[1], m[2]]));
const getPanel = async (http, eventId) => panelOf((await http(`/org/events/${eventId}`)).body);
const cancel = (http, eventId) => http(`/org/events/${eventId}/cancel`, { method: 'POST' });

after(() => pool.end());

describe('F5 check-in', () => {
  test('cinco mensagens de check-in na ordem de R10', async () => {
    const a = await organizerA();
    const e = await newEvent(a);
    const other = await newEvent(a);
    const confirmed = await confirmedTicket(e);
    const declined = await buyTicket(e, DECLINED);
    await untilStatus(declined.id, 'declined');
    const pending = await buyTicket(e, SLOW_OK);
    const foreign = await confirmedTicket(other);

    assert.equal((await checkin(a, e, 'ZZZZZZZZ')).message, MSG.invalid);
    assert.equal((await checkin(a, e, '')).message, MSG.invalid);
    assert.equal((await checkin(a, e, foreign.code)).message, MSG.invalid);
    assert.equal((await checkin(a, e, declined.code)).message, MSG.notConfirmed);
    assert.equal((await checkin(a, e, pending.code)).message, MSG.notConfirmed);
    const first = await checkin(a, e, confirmed.code);
    assert.equal(first.status, 200);
    assert.equal(first.message, MSG.ok);
    assert.equal((await checkin(a, e, confirmed.code)).message, MSG.used);

    const rows = await tickets(e);
    assert.deepEqual(rows.filter((t) => t.checked_in).map((t) => t.id), [confirmed.id]);
    // A página de gestão (GET) nunca traz as mensagens: achar uma no corpo prova o resultado do check-in.
    const page = (await a(`/org/events/${e}`)).body;
    for (const m of Object.values(MSG)) assert.ok(!page.includes(m), m);
  });

  test('código de outro evento em evento cancelado é inválido', async () => {
    const a = await organizerA();
    const e = await newEvent(a);
    const other = await newEvent(a);
    const own = await confirmedTicket(e);
    const foreign = await confirmedTicket(other);
    assert.equal((await cancel(a, e)).status, 302);

    assert.equal((await checkin(a, e, foreign.code)).message, MSG.invalid);
    assert.equal((await checkin(a, e, 'ZZZZZZZZ')).message, MSG.invalid);
    assert.equal((await checkin(a, e, own.code)).message, MSG.cancelled);
  });

  test('estornado em evento cancelado mostra Evento cancelado', async () => {
    const a = await organizerA();
    const e = await newEvent(a);
    const used = await confirmedTicket(e);
    const refunded = await confirmedTicket(e);
    const pending = await buyTicket(e, SLOW_OK);
    assert.equal((await checkin(a, e, used.code)).message, MSG.ok);
    assert.equal((await cancel(a, e)).status, 302);

    assert.deepEqual((await tickets(e)).map((t) => t.status), ['refunded', 'refunded', 'cancelled']);
    assert.equal((await checkin(a, e, refunded.code)).message, MSG.cancelled);
    assert.equal((await checkin(a, e, used.code)).message, MSG.cancelled); // a mensagem de cancelado vem antes de "já utilizado"
    assert.equal((await checkin(a, e, pending.code)).message, MSG.cancelled);
  });

  test('código aceito sem diferenciar maiúsculas e sem espaços nas pontas', async () => {
    const a = await organizerA();
    const e = await newEvent(a);
    const t = await confirmedTicket(e);
    assert.equal((await checkin(a, e, `  ${t.code.toLowerCase()} \t`)).message, MSG.ok);
    assert.equal((await checkin(a, e, t.code)).message, MSG.used);
    // Valor com byte NUL ou campo ausente: texto vazio, nunca erro 500.
    assert.equal((await checkin(a, e, 'AB\u0000CD')).message, MSG.invalid);
    const none = await a(`/org/events/${e}/checkin`, { method: 'POST', form: {} });
    assert.equal(none.status, 200);
    assert.match(none.body, new RegExp(`<p id="checkin-resultado">${MSG.invalid}</p>`));
  });

  test('check-ins simultâneos liberam a entrada uma vez só', async () => {
    const a = await organizerA();
    const e = await newEvent(a);
    const t = await confirmedTicket(e);
    const results = await Promise.all(Array.from({ length: 10 }, () => checkin(a, e, t.code)));
    assert.ok(results.every((r) => r.status === 200));
    assert.equal(results.filter((r) => r.message === MSG.ok).length, 1);
    assert.equal(results.filter((r) => r.message === MSG.used).length, 9);
  });
});

describe('F5 painel', () => {
  test('seis métricas batem com o estado dos ingressos', async () => {
    const a = await organizerA();
    const e = await newEvent(a, { capacity: 5 });
    const c1 = await confirmedTicket(e);
    await confirmedTicket(e);
    const declined = await buyTicket(e, DECLINED);
    await untilStatus(declined.id, 'declined');
    await buyTicket(e, SLOW_OK);
    assert.equal((await checkin(a, e, c1.code)).message, MSG.ok);

    const page = (await a(`/org/events/${e}`)).body;
    assert.deepEqual(Object.keys(panelOf(page)), LABELS); // a ordem da página
    for (const label of LABELS) assert.equal(page.split(`${label}:`).length - 1, 1, label); // cada rótulo uma vez
    // recusado não ocupa vaga: 5 - (2 confirmados + 1 pendente)
    assert.deepEqual(panelOf(page), { Confirmados: '2', Pendentes: '1', 'Check-ins': '1', 'Vagas disponíveis': '2', Receita: 'R$ 200,00', Estornados: '0' });
    const { rows } = await pool.query(
      `SELECT count(*) FILTER (WHERE status = 'confirmed') AS c, count(*) FILTER (WHERE status = 'pending') AS p,
              count(*) FILTER (WHERE status = 'confirmed' AND checked_in) AS k FROM tickets WHERE event_id = $1`,
      [e],
    );
    assert.deepEqual([rows[0].c, rows[0].p, rows[0].k], ['2', '1', '1']);
  });

  test('receita usa o preço de cada compra (R$ 350,00)', async () => {
    const a = await organizerA();
    const e = await newEvent(a, { capacity: 2, price: '100,00' });
    await confirmedTicket(e);
    await confirmedTicket(e);
    const edit = await a(`/org/events/${e}`, { method: 'POST', form: eventForm(3, '150,00') });
    assert.equal(edit.status, 302, edit.body);
    await confirmedTicket(e);
    const p = await getPanel(a, e);
    assert.equal(p.Confirmados, '3');
    assert.equal(p['Vagas disponíveis'], '0');
    assert.equal(p.Receita, 'R$ 350,00');
  });

  test('evento cancelado mostra vagas 0 e receita R$ 0,00', async () => {
    const a = await organizerA();
    const e = await newEvent(a, { capacity: 3 });
    await confirmedTicket(e);
    assert.equal((await getPanel(a, e))['Vagas disponíveis'], '2');
    assert.equal((await cancel(a, e)).status, 302);
    const p = await getPanel(a, e);
    assert.equal(p['Vagas disponíveis'], '0');
    assert.equal(p.Receita, 'R$ 0,00');
    assert.equal(p.Estornados, '1');
    assert.equal(p.Confirmados, '0');
  });
});

describe('F5 cancelamento', () => {
  test('confirmados viram estornados e pendentes viram cancelados', async () => {
    const a = await organizerA();
    const e = await newEvent(a);
    const used = await confirmedTicket(e);
    await confirmedTicket(e);
    await buyTicket(e, SLOW_OK);
    const declined = await buyTicket(e, DECLINED);
    await untilStatus(declined.id, 'declined');
    assert.equal((await checkin(a, e, used.code)).message, MSG.ok);

    const res = await cancel(a, e);
    assert.equal(res.status, 302);
    assert.equal(res.location, `/org/events/${e}`);
    const rows = await tickets(e);
    assert.deepEqual(rows.map((t) => t.status), ['refunded', 'refunded', 'cancelled', 'declined']); // recusado continua recusado
    assert.equal(rows.find((t) => t.id === used.id).checked_in, true); // o cancelamento não mexe em checked_in

    const page = (await a(`/org/events/${e}`)).body;
    assert.match(page, /Este evento foi cancelado\./);
    assert.ok(!page.includes(MSG.cancelled));
    assert.ok(!page.includes(`action="/org/events/${e}"`)); // sem formulário de edição
    assert.ok(!page.includes(`/org/events/${e}/cancel"`) && !page.includes(`/org/events/${e}/publish"`));
    assert.match((await a('/org')).body, new RegExp(`${e}[^\\n]*cancelado`));
    assert.equal((await client()(`/events/${e}`)).status, 404);
    assert.equal((await client()('/')).body.includes(e), false);
    assert.equal((await buy(await newParticipant(), e, OK)).status, 404);
  });

  test('resposta tardia do gateway não altera ingresso cancelado', async () => {
    const a = await organizerA();
    const e = await newEvent(a);
    const t = await buyTicket(e, SLOW_OK); // pendente por 1,6 a 1,9 s com a escala dos testes
    assert.equal(t.status, 'pending');
    assert.equal((await cancel(a, e)).status, 302);
    assert.equal((await tickets(e))[0].status, 'cancelled');

    const { rows } = await pool.query('SELECT gateway_due_at FROM tickets WHERE id = $1', [t.id]);
    await sleep(Math.max(0, rows[0].gateway_due_at.getTime() - Date.now()) + 600); // passa o vencimento e alguns tiques do laço
    const after = (await tickets(e))[0];
    assert.equal(after.status, 'cancelled');
    assert.equal(after.gateway_result, 'approved'); // a resposta existia e foi ignorada
  });

  test('só evento publicado pode ser cancelado', async () => {
    const a = await organizerA();
    const draft = await newEvent(a, { publish: false });
    assert.equal((await cancel(a, draft)).status, 409);
    assert.equal((await pool.query('SELECT status FROM events WHERE id = $1', [draft])).rows[0].status, 'draft');

    assert.equal((await a(`/org/events/${draft}/publish`, { method: 'POST' })).status, 302);
    assert.equal((await cancel(a, draft)).status, 302);
    assert.equal((await cancel(a, draft)).status, 409);
    assert.equal((await pool.query('SELECT status FROM events WHERE id = $1', [draft])).rows[0].status, 'cancelled');
  });

  test('edição e publicação de evento cancelado são rejeitadas', async () => {
    const a = await organizerA();
    const e = await newEvent(a, { capacity: 3, price: '100,00' });
    const before = (await pool.query('SELECT name, capacity, price_cents FROM events WHERE id = $1', [e])).rows[0];
    assert.equal((await cancel(a, e)).status, 302);

    assert.equal((await a(`/org/events/${e}`, { method: 'POST', form: eventForm(9, '999,00') })).status, 409);
    assert.equal((await a(`/org/events/${e}/publish`, { method: 'POST' })).status, 409);
    const row = (await pool.query('SELECT name, capacity, price_cents, status FROM events WHERE id = $1', [e])).rows[0];
    assert.deepEqual(row, { ...before, status: 'cancelled' });
  });

  test('compra concorrente com o cancelamento', async () => {
    const a = await organizerA();
    const e = await newEvent(a, { capacity: 10 });
    const buyers = await Promise.all(Array.from({ length: 8 }, () => newParticipant()));
    const [cancelRes, ...buys] = await Promise.all([cancel(a, e), ...buyers.map((b) => buy(b, e, OK))]);

    assert.equal(cancelRes.status, 302);
    assert.ok(buys.every((r) => r.status === 302 || r.status === 404), buys.map((r) => r.status).join());
    const rows = await tickets(e);
    assert.equal(rows.length, buys.filter((r) => r.status === 302).length); // compra aceita deixa ingresso; a recusada, não
    assert.ok(rows.every((t) => t.status === 'refunded' || t.status === 'cancelled'), rows.map((t) => t.status).join());
    assert.equal((await pool.query('SELECT status FROM events WHERE id = $1', [e])).rows[0].status, 'cancelled');
  });

  test('laço do gateway e cancelamento com vários pendentes vencendo juntos', async () => {
    const a = await organizerA();
    const deadlocks = async () => Number((await pool.query('SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()')).rows[0].deadlocks);
    const before = await deadlocks();
    for (let round = 0; round < 12; round++) {
      const e = await newEvent(a, { capacity: 4 });
      const buyers = await Promise.all(Array.from({ length: 4 }, () => newParticipant()));
      await Promise.all(buyers.map((b, i) => buy(b, e, i % 2 ? SLOW_DECLINED : OK)));
      // Todos os pendentes passam a vencer no mesmo instante; o cancelamento sai de 20 ms antes a 35 ms depois dele,
      // então as rodadas cobrem os 100 ms entre dois tiques do laço. Quatro liquidantes (`settleDue` em laço, além do
      // laço do app) disputam as mesmas linhas durante o cancelamento.
      const due = new Date(Date.now() + 400);
      // Mais 300 pendentes, para as travas durarem o bastante para os dois lados se cruzarem (já com o vencimento futuro:
      // vencidos, o laço do app os liquidaria antes do cancelamento).
      await pool.query(
        `INSERT INTO tickets (id, event_id, buyer_email, code, status, price_cents, gateway_result, gateway_due_at)
         SELECT 'tkt_' || md5(random()::text || g::text), $1, 'lote@example.com', md5(random()::text || g::text), 'pending', 10000,
                CASE WHEN g % 3 = 0 THEN 'declined' ELSE 'approved' END, $2
           FROM generate_series(1, 300) g`,
        [e, due],
      );
      // Trava em ordem de id, como o laço e o cancelamento: a preparação do teste não pode ser o lado que gera deadlock.
      await pool.query(
        `WITH p AS (SELECT id FROM tickets WHERE event_id = $1 AND status = 'pending' ORDER BY id FOR UPDATE)
         UPDATE tickets SET gateway_due_at = $2 FROM p WHERE tickets.id = p.id`,
        [e, due],
      );
      await sleep(Math.max(0, due.getTime() - 50 - Date.now()));
      let stop = false;
      const settlers = Array.from({ length: 4 }, async () => {
        while (!stop) await settleDue().catch(() => {}); // vítima de deadlock aparece na contagem do banco, conferida no fim
      });
      await sleep(Math.max(0, due.getTime() + (round - 4) * 5 - Date.now()));

      const res = await cancel(a, e);
      stop = true;
      await Promise.all(settlers);
      assert.equal(res.status, 302, `rodada ${round}: ${res.body}`);
      await sleep(300); // dois tiques do laço
      const rows = await tickets(e);
      assert.equal(rows.length, 304);
      for (const t of rows) {
        // Aprovado vira estornado (se o laço confirmou antes) ou cancelado; recusado vira cancelado, ou fica recusado se o laço respondeu antes.
        const allowed = t.gateway_result === 'approved' ? ['refunded', 'cancelled'] : ['cancelled', 'declined'];
        assert.ok(allowed.includes(t.status), `rodada ${round}: ${t.gateway_result} terminou ${t.status}`);
      }
    }
    // Contagem do banco inteiro: o cancelamento repete em silêncio um 40P01, então só ela mostra o deadlock absorvido.
    assert.equal(await deadlocks(), before, 'o PostgreSQL detectou deadlock durante as rodadas');
  });
});

describe('F5 acesso', () => {
  test('outro organizador recebe 404 em check-in, painel e cancelamento', async () => {
    const a = await organizerA();
    const b = await organizerB();
    const e = await newEvent(a);
    const t = await confirmedTicket(e);

    const ck = await checkin(b, e, t.code);
    assert.equal(ck.status, 404);
    assert.equal(ck.message, undefined);
    const page = await b(`/org/events/${e}`);
    assert.equal(page.status, 404);
    assert.ok(!page.body.includes(`Evento ${TAG}`) && !page.body.includes(`Bar ${TAG}`)); // o nome do participante traz a TAG, o do evento não
    assert.equal((await cancel(b, e)).status, 404);
    assert.equal((await b('/org/events/evt_inexistente/checkin', { method: 'POST', form: { code: 'X' } })).status, 404);

    assert.equal((await tickets(e))[0].checked_in, false);
    assert.equal((await pool.query('SELECT status FROM events WHERE id = $1', [e])).rows[0].status, 'published');
  });

  test('participante recebe 403 e visitante 302', async () => {
    const a = await organizerA();
    const e = await newEvent(a);
    const t = await confirmedTicket(e);
    const p = await newParticipant();
    const visitor = client();

    assert.equal((await checkin(p, e, t.code)).status, 403);
    const page = await p(`/org/events/${e}`);
    assert.equal(page.status, 403);
    assert.ok(!page.body.includes(`Evento ${TAG}`) && !page.body.includes(`Bar ${TAG}`)); // o nome do participante traz a TAG, o do evento não
    assert.equal((await cancel(p, e)).status, 403);
    for (const res of [await checkin(visitor, e, t.code), await visitor(`/org/events/${e}`), await cancel(visitor, e)]) {
      assert.equal(res.status, 302);
      assert.equal(res.location, '/login');
    }
    assert.equal((await tickets(e))[0].checked_in, false);
    assert.equal((await pool.query('SELECT status FROM events WHERE id = $1', [e])).rows[0].status, 'published');
  });
});

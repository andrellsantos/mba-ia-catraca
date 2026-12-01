// Apoio dos testes que falam com o app por HTTP. Fica fora de app/test/ porque o `node --test` executaria cada arquivo de lá como teste.
const assert = require('node:assert/strict');
const { toInputDate } = require('../src/views');

const BASE = process.env.BASE_URL;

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
      signal: AbortSignal.timeout(20000),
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

// Fábrica de contas e eventos marcados com `tag`, para cada arquivo de teste filtrar só o que criou.
function world(tag) {
  let seq = 0;

  async function newParticipant() {
    const http = client();
    const n = ++seq;
    const res = await http('/signup', { method: 'POST', form: { name: `Part ${tag} ${n}`, email: `${tag}-${n}@example.com`, password: 'x12345' } });
    assert.equal(res.status, 302);
    return http;
  }

  // O organizador A cria e publica um evento e devolve o id e a sessão de A.
  async function newEvent({ capacity = 3, price = '100,00' } = {}) {
    const a = client();
    assert.equal((await a('/login', { method: 'POST', form: { email: 'org.a@catraca.test', password: 'catraca123' } })).status, 302);
    const form = { name: `Evento ${tag} ${++seq}`, venue: `Bar ${tag}`, capacity: String(capacity), price, startsAt: toInputDate(new Date(Date.now() + 35 * 864e5)) };
    const res = await a('/org/events', { method: 'POST', form });
    assert.equal(res.status, 302, res.body);
    const id = res.location.slice(res.location.lastIndexOf('/') + 1);
    assert.equal((await a(`/org/events/${id}/publish`, { method: 'POST' })).status, 302);
    return { id, name: form.name, venue: form.venue, a };
  }

  return { newParticipant, newEvent };
}

const buy = (http, eventId, cardNumber) => http(`/events/${eventId}/purchase`, { method: 'POST', form: { cardNumber } });

module.exports = { client, world, buy };

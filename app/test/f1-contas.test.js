const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/db');
const { seed } = require('../src/seed');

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

const login = (http, email, password = 'catraca123') => http('/login', { method: 'POST', form: { email, password } });
// Só as contas da seed: os testes de outras features cadastram participantes ao mesmo tempo, no mesmo banco.
const SEED_EMAILS = ['org.a@catraca.test', 'org.b@catraca.test', 'participante@catraca.test'];
const countUsers = async () =>
  Number((await pool.query('SELECT count(*) FROM users WHERE email = ANY($1)', [SEED_EMAILS])).rows[0].count);

after(() => pool.end());

test('a seed roda de novo sem erro e sem duplicar usuários', async () => {
  const antes = await countUsers();
  await seed();
  await seed();
  assert.equal(await countUsers(), antes);
  assert.equal(await countUsers(), 3);
});

test('as três contas da seed entram', async () => {
  for (const [email, destino] of [
    ['org.a@catraca.test', '/org'],
    ['org.b@catraca.test', '/org'],
    ['participante@catraca.test', '/'],
  ]) {
    const res = await login(client(), email);
    assert.equal(res.status, 302, email);
    assert.ok(res.location.endsWith(destino), `${email} -> ${res.location}`);
  }
});

test('senha errada e e-mail desconhecido respondem 422', async () => {
  assert.equal((await login(client(), 'org.a@catraca.test', 'errada')).status, 422);
  assert.equal((await login(client(), 'ninguem@catraca.test')).status, 422);
});

test('o cadastro nunca cria organizador, mesmo com role=organizer', async () => {
  const email = `nova-${Date.now()}@example.com`;
  const http = client();
  const res = await http('/signup', {
    method: 'POST',
    form: { name: 'Nova', email, password: 'x12345', role: 'organizer' },
  });
  assert.equal(res.status, 302);
  const { rows } = await pool.query('SELECT role FROM users WHERE email = $1', [email]);
  assert.equal(rows[0].role, 'participant');
  assert.equal((await http('/org')).status, 403);
});

test('a guarda de /org: visitante 302, participante 403 sem dados, organizador 200', async () => {
  const visitante = await client()('/org');
  assert.equal(visitante.status, 302);
  assert.ok(visitante.location.endsWith('/login'));

  const p = client();
  await login(p, 'participante@catraca.test');
  const recusa = await p('/org');
  assert.equal(recusa.status, 403);
  assert.doesNotMatch(recusa.body, /catraca\.test|<table/i);

  for (const email of ['org.a@catraca.test', 'org.b@catraca.test']) {
    const o = client();
    await login(o, email);
    assert.equal((await o('/org')).status, 200, email);
  }
});

test('logout encerra a sessão', async () => {
  const http = client();
  await login(http, 'org.a@catraca.test');
  assert.equal((await http('/org')).status, 200);
  await http('/logout', { method: 'POST' });
  assert.equal((await http('/org')).status, 302);
});

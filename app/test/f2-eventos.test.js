const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/db');
const { toInputDate, formatDateBr } = require('../src/views');
const { parsePrice, parseStart } = require('../src/events');

const BASE = process.env.BASE_URL;
// Os arquivos de teste rodam em paralelo no mesmo banco: tudo é filtrado pelo local único deste arquivo.
const TAG = `f2-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const VENUE = `Bar ${TAG}`;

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

// Data no formato do datetime-local, no fuso -03:00, `hours` horas a partir de agora.
const at = (hours) => toInputDate(new Date(Date.now() + hours * 36e5));
const future = at(24 * 35);

const valid = (over = {}) => ({ name: `Evento ${TAG}`, venue: VENUE, capacity: '2', price: '100,00', startsAt: future, ...over });
const countEvents = async () => Number((await pool.query('SELECT count(*) FROM events WHERE venue = $1', [VENUE])).rows[0].count);
const row = async (id) => (await pool.query('SELECT * FROM events WHERE id = $1', [id])).rows[0];

async function create(http, over) {
  const res = await http('/org/events', { method: 'POST', form: valid(over) });
  assert.equal(res.status, 302, res.body);
  return res.location.slice(res.location.lastIndexOf('/') + 1);
}

after(() => pool.end());

describe('F2 validação de eventos (R01)', () => {
  test('evento válido nasce em rascunho, com o dono da sessão, e leva para a gestão', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const res = await a('/org/events', { method: 'POST', form: valid() });
    assert.equal(res.status, 302);
    assert.match(res.location, /\/org\/events\/evt_[0-9a-f]{12}$/);
    const e = await row(res.location.slice(res.location.lastIndexOf('/') + 1));
    assert.equal(e.status, 'draft');
    assert.equal(e.capacity, 2);
    assert.equal(e.price_cents, 10000);
    const dono = await pool.query("SELECT email FROM users WHERE id = $1", [e.owner_id]);
    assert.equal(dono.rows[0].email, 'org.a@catraca.test');
  });

  test('cada campo inválido responde 422 com a mensagem do campo e não grava nada', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const antes = await countEvents();
    const casos = [
      [{ name: '' }, 'Informe o nome do evento.'],
      [{ name: '   ' }, 'Informe o nome do evento.'],
      [{ startsAt: '' }, 'Informe a data e a hora de início.'],
      [{ startsAt: 'amanhã' }, 'Informe a data e a hora de início.'],
      [{ startsAt: '2099-02-31T20:00' }, 'Informe a data e a hora de início.'],
      [{ startsAt: at(-24) }, 'A data de início precisa estar no futuro.'],
      [{ startsAt: at(-1) }, 'A data de início precisa estar no futuro.'],
      [{ venue: '' }, 'Informe o local do evento.'],
      [{ capacity: '0' }, 'A lotação precisa'],
      [{ capacity: '-3' }, 'A lotação precisa'],
      [{ capacity: '1.5' }, 'A lotação precisa'],
      [{ capacity: 'abc' }, 'A lotação precisa'],
      [{ capacity: '' }, 'A lotação precisa'],
      [{ price: '0' }, 'Informe um preço'],
      [{ price: '0,00' }, 'Informe um preço'],
      [{ price: '-10' }, 'Informe um preço'],
      [{ price: 'abc' }, 'Informe um preço'],
      [{ price: '1,234' }, 'Informe um preço'],
      [{ price: '' }, 'Informe um preço'],
    ];
    for (const [over, mensagem] of casos) {
      const res = await a('/org/events', { method: 'POST', form: valid(over) });
      assert.equal(res.status, 422, JSON.stringify(over));
      assert.ok(res.body.includes(mensagem), `${JSON.stringify(over)} -> mensagem ausente`);
    }
    assert.equal(await countEvents(), antes);
  });

  test('nome ou local acima de 200 caracteres tem mensagem própria; 200 exatos passam', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const antes = await countEvents();
    const nome = await a('/org/events', { method: 'POST', form: valid({ name: 'x'.repeat(201) }) });
    assert.equal(nome.status, 422);
    assert.ok(nome.body.includes('O nome deve ter no máximo 200 caracteres.'));
    const local = await a('/org/events', { method: 'POST', form: valid({ venue: 'y'.repeat(201) }) });
    assert.equal(local.status, 422);
    assert.ok(local.body.includes('O local deve ter no máximo 200 caracteres.'));
    assert.equal(await countEvents(), antes);
    await create(a, { name: 'x'.repeat(200) });
  });

  test('byte NUL em nome, local, id da URL, cadastro e login não causa 500', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const antes = await countEvents();
    const nome = await a('/org/events', { method: 'POST', form: valid({ name: 'a\u0000b' }) });
    assert.equal(nome.status, 422);
    assert.ok(nome.body.includes('Informe o nome do evento.'));
    assert.equal((await a('/org/events', { method: 'POST', form: valid({ venue: 'V\u0000' }) })).status, 422);
    assert.equal(await countEvents(), antes);

    const id = await create(a);
    assert.equal((await a('/org/events/a%00b')).status, 404);
    assert.equal((await a(`/org/events/${id}%00`, { method: 'POST', form: valid() })).status, 404);
    assert.equal((await a('/org/events/a%00b/publish', { method: 'POST' })).status, 404);

    const visitante = client();
    const cadastro = await visitante('/signup', { method: 'POST', form: { name: 'Fulano', email: 'a\u0000@b.co', password: 'catraca123' } });
    assert.equal(cadastro.status, 422);
    const login = await visitante('/login', { method: 'POST', form: { email: 'a\u0000@b.co', password: 'catraca123' } });
    assert.equal(login.status, 422);
  });

  test('quebra de linha em nome e local vira espaço; campo só com quebra de linha é vazio', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const id = await create(a, { name: `Linha\r\n${TAG}\nB`, venue: `${VENUE}\nSala` });
    const e = await row(id);
    assert.equal(e.name, `Linha ${TAG} B`);
    assert.equal(e.venue, `${VENUE} Sala`);
    const vazio = await a('/org/events', { method: 'POST', form: valid({ name: '\r\n' }) });
    assert.equal(vazio.status, 422);
    assert.ok(vazio.body.includes('Informe o nome do evento.'));
    const cadastro = await client()('/signup', { method: 'POST', form: { name: '\n', email: `q${Date.now()}@x.co`, password: 'catraca123' } });
    assert.equal(cadastro.status, 422);
    assert.ok(cadastro.body.includes('Informe o nome.'));
  });

  test('corpo ausente responde 422, não 500', async () => {
    const a = await loggedIn('org.a@catraca.test');
    assert.equal((await a('/org/events', { method: 'POST' })).status, 422);
  });

  test('o formulário reapresenta o que foi digitado, escapado', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const res = await a('/org/events', { method: 'POST', form: valid({ name: '"><script>x()</script>', capacity: '0' }) });
    assert.equal(res.status, 422);
    assert.ok(!res.body.includes('<script>x()'));
    assert.ok(res.body.includes('&quot;&gt;&lt;script&gt;x()'));
  });

  test('os três formatos de preço viram centavos inteiros', async () => {
    const a = await loggedIn('org.a@catraca.test');
    for (const [texto, centavos] of [['100', 10000], ['100,00', 10000], ['100.00', 10000], ['99,9', 9990], ['0,05', 5]]) {
      const id = await create(a, { price: texto });
      assert.equal((await row(id)).price_cents, centavos, texto);
    }
    assert.equal(parsePrice('2147483648'), null);
    assert.equal(parsePrice('99999999999'), null);
  });

  test('preço de R$ 1.000 ou mais: a gestão pré-preenche sem milhar e o formulário reenviado é aceito', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const id = await create(a, { price: '1350,50' });
    assert.equal((await row(id)).price_cents, 135050);
    const gestao = await a(`/org/events/${id}`);
    assert.ok(gestao.body.includes('name="price" inputmode="decimal" value="1350,50"'));
    assert.ok(gestao.body.includes('R$ 1.350,50'));
    const reenvio = await a(`/org/events/${id}`, { method: 'POST', form: valid({ price: '1350,50' }) });
    assert.equal(reenvio.status, 302);
    assert.equal((await row(id)).price_cents, 135050);
  });

  test('a data é lida como -03:00 e confere o calendário', () => {
    assert.equal(parseStart('2030-06-01T20:00').toISOString(), '2030-06-01T23:00:00.000Z');
    assert.equal(parseStart('2030-02-31T20:00'), null);
    assert.equal(parseStart('2030-06-01'), null);
  });

  test('editar grava os novos valores; data passada na edição é recusada e nada muda', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const id = await create(a);
    const dataNova = at(24 * 36);
    const novo = valid({ name: `Novo ${TAG}`, capacity: '4', price: '150', startsAt: dataNova });
    const ok = await a(`/org/events/${id}`, { method: 'POST', form: novo });
    assert.equal(ok.status, 302);
    assert.ok(ok.location.endsWith(`/org/events/${id}`));
    const e = await row(id);
    assert.deepEqual([e.name, e.capacity, e.price_cents], [`Novo ${TAG}`, 4, 15000]);

    const ruim = await a(`/org/events/${id}`, { method: 'POST', form: { ...novo, name: 'Outro', startsAt: at(-24) } });
    assert.equal(ruim.status, 422);
    assert.ok(ruim.body.includes('A data de início precisa estar no futuro.'));
    const depois = await row(id);
    assert.equal(depois.name, `Novo ${TAG}`);
    assert.equal(depois.starts_at.getTime(), e.starts_at.getTime());
    // A gestão volta com a data original no formulário.
    assert.ok((await a(`/org/events/${id}`)).body.includes(`value="${dataNova}"`));
  });

  test('publicar muda o rascunho para publicado e repetir não muda nada', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const id = await create(a);
    assert.ok((await a(`/org/events/${id}`)).body.includes(`/org/events/${id}/publish`));
    for (let i = 0; i < 2; i++) {
      const res = await a(`/org/events/${id}/publish`, { method: 'POST' });
      assert.equal(res.status, 302);
    }
    assert.equal((await row(id)).status, 'published');
    assert.ok(!(await a(`/org/events/${id}`)).body.includes(`/org/events/${id}/publish`));
  });

  test('evento cancelado não pode ser editado nem publicado (409)', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const id = await create(a);
    await pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [id]);
    assert.equal((await a(`/org/events/${id}`, { method: 'POST', form: valid({ name: 'Mudou' }) })).status, 409);
    assert.equal((await a(`/org/events/${id}/publish`, { method: 'POST' })).status, 409);
    const e = await row(id);
    assert.deepEqual([e.status, e.name], ['cancelled', `Evento ${TAG}`]);
  });
});

describe('F2 posse e acesso à área do organizador', () => {
  test('o organizador B recebe 404 sem dados na URL do evento de A (ler, editar, publicar)', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const b = await loggedIn('org.b@catraca.test');
    const id = await create(a, { name: `Secreto ${TAG}` });

    const ler = await b(`/org/events/${id}`);
    assert.equal(ler.status, 404);
    assert.ok(!ler.body.includes(TAG));
    assert.equal((await b(`/org/events/${id}`, { method: 'POST', form: valid({ name: 'Hack' }) })).status, 404);
    assert.equal((await b(`/org/events/${id}/publish`, { method: 'POST' })).status, 404);

    const e = await row(id);
    assert.deepEqual([e.status, e.name], ['draft', `Secreto ${TAG}`]);
    assert.ok(!(await b('/org')).body.includes(id));
    assert.ok((await a('/org')).body.includes(`/org/events/${id}`));
  });

  test('id inexistente responde 404 também para o dono', async () => {
    const a = await loggedIn('org.a@catraca.test');
    assert.equal((await a('/org/events/evt_inexistente')).status, 404);
  });

  test('o nome do evento é escapado na lista e na gestão', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const id = await create(a, { name: `<img src=x onerror=alert(1)> ${TAG}` });
    for (const path of ['/org', `/org/events/${id}`]) {
      const { body } = await a(path);
      assert.ok(!body.includes('<img src=x'), path);
      assert.ok(body.includes('&lt;img src=x onerror=alert(1)&gt;'), path);
    }
  });

  test('participante recebe 403 e visitante 302, e nada é criado', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const id = await create(a);
    const antes = await countEvents();
    const p = await loggedIn('participante@catraca.test');

    const criar = await p('/org/events', { method: 'POST', form: valid() });
    assert.equal(criar.status, 403);
    const gestao = await p(`/org/events/${id}`);
    assert.equal(gestao.status, 403);
    assert.ok(!gestao.body.includes(TAG));

    const visitante = client();
    for (const [path, method] of [['/org/events', 'POST'], [`/org/events/${id}`, 'GET'], [`/org/events/${id}/publish`, 'POST']]) {
      const res = await visitante(path, { method, form: method === 'POST' ? valid() : undefined });
      assert.equal(res.status, 302, path);
      assert.ok(res.location.endsWith('/login'), path);
    }
    assert.equal(await countEvents(), antes);
    assert.equal((await row(id)).status, 'draft');
  });
});

describe('F2 vitrine e página pública', () => {
  const publish = async (a, id) => assert.equal((await a(`/org/events/${id}/publish`, { method: 'POST' })).status, 302);
  // Linhas de HTML da vitrine que citam o texto.
  const lines = (body, text) => body.split('\n').filter((l) => l.includes(text));

  test('rascunho fica fora da vitrine e da página pública; publicado entra', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const visitante = client();
    const nome = `Rascunho ${TAG}`;
    const id = await create(a, { name: nome });
    assert.equal(lines((await visitante('/')).body, nome).length, 0);
    assert.equal((await visitante(`/events/${id}`)).status, 404);

    await publish(a, id);
    const vitrine = lines((await visitante('/')).body, nome);
    assert.equal(vitrine.length, 1);
    assert.ok(vitrine[0].includes(`href="/events/${id}"`));
    assert.equal((await visitante(`/events/${id}`)).status, 200);
  });

  test('a linha da vitrine traz nome, data, local e preço; a página pública, os mesmos dados', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const nome = `Dados ${TAG}`;
    const id = await create(a, { name: nome, price: '1350,5', startsAt: at(24 * 40) });
    await publish(a, id);
    const data = (await row(id)).starts_at;
    const dia = formatDateBr(data).slice(0, 10);
    const [linha] = lines((await client()('/')).body, nome);
    for (const parte of [nome, VENUE, 'R$ 1.350,50', dia]) assert.ok(linha.includes(parte), parte);
    const pagina = (await client()(`/events/${id}`)).body;
    for (const parte of [nome, VENUE, 'R$ 1.350,50', dia]) assert.ok(pagina.includes(parte), parte);
  });

  test('evento cancelado sai da vitrine e da página pública', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const visitante = client();
    const cancelado = await create(a, { name: `Cancelado ${TAG}` });
    await publish(a, cancelado);
    await pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [cancelado]);
    const { body } = await visitante('/');
    assert.equal(lines(body, `Cancelado ${TAG}`).length, 0);
    assert.equal((await visitante(`/events/${cancelado}`)).status, 404);
  });

  test('a vitrine ordena por data', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const tarde = await create(a, { name: `Tarde ${TAG}`, startsAt: at(24 * 60) });
    const cedo = await create(a, { name: `Cedo ${TAG}`, startsAt: at(24 * 50) });
    await publish(a, tarde);
    await publish(a, cedo);
    const { body } = await client()('/');
    assert.ok(body.indexOf(`Cedo ${TAG}`) < body.indexOf(`Tarde ${TAG}`));
  });

  test('id inexistente ou com byte NUL responde 404; nome é escapado na vitrine e na página', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const visitante = client();
    assert.equal((await visitante('/events/evt_inexistente')).status, 404);
    assert.equal((await visitante('/events/a%00b')).status, 404);
    const id = await create(a, { name: `<img src=x onerror=alert(1)> ${TAG}` });
    await publish(a, id);
    for (const path of ['/', `/events/${id}`]) {
      const { body } = await visitante(path);
      assert.ok(!body.includes('<img src=x'), path);
      assert.ok(body.includes('&lt;img src=x onerror=alert(1)&gt;'), path);
    }
  });

  test('o organizador B não vê o evento de A na lista nem recebe a página de gestão, mas o publicado é público', async () => {
    const a = await loggedIn('org.a@catraca.test');
    const b = await loggedIn('org.b@catraca.test');
    const id = await create(a, { name: `Do A ${TAG}` });
    await publish(a, id);
    assert.ok(!(await b('/org')).body.includes(id));
    assert.equal((await b(`/org/events/${id}`)).status, 404);
    assert.equal((await b(`/events/${id}`)).status, 200);
  });
});

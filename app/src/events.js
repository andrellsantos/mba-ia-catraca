const crypto = require('node:crypto');
const pool = require('./db');
const views = require('./views');
const { currentUser } = require('./auth');
const { showcase, publishedEvent } = require('./purchases');
const { panel } = require('./operations');

const INT4_MAX = 2147483647;
const MAX_TEXT = 200;
const OFFSET = '-03:00';

// Campo ausente, repetido, de outro tipo ou com byte NUL (que o Postgres recusa) vira texto vazio: cai na validação, nunca em 500.
// Quebra de linha vira espaço, para nome e local ficarem numa linha só na vitrine.
const field = (v) => (typeof v === 'string' && !v.includes('\u0000') ? v.replace(/[\r\n]+/g, ' ').trim() : '');

// "100", "100,00" ou "100.00" em reais -> centavos inteiros, sem ponto flutuante; null se inválido.
function parsePrice(text) {
  if (!/^\d+([.,]\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ''] = text.split(/[.,]/);
  if (whole.length > 8) return null;
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return cents > 0 && cents <= INT4_MAX ? cents : null;
}

// datetime-local ("AAAA-MM-DDTHH:mm") lido como -03:00; Date, ou null se não for um instante real (ex.: 31/02).
function parseStart(text) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text)) return null;
  const d = new Date(`${text}:00${OFFSET}`);
  return Number.isNaN(d.getTime()) || views.toInputDate(d) !== text ? null : d;
}

// Primeira falha, na ordem do formulário, vira { message, form }; sem falha, { form, data }.
function validate(body) {
  const b = body ?? {};
  const form = {
    name: field(b.name),
    startsAt: field(b.startsAt),
    venue: field(b.venue),
    capacity: field(b.capacity),
    price: field(b.price),
  };
  const fail = (message) => ({ message, form });

  if (!form.name) return fail('Informe o nome do evento.');
  if (form.name.length > MAX_TEXT) return fail(`O nome deve ter no máximo ${MAX_TEXT} caracteres.`);
  const startsAt = parseStart(form.startsAt);
  if (!startsAt) return fail('Informe a data e a hora de início.');
  if (startsAt.getTime() <= Date.now()) return fail('A data de início precisa estar no futuro.');
  if (!form.venue) return fail('Informe o local do evento.');
  if (form.venue.length > MAX_TEXT) return fail(`O local deve ter no máximo ${MAX_TEXT} caracteres.`);
  const capacity = /^\d{1,10}$/.test(form.capacity) ? Number(form.capacity) : 0;
  if (capacity < 1 || capacity > INT4_MAX) return fail('A lotação precisa ser um número inteiro de pelo menos 1.');
  const priceCents = parsePrice(form.price);
  if (priceCents === null) return fail('Informe um preço em reais maior que zero.');

  return { form, data: { name: form.name, startsAt, venue: form.venue, capacity, priceCents } };
}

// O cookie-session sempre devolve um objeto; as páginas esperam null para visitante.
const user = currentUser;

// Posse: só o dono acessa; quem não é dono recebe o mesmo 404 de evento inexistente.
async function ownEvent(id, ownerId) {
  if (id.includes('\u0000')) return undefined; // o Postgres recusa NUL em texto; id assim não existe
  const { rows } = await pool.query('SELECT * FROM events WHERE id = $1 AND owner_id = $2', [id, ownerId]);
  return rows[0];
}

async function ownEvents(ownerId) {
  const { rows } = await pool.query('SELECT * FROM events WHERE owner_id = $1 ORDER BY starts_at, id', [ownerId]);
  return rows;
}

function register(app) {
  const notFound = (req, res) => res.status(404).send(views.notFoundPage(user(req)));
  // Toda resposta da página de gestão leva o painel.
  const managePage = async (req, event, opts) => views.eventPage(user(req), event, { ...opts, panel: await panel(event) });
  const cancelled = async (req, res, event) =>
    res.status(409).send(await managePage(req, event, { message: 'Evento cancelado não pode ser alterado.' }));

  app.get('/', async (req, res) => {
    res.send(views.homePage(user(req), await showcase()));
  });

  app.get('/events/:id', async (req, res) => {
    const event = await publishedEvent(req.params.id);
    if (!event) return notFound(req, res);
    res.send(views.publicEventPage(user(req), event));
  });

  app.get('/org', async (req, res) => {
    res.send(views.orgPage(user(req), { events: await ownEvents(req.session.userId) }));
  });

  app.post('/org/events', async (req, res) => {
    const v = validate(req.body);
    if (!v.data) {
      const events = await ownEvents(req.session.userId);
      return res.status(422).send(views.orgPage(user(req), { events, message: v.message, form: v.form }));
    }
    const { name, startsAt, venue, capacity, priceCents } = v.data;
    const id = 'evt_' + crypto.randomBytes(6).toString('hex');
    await pool.query(
      'INSERT INTO events (id, owner_id, name, starts_at, venue, capacity, price_cents) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [id, req.session.userId, name, startsAt, venue, capacity, priceCents],
    );
    res.redirect(302, `/org/events/${id}`);
  });

  app.get('/org/events/:id', async (req, res) => {
    const event = await ownEvent(req.params.id, req.session.userId);
    if (!event) return notFound(req, res);
    res.send(await managePage(req, event));
  });

  app.post('/org/events/:id', async (req, res) => {
    const event = await ownEvent(req.params.id, req.session.userId);
    if (!event) return notFound(req, res);
    if (event.status === 'cancelled') return cancelled(req, res, event);
    const v = validate(req.body);
    if (!v.data) return res.status(422).send(await managePage(req, event, { message: v.message, form: v.form }));
    const { name, startsAt, venue, capacity, priceCents } = v.data;

    // Mesma trava de evento que a compra: a contagem de vagas ocupadas vale até o COMMIT, sem corrida edição x compra.
    const client = await pool.connect();
    let locked, occupied;
    try {
      await client.query('BEGIN');
      ({ rows: [locked] } = await client.query('SELECT * FROM events WHERE id = $1 AND owner_id = $2 FOR UPDATE', [event.id, req.session.userId]));
      if (locked.status !== 'cancelled') {
        ({ rows: [{ occupied }] } = await client.query(
          "SELECT count(*)::int AS occupied FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')",
          [event.id],
        ));
        if (capacity >= occupied) {
          await client.query(
            'UPDATE events SET name = $2, starts_at = $3, venue = $4, capacity = $5, price_cents = $6 WHERE id = $1',
            [event.id, name, startsAt, venue, capacity, priceCents],
          );
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    if (locked.status === 'cancelled') return cancelled(req, res, locked);
    if (capacity < occupied) {
      const message = `A lotação não pode ficar abaixo das vagas ocupadas (${occupied}).`;
      return res.status(422).send(await managePage(req, locked, { message, form: v.form }));
    }
    res.redirect(302, `/org/events/${event.id}`);
  });

  app.post('/org/events/:id/publish', async (req, res) => {
    const event = await ownEvent(req.params.id, req.session.userId);
    if (!event) return notFound(req, res);
    if (event.status === 'cancelled') return cancelled(req, res, event);
    // status <> 'cancelled': um cancelamento que entre depois da leitura acima não é desfeito.
    const { rowCount } = await pool.query(
      "UPDATE events SET status = 'published' WHERE id = $1 AND owner_id = $2 AND status <> 'cancelled'",
      [event.id, req.session.userId],
    );
    if (!rowCount) return cancelled(req, res, { ...event, status: 'cancelled' });
    res.redirect(302, `/org/events/${event.id}`);
  });
}

module.exports = { register, parsePrice, parseStart };

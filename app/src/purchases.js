const crypto = require('node:crypto');
const pool = require('./db');
const views = require('./views');
const { currentUser, requireParticipant } = require('./auth');
const { decide } = require('./gateway');

const OCCUPYING = "status IN ('pending', 'confirmed')"; // pendente e confirmado ocupam vaga; recusado, cancelado e estornado não
const CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

// Única conta de vagas: toda tela que mostra vagas passa por aqui (`occupied` vem das consultas abaixo).
const availableSeats = (e) => (e.status === 'cancelled' ? 0 : Math.max(0, e.capacity - e.occupied));

const withSeats = (e) => ({ ...e, seats: availableSeats(e) });
const SELECT_EVENT = `SELECT e.*, (SELECT count(*)::int FROM tickets t WHERE t.event_id = e.id AND t.${OCCUPYING}) AS occupied FROM events e`;

// Vitrine: todo evento publicado (rascunho e cancelado ficam de fora pelo status).
async function showcase() {
  const { rows } = await pool.query(`${SELECT_EVENT} WHERE e.status = 'published' ORDER BY e.starts_at, e.id`);
  return rows.map(withSeats);
}

async function publishedEvent(id) {
  if (id.includes('\u0000')) return undefined; // o Postgres recusa NUL em texto; id assim não existe
  const { rows } = await pool.query(`${SELECT_EVENT} WHERE e.id = $1 AND e.status = 'published'`, [id]);
  return rows[0] && withSeats(rows[0]);
}

const newCode = () => Array.from({ length: 8 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');

// Dentro da transação: a trava no evento serializa as compras dele, então a contagem abaixo vale até o COMMIT.
async function reserve(client, { eventId, buyerEmail, userId, cardNumber }) {
  const { rows } = await client.query('SELECT * FROM events WHERE id = $1 FOR UPDATE', [eventId]);
  const event = rows[0];
  if (!event || event.status !== 'published') return { error: 'event_not_available' };
  const { rows: count } = await client.query(
    `SELECT count(*)::int AS occupied FROM tickets WHERE event_id = $1 AND ${OCCUPYING}`,
    [eventId],
  );
  if (availableSeats({ ...event, occupied: count[0].occupied }) === 0) return { error: 'sold_out' };

  const { result, delayMs } = decide(cardNumber);
  for (;;) {
    const { rows: inserted } = await client.query(
      `INSERT INTO tickets (id, event_id, user_id, buyer_email, code, status, price_cents, gateway_result, gateway_due_at)
       VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, now() + $8::int * interval '1 millisecond')
       ON CONFLICT (code) DO NOTHING RETURNING *`,
      ['tkt_' + crypto.randomBytes(6).toString('hex'), eventId, userId, buyerEmail, newCode(), event.price_cents, result, delayMs],
    );
    if (inserted[0]) return { ticket: inserted[0] };
  }
}

// Compra de um ingresso (a vitrine e, depois, a API de parceiros chamam esta função).
// O cartão é validado antes de abrir a transação e nunca é gravado; a vaga é decidida dentro dela.
async function purchase({ eventId, buyerEmail, userId = null, cardNumber }) {
  if (typeof cardNumber !== 'string' || !/^\d{16}$/.test(cardNumber)) return { error: 'invalid_request' };
  if (typeof eventId !== 'string' || eventId.includes('\u0000')) return { error: 'event_not_available' };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await reserve(client, { eventId, buyerEmail, userId, cardNumber });
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function register(app) {
  const notFound = (req, res) => res.status(404).send(views.notFoundPage(currentUser(req)));
  // Só participante compra e vê ingressos: visitante vai ao login, organizador recebe 403.
  const participantOnly = [
    requireParticipant,
    (req, res, next) =>
      req.session.role === 'organizer'
        ? res.status(403).send(views.forbiddenPage(currentUser(req), 'Organizadores não compram ingressos.'))
        : next(),
  ];

  app.post('/events/:id/purchase', participantOnly, async (req, res) => {
    const { rows } = await pool.query('SELECT email FROM users WHERE id = $1', [req.session.userId]);
    if (!rows[0]) {
      req.session = null; // cookie de uma conta que não existe mais
      return res.redirect(302, '/login');
    }
    const { error, ticket } = await purchase({
      eventId: req.params.id,
      buyerEmail: rows[0].email,
      userId: req.session.userId,
      cardNumber: req.body?.cardNumber,
    });
    if (ticket) return res.redirect(302, '/me/tickets');
    if (error === 'event_not_available') return notFound(req, res);

    const event = await publishedEvent(req.params.id);
    if (!event) return notFound(req, res);
    if (error === 'sold_out') return res.status(409).send(views.publicEventPage(currentUser(req), event));
    res.status(422).send(views.publicEventPage(currentUser(req), event, { message: 'O número do cartão deve ter 16 dígitos.' }));
  });

  app.get('/me/tickets', participantOnly, async (req, res) => {
    const { rows } = await pool.query(
      `SELECT t.*, e.name AS event_name FROM tickets t JOIN events e ON e.id = t.event_id
       WHERE t.user_id = $1 ORDER BY t.created_at DESC, t.id`,
      [req.session.userId],
    );
    res.send(views.ticketsPage(currentUser(req), rows));
  });
}

module.exports = { register, purchase, availableSeats, showcase, publishedEvent };

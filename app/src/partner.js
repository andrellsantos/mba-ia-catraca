// API de parceiros (/api/partner): chave única no cabeçalho X-Api-Key, respostas sempre em JSON.
const crypto = require('node:crypto');
const express = require('express');
const pool = require('./db');
const { purchase, showcase } = require('./purchases');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();
// NUL fica de fora do e-mail: o Postgres recusa em texto e a resposta viraria 500.
const EMAIL = /^[^\s@\u0000]+@[^\s@\u0000]+\.[^\s@\u0000]+$/;

// SHA-256 dos dois lados: timingSafeEqual exige tamanhos iguais e o tempo não depende de onde a chave difere.
function requireKey(req, res, next) {
  const expected = process.env.PARTNER_API_KEY;
  const given = req.get('x-api-key'); // mais de um cabeçalho vira "a, b" e não bate com a chave
  if (expected && given !== undefined && crypto.timingSafeEqual(sha256(given), sha256(expected))) return next();
  res.status(401).json({ error: 'unauthorized' });
}

// "AAAA-MM-DDTHH:mm:ss-03:00": o horário de Brasília, como o organizador digitou.
const isoBrt = (d) => new Date(d.getTime() - 3 * 36e5).toISOString().slice(0, 19) + '-03:00';

const validBody = (b) =>
  b !== null && typeof b === 'object' && !Array.isArray(b) &&
  typeof b.buyerEmail === 'string' && b.buyerEmail.length <= 254 && EMAIL.test(b.buyerEmail) &&
  typeof b.cardNumber === 'string' && /^\d{16}$/.test(b.cardNumber);

function register(app) {
  const router = express.Router();
  router.use(requireKey, express.json());

  router.get('/events', async (req, res) => {
    const events = await showcase();
    res.json(events.map((e) => ({ id: e.id, name: e.name, startsAt: isoBrt(e.starts_at), priceCents: e.price_cents, availableSeats: e.seats })));
  });

  router.post('/events/:id/purchases', async (req, res) => {
    // Só vale corpo que chegou como JSON.
    if (!req.is('application/json') || !validBody(req.body)) return res.status(422).json({ error: 'invalid_request' });
    const { error, ticket } = await purchase({ eventId: req.params.id, buyerEmail: req.body.buyerEmail, cardNumber: req.body.cardNumber });
    if (ticket) return res.status(202).json({ ticketId: ticket.id, code: ticket.code, status: ticket.status });
    if (error === 'sold_out') return res.status(409).json({ error });
    res.status(404).json({ error: 'event_not_available' });
  });

  router.get('/tickets/:id', async (req, res) => {
    const { rows } = req.params.id.includes('\u0000')
      ? { rows: [] } // o Postgres recusa NUL em texto; id assim não existe
      : await pool.query('SELECT id, code, event_id, status, checked_in FROM tickets WHERE id = $1', [req.params.id]);
    const t = rows[0];
    if (!t) return res.status(404).json({ error: 'ticket_not_found' });
    res.json({ ticketId: t.id, code: t.code, eventId: t.event_id, status: t.status, checkedIn: t.checked_in });
  });

  // Rota ou método fora do contrato: JSON também (a chave já foi conferida acima).
  router.use((req, res) => res.status(404).json({ error: 'not_found' }));

  // Erro do parser de corpo (JSON malformado, grande demais...) é entrada do cliente: 422. O resto é 500 sem detalhe no corpo.
  router.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.status >= 400 && err.status < 500) return res.status(422).json({ error: 'invalid_request' });
    console.error(`api de parceiros falhou: ${err.message}`); // só a mensagem: nada de cabeçalhos nem corpo
    res.status(500).json({ error: 'internal_error' });
  });

  app.use('/api/partner', router);
}

module.exports = { register };

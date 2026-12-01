const pool = require('./db');
const views = require('./views');
const { currentUser } = require('./auth');
const { availableSeats } = require('./purchases');

// Resultados do check-in (R10); a página de gestão só os mostra na resposta do POST.
const MSG = {
  invalid: 'Ingresso inválido para este evento',
  cancelled: 'Evento cancelado',
  notConfirmed: 'Ingresso não confirmado',
  used: 'Ingresso já utilizado',
  ok: 'Entrada liberada',
};

// Painel: uma consulta só sobre os ingressos do evento; a receita soma o preço gravado em cada ingresso.
async function panel(event) {
  const { rows } = await pool.query(
    `SELECT count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
            count(*) FILTER (WHERE status = 'pending')::int AS pending,
            count(*) FILTER (WHERE status = 'confirmed' AND checked_in)::int AS checked_in,
            count(*) FILTER (WHERE status = 'refunded')::int AS refunded,
            coalesce(sum(price_cents) FILTER (WHERE status = 'confirmed'), 0)::bigint AS revenue
       FROM tickets WHERE event_id = $1`,
    [event.id],
  );
  const p = rows[0];
  return {
    confirmed: p.confirmed,
    pending: p.pending,
    checkedIn: p.checked_in,
    seats: availableSeats({ ...event, occupied: p.confirmed + p.pending }),
    revenueCents: Number(p.revenue),
    refunded: p.refunded,
  };
}

// Transação com a trava do evento do dono; `fn(client, event)` devolve o resultado, `undefined` se o evento não é do dono.
async function withOwnEvent(eventId, ownerId, fn) {
  if (eventId.includes('\u0000')) return undefined; // o Postgres recusa NUL em texto; id assim não existe
  const client = await pool.connect();
  let broken; // se o ROLLBACK falhar, a conexão é descartada em vez de voltar ao pool
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM events WHERE id = $1 AND owner_id = $2 FOR UPDATE', [eventId, ownerId]);
    const result = rows[0] && (await fn(client, rows[0]));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch((e) => { broken = e; });
    throw err;
  } finally {
    client.release(broken);
  }
}

// Primeira situação verdadeira da lista de R10 define a mensagem.
function checkIn(eventId, ownerId, code) {
  return withOwnEvent(eventId, ownerId, async (client, event) => {
    const { rows } = await client.query('SELECT * FROM tickets WHERE code = $1 AND event_id = $2', [code, event.id]);
    const ticket = rows[0];
    let message;
    if (!ticket) message = MSG.invalid;
    else if (event.status === 'cancelled') message = MSG.cancelled;
    else if (ticket.status !== 'confirmed') message = MSG.notConfirmed;
    else if (ticket.checked_in) message = MSG.used;
    else {
      await client.query('UPDATE tickets SET checked_in = true WHERE id = $1', [ticket.id]);
      message = MSG.ok;
    }
    return { event, message };
  });
}

// Evento primeiro, depois os ingressos em ordem fixa de id: a mesma ordem em toda transação reduz o risco de deadlock
// com o laço do gateway, que também atualiza ingressos do evento.
function cancelOnce(eventId, ownerId) {
  return withOwnEvent(eventId, ownerId, async (client, event) => {
    if (event.status !== 'published') return { event, conflict: true };
    await client.query(
      "SELECT id FROM tickets WHERE event_id = $1 AND status IN ('confirmed', 'pending') ORDER BY id FOR UPDATE",
      [event.id],
    );
    await client.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [event.id]);
    await client.query(
      `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END
        WHERE event_id = $1 AND status IN ('confirmed', 'pending')`,
      [event.id],
    );
    return { event };
  });
}

// Se o PostgreSQL abortar a transação por deadlock (40P01), tenta de novo, até 3 tentativas no total.
// A ordem única de travas (aqui e em settleDue) é o que evita o deadlock; a repetição é só a rede de segurança.
async function cancelEvent(eventId, ownerId) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await cancelOnce(eventId, ownerId);
    } catch (err) {
      if (err.code !== '40P01' || attempt >= 3) throw err;
    }
  }
}

function register(app) {
  const user = (req) => currentUser(req);
  const notFound = (req, res) => res.status(404).send(views.notFoundPage(user(req)));

  app.post('/org/events/:id/checkin', async (req, res) => {
    const raw = req.body?.code;
    const code = typeof raw === 'string' && !raw.includes('\u0000') ? raw.trim().toUpperCase() : '';
    const result = await checkIn(req.params.id, req.session.userId, code);
    if (!result) return notFound(req, res);
    res.send(views.eventPage(user(req), result.event, { panel: await panel(result.event), checkin: result.message }));
  });

  app.post('/org/events/:id/cancel', async (req, res) => {
    const result = await cancelEvent(req.params.id, req.session.userId);
    if (!result) return notFound(req, res);
    if (result.conflict) {
      const message = 'Só um evento publicado pode ser cancelado.';
      return res.status(409).send(views.eventPage(user(req), result.event, { panel: await panel(result.event), message }));
    }
    res.redirect(302, `/org/events/${result.event.id}`);
  });
}

module.exports = { register, panel };

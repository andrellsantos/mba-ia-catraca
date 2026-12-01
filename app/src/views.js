const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// Todo dado interpolado em HTML passa por aqui.
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function header(user) {
  if (!user) return '<a href="/login">Entrar</a> <a href="/signup">Cadastrar</a>';
  const org =
    user.role === 'organizer' ? '<a href="/org">Área do organizador</a> ' : '<a href="/me/tickets">Meus ingressos</a> ';
  return `${org}<span>${esc(user.name)}</span> <form method="post" action="/logout" style="display:inline"><button type="submit">Sair</button></form>`;
}

function layout(user, title, body) {
  return `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>${esc(title)} - Catraca</title></head>
<body>
<header><a href="/">Catraca</a> ${header(user)}</header>
<main>
<h1>${esc(title)}</h1>
${body}
</main>
</body>
</html>`;
}

function error(message) {
  return message ? `<p role="alert">${esc(message)}</p>` : '';
}

function loginPage(user, { message = '', email = '' } = {}) {
  return layout(user, 'Entrar', `${error(message)}
<form method="post" action="/login">
<label>E-mail <input name="email" type="email" value="${esc(email)}" required></label>
<label>Senha <input name="password" type="password" required></label>
<button type="submit">Entrar</button>
</form>`);
}

function signupPage(user, { message = '', name = '', email = '' } = {}) {
  return layout(user, 'Cadastrar', `${error(message)}
<form method="post" action="/signup">
<label>Nome <input name="name" value="${esc(name)}" required></label>
<label>E-mail <input name="email" type="email" value="${esc(email)}" required></label>
<label>Senha <input name="password" type="password" required></label>
<button type="submit">Cadastrar</button>
</form>`);
}

// Vitrine: uma linha de HTML por evento.
function homePage(user, events = []) {
  const items = events
    .map(
      (e) =>
        `<li><a href="/events/${esc(e.id)}">${esc(e.name)}</a> ${formatDateBr(e.starts_at)} ${esc(e.venue)} ${brl(e.price_cents)} ${seatsText(e)}</li>`,
    )
    .join('\n');
  return layout(user, 'Eventos', items ? `<ul>\n${items}\n</ul>` : '<p>Nenhum evento à venda.</p>');
}

// Vagas de um evento (`seats` vem de availableSeats): o número, ou o aviso de esgotado.
const seatsText = (e) => (e.seats > 0 ? `Vagas disponíveis: ${e.seats}` : 'Ingressos esgotados');

// Página pública de um evento publicado, com o formulário de compra enquanto houver vaga.
function publicEventPage(user, e, { message = '' } = {}) {
  const purchase =
    e.seats > 0
      ? `<form method="post" action="/events/${esc(e.id)}/purchase">
<label>Número do cartão <input name="cardNumber" inputmode="numeric" autocomplete="off" required></label>
<button type="submit">Comprar</button>
</form>`
      : '';
  return layout(
    user,
    e.name,
    `<p>${formatDateBr(e.starts_at)} em ${esc(e.venue)}, ${brl(e.price_cents)}</p>
<p>${seatsText(e)}</p>
${error(message)}
${purchase}`,
  );
}

const TICKET_LABEL = { pending: 'pendente', confirmed: 'confirmado', declined: 'recusado', cancelled: 'cancelado', refunded: 'estornado' };

// "Meus ingressos": uma linha por ingresso; os rótulos de status só aparecem nelas.
function ticketsPage(user, tickets = []) {
  const items = tickets
    .map((t) => `<li>${esc(t.event_name)} ${TICKET_LABEL[t.status]} ${esc(t.code)} ${brl(t.price_cents)}</li>`)
    .join('\n');
  return layout(user, 'Meus ingressos', items ? `<ul>\n${items}\n</ul>` : '<p>Você ainda não comprou ingressos.</p>');
}

// Fuso fixo -03:00 (sem horário de verão): instante -> "AAAA-MM-DDTHH:mm" e "dd/mm/aaaa HH:mm".
const toInputDate = (d) => new Date(d.getTime() - 3 * 36e5).toISOString().slice(0, 16);
const formatDateBr = (d) => {
  const t = toInputDate(d);
  return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} ${t.slice(11)}`;
};

// "R$ 1.350,00": sem Intl, que põe espaço não separável entre o símbolo e o valor.
const money = (cents) => `${Math.floor(cents / 100)}`.replace(/\B(?=(\d{3})+$)/g, '.') + ',' + String(cents % 100).padStart(2, '0');
const brl = (cents) => `R$ ${money(cents)}`;

const STATUS_LABEL = { draft: 'rascunho', published: 'publicado', cancelled: 'cancelado' };

// Campos do formulário de evento; `form` traz o que foi digitado (reapresentado em caso de erro).
function eventFields(form) {
  return `<label>Nome <input name="name" value="${esc(form.name)}" required></label>
<label>Data e hora <input name="startsAt" type="datetime-local" value="${esc(form.startsAt)}" required></label>
<label>Local <input name="venue" value="${esc(form.venue)}" required></label>
<label>Lotação <input name="capacity" inputmode="numeric" value="${esc(form.capacity)}" required></label>
<label>Preço (R$) <input name="price" inputmode="decimal" value="${esc(form.price)}" required></label>`;
}

const EMPTY_FORM = { name: '', startsAt: '', venue: '', capacity: '', price: '' };

function orgPage(user, { events = [], message = '', form = EMPTY_FORM } = {}) {
  const items = events
    .map(
      (e) =>
        `<li><a href="/org/events/${esc(e.id)}">${esc(e.name)}</a> (${STATUS_LABEL[e.status]}) ${formatDateBr(e.starts_at)}</li>`,
    )
    .join('\n');
  return layout(
    user,
    'Área do organizador',
    `<h2>Meus eventos</h2>
${items ? `<ul>\n${items}\n</ul>` : '<p>Você ainda não criou eventos.</p>'}
<h2>Novo evento</h2>
${error(message)}
<form method="post" action="/org/events">
${eventFields(form)}
<button type="submit">Criar evento</button>
</form>`,
  );
}

// `panel` vem de operations.panel; `checkin` é a mensagem do check-in recém-feito (só a resposta do POST a traz).
function eventPage(user, e, { message = '', form, panel, checkin = '' } = {}) {
  const values = form ?? {
    name: e.name,
    startsAt: toInputDate(e.starts_at),
    venue: e.venue,
    capacity: String(e.capacity),
    price: `${Math.floor(e.price_cents / 100)},${String(e.price_cents % 100).padStart(2, '0')}`, // sem milhar: o validador não aceita "1.350,50"
  };
  const publish =
    e.status === 'draft'
      ? `<form method="post" action="/org/events/${esc(e.id)}/publish"><button type="submit">Publicar</button></form>`
      : '';
  const edit =
    e.status === 'cancelled'
      ? ''
      : `<form method="post" action="/org/events/${esc(e.id)}">
${eventFields(values)}
<button type="submit">Salvar</button>
</form>`;
  const cancel =
    e.status === 'published'
      ? `<form method="post" action="/org/events/${esc(e.id)}/cancel"><button type="submit">Cancelar evento</button></form>`
      : '';
  const cancelledNote = e.status === 'cancelled' ? '<p>Este evento foi cancelado.</p>' : '';
  return layout(
    user,
    e.name,
    `${error(message)}
<p>Situação: ${STATUS_LABEL[e.status]}</p>
${cancelledNote}
<p>${formatDateBr(e.starts_at)} em ${esc(e.venue)}, ${brl(e.price_cents)}, lotação ${e.capacity}</p>
<h2>Painel</h2>
<ul>
<li>Confirmados: ${panel.confirmed}</li>
<li>Pendentes: ${panel.pending}</li>
<li>Check-ins: ${panel.checkedIn}</li>
<li>Vagas disponíveis: ${panel.seats}</li>
<li>Receita: ${brl(panel.revenueCents)}</li>
<li>Estornados: ${panel.refunded}</li>
</ul>
<h2>Check-in</h2>
<form method="post" action="/org/events/${esc(e.id)}/checkin">
<label>Código do ingresso <input name="code" autocomplete="off"></label>
<button type="submit">Registrar entrada</button>
</form>
${checkin ? `<p id="checkin-resultado">${esc(checkin)}</p>` : ''}
${publish}
${cancel}
${edit}`,
  );
}

function notFoundPage(user) {
  return layout(user, 'Não encontrado', '<p>Página não encontrada.</p>');
}

function forbiddenPage(user, message = 'Esta área é só para organizadores.') {
  return layout(user, 'Acesso negado', `<p>${esc(message)}</p>`);
}

module.exports = { esc, layout, loginPage, signupPage, homePage, publicEventPage, ticketsPage, orgPage, eventPage, notFoundPage, forbiddenPage, toInputDate, formatDateBr, brl };

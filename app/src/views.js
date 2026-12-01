const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// Todo dado interpolado em HTML passa por aqui.
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function header(user) {
  if (!user) return '<a href="/login">Entrar</a> <a href="/signup">Cadastrar</a>';
  const org = user.role === 'organizer' ? '<a href="/org">Área do organizador</a> ' : '';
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

function homePage(user) {
  return layout(user, 'Eventos', '<p>Nenhum evento publicado.</p>');
}

function orgPage(user) {
  return layout(user, 'Área do organizador', '');
}

function forbiddenPage(user) {
  return layout(user, 'Acesso negado', '<p>Esta área é só para organizadores.</p>');
}

module.exports = { esc, layout, loginPage, signupPage, homePage, orgPage, forbiddenPage };

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const pool = require('./db');
const views = require('./views');

const scrypt = promisify(crypto.scrypt);

// Formato salt:hash em hex (scrypt, sal aleatório por senha).
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scrypt(password, salt, 64)).toString('hex');
  return `${salt}:${hash}`;
}

async function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const expected = Buffer.from(hash, 'hex');
  const actual = await scrypt(password, salt, expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// Hash descartável: login de e-mail inexistente gasta o mesmo scrypt, para o tempo não revelar o cadastro.
const DUMMY_HASH =
  '1747c821e110cc1cc5f0450490331368:220f1ea77a48357b263e540306ee3670e821270d51dabcbf53336f2110c16eca208428f526a2b871aff5ba27cb96a3052325bb4a227764c28843859eeaf51e57';

// O papel vai no cookie assinado; não há tabela de sessões.
function currentUser(req) {
  return req.session && req.session.userId ? req.session : null;
}

function requireOrganizer(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.redirect(302, '/login');
  if (user.role !== 'organizer') return res.status(403).send(views.forbiddenPage(user));
  next();
}

function requireParticipant(req, res, next) {
  if (!currentUser(req)) return res.redirect(302, '/login');
  next();
}

function startSession(req, user) {
  req.session = { userId: user.id, name: user.name, role: user.role };
}

// Campo ausente, repetido, de outro tipo ou com byte NUL (que o Postgres recusa) vira texto vazio: cai na validação, nunca em 500.
const field = (v) => (typeof v === 'string' && !v.includes('\u0000') ? v : '');
const normalizeEmail = (v) => field(v).trim().toLowerCase();
const MAX = { name: 200, email: 254, password: 200 };

function register(app) {
  app.get('/health', (req, res) => res.type('text/plain').send('ok'));
  app.get('/', (req, res) => res.send(views.homePage(currentUser(req))));

  app.get('/signup', (req, res) => res.send(views.signupPage(currentUser(req))));
  app.post('/signup', async (req, res) => {
    const body = req.body ?? {};
    const name = field(body.name).trim();
    const email = normalizeEmail(body.email);
    const password = field(body.password);
    const fail = (message) =>
      res.status(422).send(views.signupPage(currentUser(req), { message, name, email }));

    if (!name) return fail('Informe o nome.');
    if (name.length > MAX.name) return fail(`O nome deve ter até ${MAX.name} caracteres.`);
    if (email.length > MAX.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Informe um e-mail válido.');
    if (password.length < 6) return fail('A senha deve ter ao menos 6 caracteres.');
    if (password.length > MAX.password) return fail(`A senha deve ter até ${MAX.password} caracteres.`);

    // O papel nunca vem do formulário: cadastro público é sempre participante.
    const user = { id: 'usr_' + crypto.randomBytes(6).toString('hex'), name, role: 'participant' };
    try {
      await pool.query(
        'INSERT INTO users (id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5)',
        [user.id, name, email, await hashPassword(password), user.role],
      );
    } catch (err) {
      if (err.code === '23505') return fail('Este e-mail já está cadastrado.');
      throw err;
    }
    startSession(req, user);
    res.redirect(302, '/');
  });

  app.get('/login', (req, res) => res.send(views.loginPage(currentUser(req))));
  app.post('/login', async (req, res) => {
    const body = req.body ?? {};
    const email = normalizeEmail(body.email);
    const password = field(body.password);
    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];
    const ok = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) {
      return res
        .status(422)
        .send(views.loginPage(currentUser(req), { message: 'E-mail ou senha inválidos.', email }));
    }
    startSession(req, user);
    res.redirect(302, user.role === 'organizer' ? '/org' : '/');
  });

  app.post('/logout', (req, res) => {
    req.session = null;
    res.redirect(302, '/');
  });

  // Todo o prefixo /org é só de organizador; as rotas de eventos (events.js) herdam a guarda.
  app.use('/org', requireOrganizer);
}

module.exports = { hashPassword, verifyPassword, requireOrganizer, requireParticipant, register };

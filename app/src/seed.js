const crypto = require('node:crypto');
const pool = require('./db');

// Formato salt:hash em hex (scrypt, sal aleatório por senha).
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

const USERS = [
  { name: 'Organizador A', email: 'org.a@catraca.test', role: 'organizer' },
  { name: 'Organizador B', email: 'org.b@catraca.test', role: 'organizer' },
  { name: 'Participante', email: 'participante@catraca.test', role: 'participant' },
];

async function seed() {
  for (const u of USERS) {
    await pool.query(
      `INSERT INTO users (id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, role = EXCLUDED.role`,
      ['usr_' + crypto.randomBytes(6).toString('hex'), u.name, u.email, hashPassword('catraca123'), u.role],
    );
  }
  console.log(`seed ok: ${USERS.length} usuarios`);
}

module.exports = { seed, hashPassword };

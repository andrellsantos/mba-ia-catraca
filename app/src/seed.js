const crypto = require('node:crypto');
const pool = require('./db');
const { hashPassword } = require('./auth');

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
      ['usr_' + crypto.randomBytes(6).toString('hex'), u.name, u.email, await hashPassword('catraca123'), u.role],
    );
  }
  console.log(`seed ok: ${USERS.length} usuarios`);
}

module.exports = { seed };

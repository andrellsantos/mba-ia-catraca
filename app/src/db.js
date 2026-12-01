const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Sem este handler, uma conexão ociosa derrubada pelo banco emite 'error' sem ouvinte e mata o processo.
pool.on('error', (err) => console.error(`conexao ociosa do pool falhou: ${err.message}`));

module.exports = pool;

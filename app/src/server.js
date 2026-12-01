const fs = require('node:fs');
const path = require('node:path');
const pool = require('./db');
const { seed } = require('./seed');
const app = require('./app');

async function main() {
  await pool.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  try {
    await seed();
  } catch (err) {
    console.error(`seed falhou: ${err.message}`);
    process.exit(1);
  }
  app.listen(3000, () => console.log('catraca ouvindo na porta 3000'));
}

main().catch((err) => {
  console.error(`boot falhou: ${err.message}`);
  process.exit(1);
});

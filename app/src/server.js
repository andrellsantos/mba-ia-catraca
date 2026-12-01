const fs = require('node:fs');
const path = require('node:path');
const pool = require('./db');
const { seed } = require('./seed');
const { startGatewayLoop } = require('./gateway');
const app = require('./app');

async function main() {
  await pool.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  try {
    await seed();
  } catch (err) {
    console.error(`seed falhou: ${err.message}`);
    process.exit(1);
  }
  const server = app.listen(3000, () => console.log('catraca ouvindo na porta 3000'));
  const stopGateway = startGatewayLoop();

  // Encerramento limpo: para o laço, deixa de aceitar conexões e fecha o pool antes de sair.
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    stopGateway();
    setTimeout(() => process.exit(1), 5000).unref(); // conexão que não fecha não prende o encerramento
    server.close(() => pool.end().finally(() => process.exit(0)));
    server.closeIdleConnections();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error(`boot falhou: ${err.message}`);
  process.exit(1);
});

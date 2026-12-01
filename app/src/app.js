const express = require('express');
const cookieSession = require('cookie-session');

if (!process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET ausente: defina a variável (o compose.yaml já traz um valor de desenvolvimento)');
}

const app = express();
app.disable('x-powered-by');

app.use(express.urlencoded({ extended: false }));
app.use(
  cookieSession({
    name: 'catraca',
    keys: [process.env.SESSION_SECRET],
    httpOnly: true,
    sameSite: 'lax',
  }),
);

require('./auth').register(app);
require('./events').register(app);
require('./purchases').register(app);
require('./operations').register(app);

module.exports = app;

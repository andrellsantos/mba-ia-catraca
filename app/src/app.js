const express = require('express');

const app = express();

app.get('/health', (req, res) => res.type('text/plain').send('ok'));

module.exports = app;

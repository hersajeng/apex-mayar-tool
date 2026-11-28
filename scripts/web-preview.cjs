// Web-only preview: no desktop changes and no Telegram scheduler.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createHandler, readApiKey } = require('../server');
const root = path.join(__dirname, '..');
const port = 3001;
const handler = createHandler({ apiKey: readApiKey() });
const assets = new Map([['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']], ['/styles.css', ['styles.css', 'text/css']]]);
const server = http.createServer((req, res) => {
  const asset = assets.get(new URL(req.url, `http://127.0.0.1:${port}`).pathname);
  if (req.method === 'GET' && ['localhost:3001', '127.0.0.1:3001'].includes(req.headers.host) && asset) {
    res.writeHead(200, { 'Content-Type': `${asset[1]}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
    res.end(fs.readFileSync(path.join(root, asset[0]), 'utf8').replaceAll('__APP_VERSION__', JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version));
  } else void handler(req, res);
});
server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? 'Port 3001 sedang dipakai.' : 'Preview gagal dimulai.'); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log('Web preview: http://localhost:3001 (refresh untuk melihat perubahan)'));

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { readSetting, readTelegramConfig } = require('./config');

const PORT = Number(process.env.PORT || 3000);
const API_ORIGIN = 'https://api.mayar.id';
const REQUEST_GAP_MS = 1300;
const PAGE_SIZE = 50;
const CACHE_MS = 5 * 60 * 1000;
// Change checks re-read this much before the last count, covering clock skew and
// records Mayar writes a little late; older or busier gaps fall back to a full recount.
const CHANGE_OVERLAP_MS = 10 * 60 * 1000;
const CHANGE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CHANGE_MAX_PAGES = 10;
const FONTS = ['familjen-grotesk-latin-500-normal', 'familjen-grotesk-latin-600-normal', 'ibm-plex-sans-latin-400-normal', 'jetbrains-mono-latin-400-normal'];
// The web shares the launcher's design tokens, fonts and icon from desktop/.
const ASSETS = new Map([
  ['/', ['text/html; charset=utf-8', 'index.html']],
  ['/styles.css', ['text/css; charset=utf-8', 'styles.css']],
  ['/app.js', ['text/javascript; charset=utf-8', 'app.js']],
  ['/tokens.css', ['text/css; charset=utf-8', 'desktop/tokens.css']],
  ['/base.css', ['text/css; charset=utf-8', 'desktop/base.css']],
  ['/icon.png', ['image/png', 'desktop/assets/icon.png']],
  ...FONTS.map(name => [`/fonts/${name}.woff2`, ['font/woff2', `desktop/assets/fonts/${name}.woff2`]])
].map(([route, [type, file]]) => {
  const raw = fs.readFileSync(path.join(__dirname, file));
  const body = type.includes('charset') ? raw.toString('utf8').replaceAll('__APP_VERSION__', require('./package.json').version) : raw;
  return [route, { type, body }];
}));

function readApiKey() {
  return readSetting('MAYAR_API_KEY');
}

// Plain text from an upstream value, capped so one odd record cannot bloat the page.
function text(value, max = 500) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '';
}

function createMayarClient({ apiKey, fetchImpl = fetch, requestGapMs = REQUEST_GAP_MS, cacheMs = CACHE_MS }) {
  let nextRequestAt = 0;
  const detailCache = new Map();
  const productPageCache = new Map();
  const transactionCache = new Map();
  const pendingTransactions = new Map();
  let snapshotVersion = 0;
  let recentCheck = null;

  // All endpoints share one queue, including retries and concurrent browser tabs.
  // Requests run one at a time with the shared gap. Someone waiting on screen
  // (the detail panel, the change check) goes ahead of background counting.
  const waiting = [];
  let sequence = 0;
  let pumping = false;
  async function pump() {
    if (pumping) return;
    pumping = true;
    while (waiting.length) {
      waiting.sort((a, b) => b.priority() - a.priority() || a.sequence - b.sequence);
      const job = waiting.shift();
      try { job.resolve(await job.run()); } catch (error) { job.reject(error); }
    }
    pumping = false;
  }
  function request(endpoint, params = {}, signal, priority = () => 0) {
    const level = typeof priority === 'function' ? priority : () => priority;
    return new Promise((resolve, reject) => {
      waiting.push({ run, priority: level, sequence: sequence++, resolve, reject });
      void pump();
    });
    async function run() {
      const url = new URL(endpoint, API_ORIGIN);
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        signal?.throwIfAborted();
        const wait = nextRequestAt - Date.now();
        if (wait > 0) await delay(wait, undefined, { signal });
        signal?.throwIfAborted();
        nextRequestAt = Date.now() + requestGapMs;
        const timeout = AbortSignal.timeout(20000);
        const response = await fetchImpl(url, {
          headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
          redirect: 'error',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout
        });
        if (response.status === 429) {
          const header = response.headers.get('retry-after');
          const seconds = header?.trim() ? Number(header) : NaN;
          const retryMs = Number.isFinite(seconds) && seconds >= 0
            ? seconds * 1000 : Date.parse(header) - Date.now();
          nextRequestAt = Math.max(nextRequestAt, Date.now() + (Number.isFinite(retryMs) ? Math.max(0, retryMs) : 60000));
          await response.body?.cancel();
          if (attempt < 2) continue;
        }
        if (!response.ok) throw new Error(`Mayar HTTP ${response.status}`);
        const body = await response.json();
        if (!body || (body.statusCode && Number(body.statusCode) >= 400)) {
          throw new Error('Invalid Mayar response');
        }
        return body;
      }
    }
  }

  // A browser reload within five minutes reuses catalog pages instead of
  // spending the shared Mayar allowance on them again.
  async function getProducts(page = 1, signal) {
    const cached = productPageCache.get(page);
    if (cached && cached.expiresAt > Date.now()) return cached.data;
    const data = await fetchProductPage(page, signal);
    productPageCache.set(page, { data, expiresAt: Date.now() + cacheMs });
    return data;
  }

  async function fetchProductPage(page, signal) {
    // The list fills before background counting continues.
    const body = await request('/hl/v1/product', { page, pageSize: PAGE_SIZE }, signal, 1);
    if (!Array.isArray(body.data) || typeof body.hasMore !== 'boolean' ||
        (body.page !== undefined && Number(body.page) !== page) ||
        (body.hasMore && body.data.length === 0)) throw new Error('Invalid product page');
    return {
      products: body.data.map((product) => {
        if (typeof product.id !== 'string' || !product.id) throw new Error('Invalid product ID');
        return {
          id: product.id,
          name: String(product.name || 'Produk tanpa nama'),
          status: String(product.status || '').toLowerCase(),
          createdAt: product.createdAt ?? null,
          // The v1 list's transactions array is not reliable as a count.
          // Counts and modal rows use the same verified transaction dataset.
          transactionCount: null
        };
      }),
      nextPage: body.hasMore ? page + 1 : null
    };
  }

  async function getProduct(id, signal) {
    const cached = detailCache.get(id);
    if (cached && cached.expiresAt > Date.now()) return cached.product;
    const body = await request(`/hl/v2/products/${encodeURIComponent(id)}`, {}, signal, 1);
    const product = body.data;
    if (!product || Array.isArray(product) || typeof product !== 'object') throw new Error('Invalid product detail');
    const detail = {
      id: product.id || id,
      name: product.name || 'Produk tanpa nama',
      type: product.type || '',
      status: product.status || '',
      amount: product.amount ?? null
    };
    detailCache.set(id, { product: detail, expiresAt: Date.now() + cacheMs });
    return detail;
  }

  async function collectTransactions(id, signal, priority = () => 0) {
    // Anything paid after the scan starts is caught by the next change check.
    const countedAt = Date.now();
    const rows = new Map();
    const cursors = new Set();
    let cursor;
    do {
      // No single-status filter: include both paid and settled. The reported
      // total can disagree with the rows, so never use it for our count.
      const body = await request(`/hl/v2/products/${encodeURIComponent(id)}/transactions`, {
        limit: PAGE_SIZE, startingAfter: cursor,
        fields: 'id,transactionId,paymentLinkTransactionId,status,createdAt,credit,amount,customer,paymentMethod,customeField'
      }, signal, priority);
      if (!Array.isArray(body.data) || typeof body.hasMore !== 'boolean') throw new Error('Invalid transaction page');
      for (const row of body.data) {
        const status = typeof row?.status === 'string' ? row.status.trim().toLowerCase() : '';
        if (status !== 'paid' && status !== 'settled') continue;
        const transactionId = row.transactionId || row.paymentLinkTransactionId || row.id;
        if (typeof transactionId !== 'string' || !transactionId) throw new Error('Invalid transaction ID');
        // Repeated rows/pages and a paid -> settled transition count once.
        if (rows.get(transactionId)?.status === 'settled') continue;
        rows.set(transactionId, {
          id: transactionId,
          createdAt: row.createdAt,
          amount: row.credit ?? row.amount ?? null,
          status,
          customerName: text(row.customer?.name),
          customerEmail: text(row.customer?.email),
          customerPhone: text(row.customer?.mobile),
          paymentMethod: text(row.paymentMethod),
          // Answers to the product's checkout form, in the order Mayar returns them.
          customFields: (Array.isArray(row.customeField) ? row.customeField : [])
            .filter(field => field && (field.key || field.name))
            .slice(0, 20)
            .map(field => ({ key: text(field.key || field.name, 100), label: text(field.name || field.key, 100), value: text(field.value) }))
        });
      }
      cursor = body.hasMore ? String(body.nextStartingAfter ?? '') : null;
      if (body.hasMore && (!/^\d{1,20}$/.test(cursor) || cursors.has(cursor) || !body.data.length)) {
        throw new Error('Invalid transaction cursor');
      }
      if (cursor) cursors.add(cursor);
    } while (cursor !== null);
    const transactions = [...rows.values()];
    return { transactions, transactionCount: transactions.length, version: ++snapshotVersion, countedAt };
  }

  // One change check answers for every product for 30 seconds.
  async function changesSince(since, signal) {
    if (recentCheck && recentCheck.since <= since && Date.now() - recentCheck.checkedAt < 30 * 1000) return recentCheck;
    const result = await getChangedProducts(since, signal);
    recentCheck = { since, checkedAt: result.checkedAt, full: result.full, changed: new Set(result.changed || []) };
    return recentCheck;
  }

  // An expired snapshot is still exact when Mayar recorded no new payment for the
  // product since it was taken: confirm that with one feed request, not a rescan.
  async function revalidate(id, cached, signal) {
    if (!Number.isSafeInteger(cached.data.countedAt) || Date.now() - cached.data.countedAt > CHANGE_MAX_AGE_MS) return null;
    try {
      const check = await changesSince(cached.data.countedAt, signal);
      if (check.full || check.changed.has(id) || transactionCache.get(id) !== cached) return null;
      cached.data = { ...cached.data, countedAt: check.checkedAt };
      cached.expiresAt = Date.now() + cacheMs;
      return cached.data;
    } catch (error) {
      if (signal?.aborted) throw error;
      return null;
    }
  }

  async function getTransactionSnapshot(id, signal, priority = 0) {
    signal?.throwIfAborted();
    const cached = transactionCache.get(id);
    if (cached && cached.expiresAt > Date.now()) return cached.data;
    if (cached) {
      const confirmed = await revalidate(id, cached, signal);
      if (confirmed) return confirmed;
    }
    let pending = pendingTransactions.get(id);
    if (!pending || pending.controller.signal.aborted) {
      pending = { controller: new AbortController(), users: 0, priority };
      const task = pending;
      task.promise = collectTransactions(id, task.controller.signal, () => task.priority).then((data) => {
        task.controller.signal.throwIfAborted();
        transactionCache.set(id, { data, expiresAt: Date.now() + cacheMs });
        return data;
      }).finally(() => {
        if (pendingTransactions.get(id) === task) pendingTransactions.delete(id);
      });
      pendingTransactions.set(id, task);
    }
    // Count and modal requests share the same work. Closing a modal must not
    // cancel another request still waiting for that product's count.
    // A detail panel joining a background count lifts the remaining pages.
    pending.priority = Math.max(pending.priority, priority);
    pending.users++;
    let onAbort;
    try {
      if (!signal) return await pending.promise;
      return await Promise.race([
        pending.promise,
        new Promise((_, reject) => {
          onAbort = () => reject(signal.reason);
          signal.addEventListener('abort', onAbort, { once: true });
          if (signal.aborted) onAbort();
        })
      ]);
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
      pending.users--;
      if (pending.users === 0 && pendingTransactions.get(id) === pending) pending.controller.abort();
    }
  }

  async function getProductPaidCount(id, signal) {
    const snapshot = await getTransactionSnapshot(id, signal);
    return { transactionCount: snapshot.transactionCount, version: snapshot.version, countedAt: snapshot.countedAt };
  }

  async function getProductTransactions(id, signal) {
    return getTransactionSnapshot(id, signal, 1);
  }

  // Which products received a paid or settled transaction since `since`, read from
  // Mayar's all-products feed (newest first). Usually one request instead of one per product.
  async function getChangedProducts(since, signal) {
    const checkedAt = Date.now();
    if (!Number.isSafeInteger(since) || since > checkedAt || checkedAt - since > CHANGE_MAX_AGE_MS) return { full: true, checkedAt };
    const startAt = since - CHANGE_OVERLAP_MS;
    const changed = new Set();
    const cursors = new Set();
    let cursor;
    let pages = 0;
    do {
      if (++pages > CHANGE_MAX_PAGES) return { full: true, checkedAt };
      const body = await request('/hl/v2/transactions', {
        startAt, endAt: checkedAt + 60 * 1000, limit: PAGE_SIZE, startingAfter: cursor,
        fields: 'id,status,createdAt,paymentLinkId,paymentLink'
      }, signal, 1);
      if (!Array.isArray(body.data) || typeof body.hasMore !== 'boolean') throw new Error('Invalid transaction page');
      for (const row of body.data) {
        const status = String(row?.status || '').trim().toLowerCase();
        if (status !== 'paid' && status !== 'settled') continue;
        const createdAt = Number(row.createdAt);
        if (Number.isFinite(createdAt) && createdAt < startAt) continue;
        const productId = row.paymentLinkId ?? row.paymentLink?.id;
        if (typeof productId !== 'string' || !productId) throw new Error('Invalid transaction product');
        changed.add(productId);
      }
      cursor = body.hasMore ? String(body.nextStartingAfter ?? '') : null;
      if (body.hasMore && (!/^\d{1,20}$/.test(cursor) || cursors.has(cursor) || !body.data.length)) {
        throw new Error('Invalid transaction cursor');
      }
      if (cursor) cursors.add(cursor);
    } while (cursor !== null);
    // A changed product must be recounted from Mayar, not from a cached snapshot.
    for (const id of changed) transactionCache.delete(id);
    return { full: false, changed: [...changed], checkedAt };
  }

  async function getHourlyTransactions(startAt, endAt, signal) {
    if (!Number.isSafeInteger(startAt) || !Number.isSafeInteger(endAt) || startAt >= endAt) {
      throw new Error('Invalid transaction window');
    }
    const rows = new Map();
    const cursors = new Set();
    let cursor;
    do {
      const body = await request('/hl/v2/transactions', {
        startAt, endAt, limit: PAGE_SIZE, startingAfter: cursor,
        fields: 'id,transactionId,paymentLinkTransactionId,status,createdAt,credit,amount,customer,paymentLink'
      }, signal);
      if (!Array.isArray(body.data) || typeof body.hasMore !== 'boolean') throw new Error('Invalid transaction page');
      for (const row of body.data) {
        const status = String(row?.status || '').trim().toLowerCase();
        if (!['paid', 'settled'].includes(status)) continue;
        const createdAt = typeof row.createdAt === 'number' ? row.createdAt
          : /^\d+$/.test(row.createdAt || '') ? Number(row.createdAt) : Date.parse(row.createdAt);
        if (!Number.isFinite(createdAt)) throw new Error('Invalid transaction time');
        // Enforce [start, end) locally, regardless of upstream boundary semantics.
        if (createdAt < startAt || createdAt >= endAt) continue;
        const id = row.transactionId || row.paymentLinkTransactionId || row.id;
        if (typeof id !== 'string' || !id) throw new Error('Invalid transaction ID');
        if (rows.get(id)?.status === 'settled') continue;
        rows.set(id, {
          id, status, createdAt, amount: row.credit ?? row.amount ?? null,
          customerName: row.customer?.name || '',
          customerPhone: row.customer?.mobile || '',
          product: row.paymentLink?.name || ''
        });
      }
      cursor = body.hasMore ? String(body.nextStartingAfter ?? '') : null;
      if (body.hasMore && (!/^\d{1,20}$/.test(cursor) || cursors.has(cursor) || !body.data.length)) {
        throw new Error('Invalid transaction cursor');
      }
      if (cursor) cursors.add(cursor);
    } while (cursor !== null);
    return [...rows.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  return { getProducts, getProduct, getProductPaidCount, getProductTransactions, getChangedProducts, getHourlyTransactions };
}

function publicError(error) {
  const status = /^Mayar HTTP (\d+)$/.exec(error.message)?.[1];
  if (status === '429') return 'Batas permintaan Mayar tercapai. Tunggu sebentar, lalu coba lagi.';
  if (status === '401' || status === '403') return 'Mayar menolak akses. Periksa API key di launcher atau .env.';
  if (error.name === 'TimeoutError') return 'Mayar terlalu lama merespons. Coba lagi.';
  return 'Tidak dapat mengambil data dari Mayar. Coba lagi.';
}

function createHandler({ apiKey, client = createMayarClient({ apiKey }) }) {
  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    const send = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(value));
    };
    const host = request.headers.host;
    const port = request.socket.localPort;
    if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) {
      send(403, { error: 'Forbidden' });
      return;
    }
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      send(405, { error: 'Method not allowed' });
      return;
    }
    const url = new URL(request.url, `http://${host}`);
    const asset = ASSETS.get(url.pathname);
    if (asset) {
      response.writeHead(200, { 'Content-Type': asset.type });
      response.end(asset.body);
      return;
    }
    const productRoute = /^\/api\/products\/([a-zA-Z0-9_-]{1,100})(\/(?:transactions|count))?$/.exec(url.pathname);
    if (url.pathname !== '/api/products' && url.pathname !== '/api/changes' && !productRoute) {
      send(404, { error: 'Not found' });
      return;
    }
    if (!apiKey) {
      send(503, { error: 'API key belum diisi. Atur melalui launcher atau MAYAR_API_KEY di .env.' });
      return;
    }
    const pageValue = url.searchParams.get('page') || '1';
    const sinceValue = url.searchParams.get('since') || '';
    if ((url.pathname === '/api/changes' && !/^\d{1,15}$/.test(sinceValue)) ||
        (url.pathname === '/api/products' && (!/^[1-9]\d{0,5}$/.test(pageValue))) ||
        url.searchParams.has('cursor')) {
      send(400, { error: 'Halaman tidak valid.' });
      return;
    }
    const controller = new AbortController();
    response.on('close', () => { if (!response.writableEnded) controller.abort(); });
    try {
      let data;
      if (url.pathname === '/api/changes') data = await client.getChangedProducts(Number(sinceValue), controller.signal);
      else if (!productRoute) data = await client.getProducts(Number(pageValue), controller.signal);
      else if (productRoute[2] === '/count') data = await client.getProductPaidCount(productRoute[1], controller.signal);
      else if (productRoute[2] === '/transactions') data = await client.getProductTransactions(productRoute[1], controller.signal);
      else data = await client.getProduct(productRoute[1], controller.signal);
      if (!response.destroyed) send(200, data);
    } catch (error) {
      if (!response.destroyed) send(502, { error: publicError(error) });
    }
  };
}

if (require.main === module) {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('PORT must be a valid port number.');
  const apiKey = readApiKey();
  const client = createMayarClient({ apiKey });
  const telegram = readTelegramConfig();
  const server = http.createServer(createHandler({ apiKey, client }));
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Apex Mayar tools: http://localhost:${PORT}`);
    if (telegram.enabled) {
      const { createHourlyNotifier } = require('./hourly-notifier');
      const { createTelegramClient } = require('./telegram');
      const notifier = createHourlyNotifier({ client, telegram: createTelegramClient(telegram), timeZone: telegram.timeZone, maxRetries: telegram.maxRetries });
      notifier.start();
      server.on('close', () => notifier.stop());
      console.log(`Hourly Telegram alerts enabled (${telegram.timeZone}, maximum ${telegram.maxRetries} retries).`);
    } else console.log('Hourly Telegram alerts disabled. See README.md to enable.');
  });
}

module.exports = { createHandler, createMayarClient, readApiKey };

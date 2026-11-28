const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const { createHandler, createMayarClient } = require('./server');

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json', ...headers }
});

test('catalog makes one v1 request and does not trust its transactions array as a count', async () => {
  const requests = [];
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async (url, options) => {
    requests.push(url);
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    return json({ statusCode: 200, page: 2, hasMore: true, data: [
      { id: 'p1', name: '<script>Product</script>', status: 'active', createdAt: 1700000000000, transactions: [{ id: 't1', customer: { email: 'private@example.com' } }, { id: 't2' }] },
      { id: 'p2', name: 'Empty array', status: 'inactive', transactions: [] },
      { id: 'p3', name: 'Missing field' }
    ] });
  } });
  const page = await client.getProducts(2);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].origin, 'https://api.mayar.id');
  assert.equal(requests[0].pathname, '/hl/v1/product');
  assert.equal(requests[0].searchParams.get('pageSize'), '50');
  assert.equal(requests[0].searchParams.get('page'), '2');
  assert.deepEqual(page, { products: [
    { id: 'p1', name: '<script>Product</script>', status: 'active', createdAt: 1700000000000, transactionCount: null },
    { id: 'p2', name: 'Empty array', status: 'inactive', createdAt: null, transactionCount: null },
    { id: 'p3', name: 'Missing field', status: '', createdAt: null, transactionCount: null }
  ], nextPage: 3 });
  assert.doesNotMatch(JSON.stringify(page), /private@example.com/);
  assert.deepEqual(await client.getProducts(2), page);
  assert.equal(requests.length, 1, 'a reload within the cache window does not call Mayar again');
});

test('count and modal share all paid and settled rows, ignoring incorrect totals and duplicate payments', async () => {
  const requests = [];
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async (url) => {
    requests.push(url);
    if (!url.pathname.endsWith('/transactions')) {
      return json({ data: { id: 'p1', name: 'Product', amount: 100, transactions: Array(100).fill({ id: 'unpaid' }) } });
    }
    assert.equal(url.searchParams.has('status'), false); // Do not exclude paid rows upstream.
    assert.equal(url.searchParams.get('limit'), '50');
    if (url.searchParams.has('startingAfter')) {
      assert.equal(url.searchParams.get('startingAfter'), '12345');
      return json({ total: 99, hasMore: false, data: [
        { id: 'balance-2', transactionId: 'payment-1', status: 'settled', credit: 100 },
        { id: 't3', status: ' PAID ', credit: 200 },
        { id: 't3', status: 'paid', credit: 200 }
      ] });
    }
    return json({ total: 0, hasMore: true, nextStartingAfter: '12345', data: [
      { id: 'balance-1', transactionId: 'payment-1', status: 'paid', credit: 100 },
      { id: 't2', status: 'settled', amount: 300, customer: { name: 'Buyer', email: 'buyer@example.com', mobile: 'private-phone' } },
      ...['created', 'pending', 'unpaid', 'failed', 'expired', 'refunded', undefined].map((status, index) => ({ id: `unpaid-${index}`, status }))
    ] });
  } });
  const detail = await client.getProduct('p1');
  assert.equal(Object.hasOwn(detail, 'transactionCount'), false);
  assert.deepEqual(await client.getProduct('p1'), detail);
  assert.equal(requests.length, 1);
  const [count, modal] = await Promise.all([client.getProductPaidCount('p1'), client.getProductTransactions('p1')]);
  assert.equal(requests.length, 3); // Shared scan, two upstream transaction pages.
  assert.equal(count.transactionCount, 3);
  assert.equal(count.transactionCount, modal.transactions.length);
  assert.equal(count.version, modal.version);
  assert.equal(modal.transactionCount, modal.transactions.length);
  assert.deepEqual(modal.transactions.map(row => row.status), ['settled', 'settled', 'paid']);
  assert.equal(modal.transactions[0].id, 'payment-1');
  assert.equal(modal.transactions[0].amount, 100);
  assert.equal(modal.transactions[1].amount, 300);
  assert.equal(modal.transactions[1].customerPhone, 'private-phone');
  assert.deepEqual(modal.transactions[1].customFields, []);
  assert.deepEqual(await client.getProductPaidCount('p1'), count);
  assert.deepEqual(await client.getProductTransactions('p1'), modal);
  assert.equal(requests.length, 3); // Reopening reuses exactly the same dataset.
});

test('zero paid rows is zero even if upstream total is nonzero; missing totals are irrelevant', async () => {
  for (const total of [undefined, null, 100]) {
    const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async () =>
      json({ total, data: [{ id: 'unpaid', status: 'pending' }], hasMore: false }) });
    const count = await client.getProductPaidCount('p1');
    const modal = await client.getProductTransactions('p1');
    assert.equal(count.transactionCount, 0);
    assert.deepEqual(modal.transactions, []);
  }
});

test('scans beyond unpaid-only pages and does not cache partial counts when a later page fails', async () => {
  let fail = true;
  let calls = 0;
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async (url) => {
    calls++;
    if (!url.searchParams.has('startingAfter')) {
      return json({ total: 50, data: [{ id: 'unpaid', status: 'pending' }], hasMore: true, nextStartingAfter: '12345' });
    }
    if (fail) return json({}, 500);
    return json({ total: 50, data: [{ id: 'paid', status: 'paid' }], hasMore: false });
  } });
  await assert.rejects(client.getProductPaidCount('p1'), /Mayar HTTP 500/);
  fail = false;
  assert.equal((await client.getProductPaidCount('p1')).transactionCount, 1);
  assert.equal(calls, 4);
});

test('rejects broken pagination or missing payment IDs rather than silently undercounting', async () => {
  for (const response of [
    { data: [{ id: 't1', status: 'paid' }], hasMore: true, nextStartingAfter: '12345' },
    { data: [], hasMore: true, nextStartingAfter: '12345' },
    { data: [{ id: 't1', status: 'paid' }], hasMore: true, nextStartingAfter: 'bad' }
  ]) {
    const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async () => json(response) });
    await assert.rejects(client.getProductPaidCount('p1'), /Invalid transaction cursor/);
  }
  const missingId = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async () =>
    json({ data: [{ status: 'paid' }], hasMore: false }) });
  await assert.rejects(missingId.getProductPaidCount('p1'), /Invalid transaction ID/);
  const empty = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async () =>
    json({ data: [], hasMore: true, page: 1 }) });
  await assert.rejects(empty.getProducts(1), /Invalid product page/);
});

test('closing a modal does not cancel a count request sharing its data', async () => {
  let release;
  let calls = 0;
  const blocked = new Promise(resolve => { release = resolve; });
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async () => {
    calls++;
    await blocked;
    return json({ data: [{ id: 't1', status: 'paid' }], hasMore: false });
  } });
  const controller = new AbortController();
  const modal = client.getProductTransactions('p1', controller.signal);
  const count = client.getProductPaidCount('p1');
  const rejected = assert.rejects(modal, { name: 'AbortError' });
  controller.abort();
  release();
  await rejected;
  assert.equal((await count).transactionCount, 1);
  assert.equal(calls, 1);
});

test('concurrent endpoints share rate pacing and retry 429 responses', async () => {
  const starts = [];
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 20, fetchImpl: async () => {
    starts.push(Date.now());
    if (starts.length === 1) return json({}, 429, { 'retry-after': '0.03' });
    return json({ data: [], hasMore: false });
  } });
  await Promise.all([client.getProducts(), client.getProductTransactions('p1')]);
  assert.equal(starts.length, 3);
  assert.ok(starts[1] - starts[0] >= 29);
  assert.ok(starts[2] - starts[1] >= 19);
});

test('aborted queued requests never call Mayar and do not block later requests', async () => {
  let calls = 0;
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async () => {
    calls++;
    if (calls === 1) await blocked;
    return json({ data: [], hasMore: false });
  } });
  const first = client.getProducts();
  const controller = new AbortController();
  const cancelled = client.getProductTransactions('p1', controller.signal);
  const rejected = assert.rejects(cancelled, { name: 'AbortError' });
  controller.abort();
  release();
  await Promise.all([first, rejected]);
  await client.getProducts(2);
  assert.equal(calls, 2);
});

test('HTTP page loads immediately and API routes fetch only requested resources', async (t) => {
  const calls = [];
  const client = {
    getProducts: async (page) => { calls.push(['list', page]); return { products: [{ id: 'p1', name: 'Product', transactionCount: 2 }], nextPage: null }; },
    getProduct: async (id) => { calls.push(['detail', id]); return { id, name: 'Product', transactionCount: 2 }; },
    getProductPaidCount: async (id) => { calls.push(['count', id]); return { transactionCount: 2 }; },
    getProductTransactions: async (id) => { calls.push(['transactions', id]); return { transactions: [], transactionCount: 0, version: 1 }; }
  };
  const server = http.createServer(createHandler({ apiKey: 'secret-key', client }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const landing = await fetch(base);
  const html = await landing.text();
  assert.equal(landing.status, 200);
  assert.equal(calls.length, 0);
  assert.doesNotMatch(html, /type="date"|secret-key|Total penjualan/);
  assert.match(html, /count-status/);
  assert.match(html, /product-options|product-search/);
  assert.match(html, /copy-products/);
  assert.match(landing.headers.get('content-security-policy'), /connect-src 'self'/);
  for (const [route, type] of [['/styles.css', 'text/css'], ['/app.js', 'text/javascript'], ['/tokens.css', 'text/css'], ['/base.css', 'text/css'], ['/icon.png', 'image/png'], ['/fonts/ibm-plex-sans-latin-400-normal.woff2', 'font/woff2']]) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith(type));
  }
  const list = await fetch(base + '/api/products?page=2');
  assert.equal(list.status, 200);
  assert.deepEqual(calls, [['list', 2]]);
  assert.equal((await list.json()).products[0].transactionCount, 2);
  await fetch(base + '/api/products/p1');
  await fetch(base + '/api/products/p1/transactions');
  const count = await fetch(base + '/api/products/p1/count');
  assert.equal(count.status, 200);
  assert.deepEqual(await count.json(), { transactionCount: 2 });
  assert.deepEqual(calls, [['list', 2], ['detail', 'p1'], ['transactions', 'p1'], ['count', 'p1']]);
  assert.equal((await fetch(base + '/api/products?page=-1')).status, 400);
  assert.equal((await fetch(base + '/api/products/p1/transactions?cursor=bad')).status, 400);
  assert.equal((await fetch(base + '/.env')).status, 404);
  assert.equal((await fetch(base + '/.data/telegram-hourly.json')).status, 404);
  assert.equal((await fetch(base + '/config.js')).status, 404);
  assert.equal((await fetch(base + '/api/products', { method: 'POST' })).status, 405);
  assert.equal(calls.length, 4);
  assert.equal(list.headers.get('cache-control'), 'no-store');
});

test('change check reads the all-products feed once and names only products with new paid rows', async () => {
  const requests = [];
  const now = Date.now();
  const since = now - 60 * 60 * 1000;
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async (url) => {
    requests.push(url);
    if (url.pathname === '/hl/v2/transactions') return json({ hasMore: false, data: [
      { id: 'a', status: 'settled', createdAt: now - 1000, paymentLinkId: 'p1' },
      { id: 'b', status: 'paid', createdAt: now - 2000, paymentLink: { id: 'p2' } },
      { id: 'c', status: 'unpaid', createdAt: now - 3000, paymentLinkId: 'p3' },
      { id: 'd', status: 'paid', createdAt: since - 11 * 60 * 1000, paymentLinkId: 'p4' }
    ] });
    return json({ hasMore: false, data: [{ id: 't1', status: 'paid', createdAt: now }] });
  } });
  await client.getProductPaidCount('p1');
  const result = await client.getChangedProducts(since);
  assert.equal(result.full, false);
  assert.deepEqual(result.changed.sort(), ['p1', 'p2']);
  assert.ok(result.checkedAt >= now);
  const feed = requests.find(url => url.pathname === '/hl/v2/transactions');
  assert.equal(Number(feed.searchParams.get('startAt')), since - 10 * 60 * 1000, 'a ten-minute overlap covers clock skew');
  const before = requests.length;
  await client.getProductPaidCount('p1');
  assert.equal(requests.length, before + 1, 'a changed product is recounted, not served from cache');
  assert.equal((await client.getChangedProducts(now - 8 * 24 * 60 * 60 * 1000)).full, true, 'a stale snapshot asks for a full recount');
  assert.equal((await client.getChangedProducts(now + 60 * 1000)).full, true);
});

test('change check gives up after ten pages rather than spending the allowance', async () => {
  let calls = 0;
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async () => {
    calls++;
    return json({ hasMore: true, nextStartingAfter: String(1700000000000 - calls), data: [{ id: `t${calls}`, status: 'paid', createdAt: Date.now(), paymentLinkId: 'p1' }] });
  } });
  assert.equal((await client.getChangedProducts(Date.now() - 1000)).full, true);
  assert.equal(calls, 10);
});

test('the changes route validates since and forwards it to the client', async (t) => {
  const seen = [];
  const client = { getChangedProducts: async (since) => { seen.push(since); return { full: false, changed: ['p1'], checkedAt: 5 }; } };
  const server = http.createServer(createHandler({ apiKey: 'secret-key', client }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.deepEqual(await (await fetch(`${base}/api/changes?since=1700000000000`)).json(), { full: false, changed: ['p1'], checkedAt: 5 });
  assert.deepEqual(seen, [1700000000000]);
  for (const bad of ['', '?since=', '?since=abc', '?since=-1']) assert.equal((await fetch(`${base}/api/changes${bad}`)).status, 400);
});

test('transactions carry phone, payment method and checkout form answers as plain text', async () => {
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async (url) => {
    assert.match(url.searchParams.get('fields'), /paymentMethod/);
    assert.match(url.searchParams.get('fields'), /customeField/);
    return json({ hasMore: false, data: [{ id: 't1', status: 'paid', credit: 10, paymentMethod: 'QRIS',
      customer: { name: 'Buyer', email: 'b@example.com', mobile: '0812' },
      customeField: [{ key: 'univ', name: 'Asal universitas', value: 'UI' }, { name: 'Angkatan', value: 2020 }, null, { value: 'no key' }] }] });
  } });
  const [row] = (await client.getProductTransactions('p1')).transactions;
  assert.equal(row.customerPhone, '0812');
  assert.equal(row.paymentMethod, 'QRIS');
  assert.deepEqual(row.customFields, [{ key: 'univ', label: 'Asal universitas', value: 'UI' }, { key: 'Angkatan', label: 'Angkatan', value: '2020' }]);
});

test('an expired snapshot is confirmed with one shared feed request instead of a rescan', async () => {
  const calls = [];
  let changed = [];
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, cacheMs: 0, fetchImpl: async (url) => {
    calls.push(url.pathname);
    if (url.pathname === '/hl/v2/transactions') return json({ hasMore: false, data: changed.map((id, i) => ({ id: `n${i}`, status: 'paid', createdAt: Date.now(), paymentLinkId: id })) });
    return json({ hasMore: false, data: [{ id: 't1', status: 'paid', createdAt: 1 }] });
  } });
  await client.getProductPaidCount('p1');
  await client.getProductPaidCount('p2');
  assert.deepEqual(calls, ['/hl/v2/products/p1/transactions', '/hl/v2/products/p2/transactions']);
  calls.length = 0;
  const confirmed = await client.getProductTransactions('p1');
  await client.getProductPaidCount('p2');
  assert.deepEqual(calls, ['/hl/v2/transactions'], 'one feed request confirms both products');
  assert.equal(confirmed.transactionCount, 1);
  calls.length = 0;
  changed = ['p1'];
  await new Promise(resolve => setTimeout(resolve, 5));
  const client2 = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, cacheMs: 0, fetchImpl: async (url) => {
    calls.push(url.pathname);
    if (url.pathname === '/hl/v2/transactions') return json({ hasMore: false, data: changed.map((id, i) => ({ id: `n${i}`, status: 'paid', createdAt: Date.now(), paymentLinkId: id })) });
    return json({ hasMore: false, data: [{ id: 't1', status: 'paid', createdAt: 1 }] });
  } });
  await client2.getProductPaidCount('p1');
  calls.length = 0;
  await client2.getProductPaidCount('p1');
  assert.deepEqual(calls, ['/hl/v2/transactions', '/hl/v2/products/p1/transactions'], 'a product with a new payment is rescanned');
});

test('the detail panel goes ahead of background counting in the shared queue', async () => {
  const order = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const client = createMayarClient({ apiKey: 'test-key', requestGapMs: 0, fetchImpl: async (url) => {
    order.push(url.pathname);
    if (order.length === 1) await gate;
    if (url.pathname.endsWith('/transactions')) return json({ hasMore: false, data: [] });
    return json({ data: { id: 'p9', name: 'Detail' } });
  } });
  const counts = ['p1', 'p2', 'p3'].map(id => client.getProductPaidCount(id));
  await new Promise(resolve => setImmediate(resolve));
  const detail = client.getProduct('p9');
  release();
  await Promise.all([...counts, detail]);
  assert.deepEqual(order, ['/hl/v2/products/p1/transactions', '/hl/v2/products/p9', '/hl/v2/products/p2/transactions', '/hl/v2/products/p3/transactions']);
});

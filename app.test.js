const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');

// Minimal DOM for exercising the real browser script without adding packages.
class Element {
  constructor(tag = 'div') {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.listeners = new Map();
    this.textContent = '';
    this.className = '';
    this.value = '';
    this.open = false;
  }
  append(...items) {
    for (const item of items) {
      if (item.tag === 'fragment') this.append(...item.children);
      else { this.children.push(item); item.parent = this; }
    }
  }
  replaceChildren(...items) { this.children = []; this.append(...items); }
  setAttribute() {}
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
  focus() {}
  matches(selector) { const key = { '[data-product-id]': 'productId', '[data-pin-id]': 'pinId', '[data-email]': 'email' }[selector]; return key ? Boolean(this.dataset[key]) : this.tag === selector; }
  closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector); }
  contains(target) { return target === this || this.children.some(child => child.contains(target)); }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  addEventListener(type, fn, options) {
    const listeners = this.listeners.get(type) || [];
    listeners.push({ fn, once: options?.once });
    this.listeners.set(type, listeners);
  }
  async emit(type, event = {}) {
    const listeners = [...(this.listeners.get(type) || [])];
    this.listeners.set(type, listeners.filter(listener => !listener.once));
    await Promise.all(listeners.map(listener => listener.fn({ target: this, ...event })));
  }
  showModal() { this.open = true; }
}

async function until(check) {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (check()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(check(), 'browser script did not reach the expected state');
}

test('modal, table and copied total agree across pagination and a delayed old count response', async () => {
  const elements = new Map([...fs.readFileSync('index.html', 'utf8').matchAll(/id="([^"]+)"/g)]
    .map((match) => [match[1], new Element()]));
  const byId = id => elements.get(id);
  byId('product-picker').append(byId('product-search'), byId('product-options'), byId('selection-label'));
  const document = new Element('document');
  document.body = new Element('body');
  document.getElementById = byId;
  document.createElement = tag => new Element(tag);
  document.createElementNS = (_, tag) => new Element(tag);
  document.createDocumentFragment = () => new Element('fragment');
  const window = new Element('window');
  window.location = { href: 'http://localhost:3000/' };
  window.history = { replaceState: (_, __, url) => { window.location.href = String(url); } };
  let releaseCount;
  const countGate = new Promise(resolve => { releaseCount = resolve; });
  let countStarted = false;
  let transactionRequests = 0;
  let copied;
  const rows = Array.from({ length: 65 }, (_, i) => ({
    id: `t${i}`, customerEmail: i === 64 ? 'last@example.com' : 'same@example.com', status: i % 2 ? 'paid' : 'settled', amount: 100, createdAt: 1700000000000
  }));
  const context = vm.createContext({
    document, window, URL, URLSearchParams, AbortController, Intl, setTimeout: () => 0, clearTimeout: () => {},
    navigator: { clipboard: { writeText: async text => { copied = text; } } },
    fetch: async (url) => {
      let data;
      if (url.startsWith('/api/products?page=')) {
        data = { products: [{ id: 'p1', name: 'Produk A', status: 'active', transactionCount: null }], nextPage: null };
      } else if (url.endsWith('/count')) {
        countStarted = true;
        data = await countGate;
      } else if (url.endsWith('/transactions')) {
        transactionRequests++;
        data = { transactions: rows, transactionCount: 65, version: 2 };
      } else {
        data = { name: 'Produk A', transactionCount: 999 }; // Metadata must not overwrite the count.
      }
      return { ok: true, json: async () => data };
    }
  });
  vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);
  await until(() => countStarted);
  assert.equal(vm.runInContext("matchesSearch('Tryout Mata November', 'tryout nov')", context), true);
  assert.equal(vm.runInContext("matchesSearch('Tryout Mata November', ' NOV  tryout ')", context), true);
  assert.equal(vm.runInContext("matchesSearch('Tryout Mata November', 'tryout des')", context), false);
  for (const query of ['trynov', 'tynov', 'TRY NOV', '']) assert.equal(vm.runInContext(`matchesSearch('Tryout Mata November', '${query}')`, context), true);
  for (const query of ['xyz', 'novtry', 'tydes']) assert.equal(vm.runInContext(`matchesSearch('Tryout Mata November', '${query}')`, context), false);
  vm.runInContext(`
    products.set('old', {id:'old', name:'Z lama', status:'active', createdAt:1700000000, countState:'done'});
    products.set('new', {id:'new', name:'A baru', status:'active', createdAt:'2026-11-01T00:00:00Z', countState:'done'});
  `, context);
  assert.equal(vm.runInContext("visibleProducts().map(p => p.id).join(',')", context), 'new,old,p1');
  byId('product-sort').value = 'oldest';
  await byId('product-sort').emit('change');
  assert.equal(vm.runInContext("visibleProducts().map(p => p.id).join(',')", context), 'old,new,p1');
  const newPin = byId('products-body').querySelectorAll('[data-pin-id]').find(button => button.dataset.pinId === 'new');
  await byId('products-body').emit('click', { target: newPin });
  assert.equal(vm.runInContext("visibleProducts()[0].id", context), 'new');
  vm.runInContext("products.delete('old'); products.delete('new'); pinned.clear(); renderProducts();", context);

  const button = byId('products-body').querySelector('[data-product-id]');
  await byId('products-body').emit('click', { target: button });
  await until(() => byId('transactions-body').children.length === 50);
  assert.equal(byId('transaction-total').textContent, '65 transaksi lunas');
  await byId('copy-emails').emit('click');
  assert.equal(copied, 'same@example.com, last@example.com');
  await byId('transactions-body').emit('click', { target: byId('transactions-body').querySelector('[data-email]') });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(copied, 'same@example.com');
  assert.match(byId('transaction-status').textContent, /50 dari 65/);
  assert.equal(button.closest('tr').children[1].textContent, '65');
  releaseCount({ transactionCount: 1, version: 1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(button.closest('tr').children[1].textContent, '65');
  assert.equal(byId('transaction-total').textContent, '65 transaksi lunas');
  await byId('more-transactions').emit('click');
  assert.equal(byId('transactions-body').children.length, 65);
  assert.match(byId('transaction-status').textContent, /65 dari 65/);
  assert.equal(byId('more-transactions').hidden, true);
  assert.equal(transactionRequests, 1); // More rows use the same dataset.
  await byId('copy-products').emit('click');
  assert.equal(copied, '1. Produk A: 65');
  byId('product-picker').open = true;
  await document.emit('click', { target: byId('product-search') });
  assert.equal(byId('product-picker').open, true);
  await document.emit('click', { target: byId('copy-products') });
  assert.equal(byId('product-picker').open, false);
});

test('a cached catalog is usable before Mayar answers, then replaced by fresh data', async () => {
  const elements = new Map([...fs.readFileSync('index.html', 'utf8').matchAll(/id="([^"]+)"/g)]
    .map((match) => [match[1], new Element()]));
  const byId = id => elements.get(id);
  const document = new Element('document');
  document.body = new Element('body');
  document.getElementById = byId;
  document.createElement = tag => new Element(tag);
  document.createElementNS = (_, tag) => new Element(tag);
  document.createDocumentFragment = () => new Element('fragment');
  const storage = new Map([['apex-catalog-cache', JSON.stringify({ version: 1, savedAt: 1, products: [
    { id: 'p1', name: 'Produk A', status: 'active', createdAt: null, transactionCount: 40 },
    { id: 'gone', name: 'Produk dihapus', status: 'active', createdAt: null, transactionCount: 3 }
  ] })]]);
  const window = new Element('window');
  window.location = { href: 'http://localhost:3000/' };
  window.history = { replaceState: (_, __, url) => { window.location.href = String(url); } };
  window.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  let releaseCatalog, releaseCount, copied;
  const catalogGate = new Promise(resolve => { releaseCatalog = resolve; });
  const countGate = new Promise(resolve => { releaseCount = resolve; });
  const context = vm.createContext({
    document, window, URL, URLSearchParams, AbortController, Intl, setTimeout: () => 0, clearTimeout: () => {},
    navigator: { clipboard: { writeText: async text => { copied = text; } } },
    fetch: async (url) => {
      const data = url.startsWith('/api/products?page=') ? await catalogGate : url.endsWith('/count') ? await countGate : {};
      return { ok: true, json: async () => data };
    }
  });
  vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);
  const countCell = () => byId('products-body').querySelector('[data-product-id]').closest('tr').children[1];
  // Usable at once: the table, the stored count and copy, with no Mayar answer yet.
  assert.equal(vm.runInContext("visibleProducts().map(p => p.id).join(',')", context), 'p1,gone');
  assert.equal(countCell().textContent, '40');
  assert.match(byId('count-status').textContent, /jumlah tersimpan/);
  await byId('copy-products').emit('click');
  assert.equal(copied, '1. Produk A: 40\n2. Produk dihapus: 3');
  releaseCatalog({ products: [{ id: 'p1', name: 'Produk A', status: 'active', transactionCount: null }], nextPage: null });
  await until(() => !vm.runInContext("products.has('gone')", context));
  releaseCount({ transactionCount: 42, version: 1 });
  await until(() => countCell().textContent === '42');
  assert.equal(byId('count-status').textContent, '');
  const saved = JSON.parse(storage.get('apex-catalog-cache'));
  assert.deepEqual(saved.products.map(p => [p.id, p.transactionCount]), [['p1', 42]]);
});

test('saved counts for unchanged products are kept; only changed products are recounted', async () => {
  const elements = new Map([...fs.readFileSync('index.html', 'utf8').matchAll(/id="([^"]+)"/g)]
    .map((match) => [match[1], new Element()]));
  const byId = id => elements.get(id);
  const document = new Element('document');
  document.body = new Element('body');
  document.getElementById = byId;
  document.createElement = tag => new Element(tag);
  document.createElementNS = (_, tag) => new Element(tag);
  document.createDocumentFragment = () => new Element('fragment');
  const storage = new Map([['apex-catalog-cache', JSON.stringify({ version: 1, savedAt: 1, products: [
    { id: 'p1', name: 'Produk A', status: 'active', createdAt: null, transactionCount: 40, countedAt: 1000 },
    { id: 'p2', name: 'Produk B', status: 'active', createdAt: null, transactionCount: 7, countedAt: 2000 }
  ] })]]);
  const window = new Element('window');
  window.location = { href: 'http://localhost:3000/' };
  window.history = { replaceState: (_, __, url) => { window.location.href = String(url); } };
  window.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  const requests = [];
  const context = vm.createContext({
    document, window, URL, URLSearchParams, AbortController, Intl, setTimeout: () => 0, clearTimeout: () => {},
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async (url) => {
      requests.push(url);
      let data = {};
      if (url.startsWith('/api/changes')) data = { full: false, changed: ['p2'], checkedAt: 9000 };
      else if (url.startsWith('/api/products?page=')) data = { products: [{ id: 'p1', name: 'Produk A', status: 'active' }, { id: 'p2', name: 'Produk B', status: 'active' }], nextPage: null };
      else if (url.endsWith('/count')) data = { transactionCount: 8, version: 1, countedAt: 9500 };
      return { ok: true, json: async () => data };
    }
  });
  vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);
  await until(() => vm.runInContext("products.get('p2').countState === 'done'", context));
  assert.equal(requests.find(url => url.startsWith('/api/changes')), '/api/changes?since=1000', 'checks from the oldest saved count');
  assert.deepEqual(requests.filter(url => url.endsWith('/count')), ['/api/products/p2/count'], 'the unchanged product is not recounted');
  assert.equal(vm.runInContext("products.get('p1').transactionCount", context), 40);
  assert.equal(byId('count-status').textContent, '');
  const saved = JSON.parse(storage.get('apex-catalog-cache')).products;
  assert.deepEqual(saved.map(p => [p.id, p.transactionCount, p.countedAt]), [['p1', 40, 9000], ['p2', 8, 9500]]);
});

test('search puts whole-word hits first and marks the matched letters; modal cells shorten IDs', () => {
  const elements = new Map([...fs.readFileSync('index.html', 'utf8').matchAll(/id="([^"]+)"/g)].map((match) => [match[1], new Element()]));
  const document = new Element('document');
  document.body = new Element('body');
  document.getElementById = id => elements.get(id);
  document.createElement = tag => new Element(tag);
  document.createElementNS = (_, tag) => new Element(tag);
  document.createDocumentFragment = () => new Element('fragment');
  const window = new Element('window');
  window.location = { href: 'http://localhost:3000/' };
  window.history = { replaceState: () => {} };
  const context = vm.createContext({ document, window, URL, URLSearchParams, AbortController, Intl, setTimeout: () => 0, clearTimeout: () => {},
    navigator: {}, fetch: () => new Promise(() => {}) });
  vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);
  const rank = (names, query) => JSON.parse(vm.runInContext(`JSON.stringify(${JSON.stringify(names)}.map(n => [n, searchMatch(n, ${JSON.stringify(query)})]).filter(([, m]) => m).sort((a, b) => b[1].score - a[1].score).map(([n]) => n))`, context));
  assert.deepEqual(rank(['Miniclass Anestesi Maret 2026', 'Kelas Intensif Obgyn', 'Tryout Mata November 2026', 'Paket Matahari'], 'mata'),
    ['Tryout Mata November 2026', 'Paket Matahari', 'Miniclass Anestesi Maret 2026']);
  assert.deepEqual(rank(['Study Club Kardiologi', 'Tryout Kardiologi Desember', 'Kardiologi'], 'kardio'), ['Kardiologi', 'Tryout Kardiologi Desember', 'Study Club Kardiologi']);
  assert.equal(vm.runInContext("[...searchMatch('Tryout Mata November', 'mata').marks].join(',')", context), '7,8,9,10');
  assert.equal(vm.runInContext("[...searchMatch('Ujian Śkolah', 'skol').marks].join(',')", context), '6,7,8,9', 'accents fold but marks map to the original letters');
  assert.equal(vm.runInContext("searchMatch('Tryout Mata November', 'novtry')", context), null);
  const id = vm.runInContext("idCell('a5520d74-68e7-460f-801b-ab7ce3c7c218').children[0]", context);
  assert.equal(id.textContent, 'a5520d74…');
  assert.equal(id.dataset.tooltip, 'a5520d74-68e7-460f-801b-ab7ce3c7c218');
  assert.equal(vm.runInContext("idCell('short-id').children[0].textContent", context), 'short-id');
  assert.equal(vm.runInContext("paymentLabel('VA_BCA')", context), 'VA BCA');
  assert.deepEqual(JSON.parse(vm.runInContext(`JSON.stringify(formColumns([{ customFields: [{ key: 'univ', label: 'Asal universitas', value: 'UI' }] }, { customFields: [{ key: 'univ', label: 'x', value: 'ITB' }, { key: 'year', label: 'Angkatan', value: '2020' }] }]))`, context)),
    [{ key: 'univ', label: 'Asal universitas' }, { key: 'year', label: 'Angkatan' }]);
});

test('overview, quick table search, sorting by count and the CSV export use the rows on screen', async () => {
  const elements = new Map([...fs.readFileSync('index.html', 'utf8').matchAll(/id="([^"]+)"/g)].map((match) => [match[1], new Element()]));
  const byId = id => elements.get(id);
  const document = new Element('document');
  document.body = new Element('body');
  document.getElementById = byId;
  document.createElement = tag => new Element(tag);
  document.createElementNS = (_, tag) => new Element(tag);
  document.createDocumentFragment = () => new Element('fragment');
  const window = new Element('window');
  window.location = { href: 'http://localhost:3000/' };
  window.history = { replaceState: () => {} };
  const context = vm.createContext({ document, window, URL, URLSearchParams, AbortController, Intl, setTimeout: () => 0, clearTimeout: () => {},
    navigator: {}, fetch: () => new Promise(() => {}) });
  vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);
  vm.runInContext(`
    products.set('a', { id: 'a', name: 'Tryout Kardiologi Desember', status: 'active', transactionCount: 12, countState: 'done', countedAt: Date.UTC(2026, 10, 28, 7, 30) });
    products.set('b', { id: 'b', name: 'Study Club Kardiologi', status: 'active', transactionCount: 40, countState: 'done', countedAt: Date.UTC(2026, 10, 28, 6, 0) });
    products.set('c', { id: 'c', name: 'Miniclass Anestesi', status: 'active', transactionCount: null, countState: 'pending' });
    products.set('d', { id: 'd', name: 'Draft lama', status: 'closed', transactionCount: 99, countState: 'done' });
    products.set('e', { id: 'e', name: 'Kelas Radiologi Online', status: 'active', transactionCount: 0, countState: 'done' });
    renderProducts();
  `, context);
  assert.equal(byId('stat-products').textContent, '4');
  assert.equal(byId('stat-products-note').textContent, 'dari 5 produk dimuat');
  assert.equal(byId('stat-paid').textContent, '52', 'only products on screen, closed ones excluded by the Published filter');
  assert.equal(byId('stat-paid-note').textContent, '3 dari 4 produk sudah dihitung');
  assert.match(byId('stat-updated').textContent, /28 Nov.*14[.:]30/, 'latest count time in WIB');
  byId('product-sort').value = 'paid-desc';
  await byId('product-sort').emit('change');
  assert.equal(vm.runInContext("visibleProducts().map(p => p.id).join(',')", context), 'b,a,e,c', 'unknown counts sort last');
  byId('product-sort').value = 'paid-asc';
  await byId('product-sort').emit('change');
  assert.equal(vm.runInContext("visibleProducts().map(p => p.id).join(',')", context), 'e,a,b,c');
  byId('table-search').value = 'kardio';
  await byId('table-search').emit('input');
  assert.equal(vm.runInContext("visibleProducts().map(p => p.id).join(',')", context), 'a,b', 'search narrows and orders by relevance; "Kelas Radiologi" matches kardio only by scattered letters and stays hidden');
  byId('table-search').value = 'krdlg';
  await byId('table-search').emit('input');
  assert.equal(vm.runInContext("visibleProducts().map(p => p.id).sort().join(',')", context), 'a,b,e', 'abbreviations still work when nothing matches outright');
  assert.equal(byId('stat-products').textContent, '3');
  await byId('table-search').emit('keydown', { key: 'Escape', preventDefault() {} });
  assert.equal(byId('table-search').value, '');
  assert.equal(vm.runInContext('visibleProducts().length', context), 4);
  const csv = vm.runInContext(`transactionsCsv([
    { createdAt: null, customerName: '=HYPERLINK("x")', customerEmail: 'a@example.com', customerPhone: '+62812', paymentMethod: 'QRIS', amount: 1000, status: 'paid', id: 't1', customFields: [{ key: 'u', value: 'Jl. A, No "5"' }] }
  ], [{ key: 'u', label: 'Alamat' }])`, context).split('\r\n');
  assert.equal(csv[0], 'Tanggal (WIB),Pelanggan,Email,Telepon,Metode,Alamat,Nominal,Status,ID transaksi');
  assert.equal(csv[1], `,"'=HYPERLINK(""x"")",a@example.com,'+62812,QRIS,"Jl. A, No ""5""",1000,paid,t1`);
});

test('"Pilih semua hasil" checks every product the picker search shows, and toggles back', async () => {
  const elements = new Map([...fs.readFileSync('index.html', 'utf8').matchAll(/id="([^"]+)"/g)].map((match) => [match[1], new Element()]));
  const byId = id => elements.get(id);
  const document = new Element('document');
  document.body = new Element('body');
  document.getElementById = byId;
  document.createElement = tag => new Element(tag);
  document.createElementNS = (_, tag) => new Element(tag);
  document.createDocumentFragment = () => new Element('fragment');
  const window = new Element('window');
  window.location = { href: 'http://localhost:3000/' };
  window.history = { replaceState: (_, __, url) => { window.location.href = String(url); } };
  const context = vm.createContext({ document, window, URL, URLSearchParams, AbortController, Intl, setTimeout: () => 0, clearTimeout: () => {},
    navigator: {}, fetch: () => new Promise(() => {}) });
  vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);
  vm.runInContext(`
    for (const [id, name] of [['a', 'Tryout Kardiologi Desember'], ['b', 'Study Club Kardiologi'], ['c', 'Miniclass Anestesi']]) products.set(id, { id, name, status: 'active', countState: 'pending' });
    products.set('z', { id: 'z', name: 'Miniclass Kardiologi lama', status: 'closed', countState: 'pending' });
    renderPicker();
  `, context);
  assert.equal(byId('select-results').textContent, 'Pilih semua (3)');
  byId('product-search').value = 'kardio';
  vm.runInContext('filterPicker()', context);
  assert.equal(byId('select-results').textContent, 'Pilih semua hasil (2)', 'the closed product stays out while Published is on');
  await byId('select-results').emit('click');
  assert.equal(vm.runInContext("[...selected].sort().join(',')", context), 'a,b');
  assert.equal(byId('selection-label').textContent, '2 produk dipilih');
  assert.match(window.location.href, /product=a&product=b/);
  assert.equal(byId('select-results').textContent, 'Batalkan hasil ini (2)');
  await byId('select-results').emit('click');
  assert.equal(vm.runInContext('selected.size', context), 0);
});

test('unchecking Published brings closed products back into the picker', async () => {
  const elements = new Map([...fs.readFileSync('index.html', 'utf8').matchAll(/id="([^"]+)"/g)].map((match) => [match[1], new Element()]));
  const byId = id => elements.get(id);
  const document = new Element('document');
  document.body = new Element('body');
  document.getElementById = byId;
  document.createElement = tag => new Element(tag);
  document.createElementNS = (_, tag) => new Element(tag);
  document.createDocumentFragment = () => new Element('fragment');
  const window = new Element('window');
  window.location = { href: 'http://localhost:3000/' };
  window.history = { replaceState: () => {} };
  const context = vm.createContext({ document, window, URL, URLSearchParams, AbortController, Intl, setTimeout: () => 0, clearTimeout: () => {},
    navigator: {}, fetch: () => new Promise(() => {}) });
  vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);
  vm.runInContext(`products.set('a', { id: 'a', name: 'Aktif', status: 'active', countState: 'pending' }); products.set('z', { id: 'z', name: 'Tutup', status: 'closed', countState: 'pending' }); renderPicker();`, context);
  assert.equal(byId('select-results').textContent, 'Pilih semua (1)');
  byId('published-only').checked = false;
  await byId('published-only').emit('change', { target: byId('published-only') });
  assert.equal(byId('select-results').textContent, 'Pilih semua (2)');
});

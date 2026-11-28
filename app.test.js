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
  assert.equal(copied, '1. Produk A: 65 transaksi lunas');
  byId('product-picker').open = true;
  await document.emit('click', { target: byId('product-search') });
  assert.equal(byId('product-picker').open, true);
  await document.emit('click', { target: byId('copy-products') });
  assert.equal(byId('product-picker').open, false);
});

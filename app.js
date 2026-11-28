const byId = (id) => document.getElementById(id);
const products = new Map();
const selected = new Set();
const pickerOptions = new Map();
const dialog = byId('product-dialog');
let nextProductPage = 1;
let productsLoading = false;
let countsLoading = false;
let activeDetail = null;
let publishedOnly = true;
let sortOrder = 'newest';
const pinned = new Set();
try {
  const saved = JSON.parse(window.localStorage.getItem('apex-pinned-products') || '[]');
  if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string') pinned.add(id);
} catch { /* Storage may be unavailable; pins still work for this session. */ }

const catalogSeen = new Set();
// The last catalog and counts this browser saw, so the table is usable at once
// while fresh data loads. Only IDs, names, status, dates and counts are stored;
// no transaction or customer data.
const CATALOG_CACHE = 'apex-catalog-cache';
function restoreSnapshot(item) {
  if (!item || typeof item.id !== 'string' || !item.id || typeof item.name !== 'string' || typeof item.status !== 'string') return;
  products.set(item.id, { id: item.id, name: item.name, status: item.status,
    createdAt: typeof item.createdAt === 'string' || typeof item.createdAt === 'number' ? item.createdAt : null,
    transactionCount: Number.isSafeInteger(item.transactionCount) && item.transactionCount >= 0 ? item.transactionCount : null,
    countedAt: Number.isSafeInteger(item.countedAt) && item.countedAt > 0 ? item.countedAt : null,
    countState: 'pending', cached: true });
}
try {
  const cached = JSON.parse(window.localStorage.getItem(CATALOG_CACHE) || 'null');
  if (cached?.version === 1 && Array.isArray(cached.products)) for (const item of cached.products) restoreSnapshot(item);
  else {
    // Older versions kept snapshots of pinned products only.
    const pinnedOnly = JSON.parse(window.localStorage.getItem('apex-pinned-snapshots') || '[]');
    if (Array.isArray(pinnedOnly)) for (const item of pinnedOnly) if (pinned.has(item?.id)) restoreSnapshot(item);
  }
} catch { /* Ignore a damaged cache; the catalog loads from Mayar as usual. */ }
function saveCatalog() {
  try {
    const snapshot = [...products.values()].map(product => ({
      id: product.id, name: product.name, status: product.status, createdAt: product.createdAt ?? null,
      transactionCount: Number.isSafeInteger(product.transactionCount) ? product.transactionCount : null,
      countedAt: Number.isSafeInteger(product.countedAt) ? product.countedAt : null
    }));
    window.localStorage.setItem(CATALOG_CACHE, JSON.stringify({ version: 1, savedAt: Date.now(), products: snapshot }));
  } catch { /* Storage may be full or unavailable; the cache is only a speed-up. */ }
}
// Saved counts stay valid unless Mayar recorded a new payment for that product
// since it was counted. One check of the all-products feed decides which saved
// counts are still current; only the rest are recounted.
let freshness = Promise.resolve();
async function checkFreshness() {
  const saved = [...products.values()].filter(product => product.cached && Number.isSafeInteger(product.transactionCount) && Number.isSafeInteger(product.countedAt));
  if (!saved.length) return;
  try {
    const result = await getJson(`/api/changes?since=${Math.min(...saved.map(product => product.countedAt))}`);
    if (result.full !== false || !Array.isArray(result.changed) || !Number.isSafeInteger(result.checkedAt)) return;
    const changed = new Set(result.changed);
    for (const product of saved) {
      if (changed.has(product.id) || product.countState !== 'pending') continue;
      product.countState = 'done';
      product.countedAt = result.checkedAt;
      updateCountCell(product.id);
    }
    saveCatalog();
  } catch { /* Recount everything, as without a saved snapshot. */ }
  renderCountStatus();
}
function savePins(notify = false) {
  try {
    window.localStorage.setItem('apex-pinned-products', JSON.stringify([...pinned]));
  } catch {
    if (notify) showToast('Pin hanya tersimpan untuk sesi ini. Penyimpanan browser tidak tersedia.', true);
  }
}

// Subsequence matching supports compact abbreviations without requiring adjacent letters.
function matchesSearch(name, query) {
  const normalize = value => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('id');
  const text = normalize(name);
  return normalize(query).trim().split(/\s+/).every(word => {
    let position = 0;
    for (const character of word) {
      position = text.indexOf(character, position);
      if (position === -1) return false;
      position++;
    }
    return true;
  });
}

const iconPaths = {
  pin: 'M16 3 21 8 17 9 14 12 14 16 8 10 12 10 15 7Z M10 14 4 20',
  copy: 'M9 9H20V20H9Z M15 9V4H4V15H9',
  list: 'M8 5H20 M8 12H20 M8 19H20 M3 5H3.01 M3 12H3.01 M3 19H3.01',
  close: 'M6 6 18 18 M18 6 6 18',
  reset: 'M4 10A8 8 0 1 1 5 17 M4 4V10H10',
  mail: 'M3 5H21V19H3Z M3 5 12 12 21 5'
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', 'stroke-width':'1.7', 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true', focusable:'false', class:'icon'})) svg.setAttribute(key, value);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', iconPaths[name]);
  svg.append(path);
  return svg;
}
function iconButton(button, name, label) {
  button.replaceChildren(icon(name));
  button.setAttribute('aria-label', label);
  button.title = label;
}
function contentRow(columns, label, loading = false) {
  const row = document.createElement('tr');
  const content = cell('', 'empty content-state');
  content.colSpan = columns;
  const status = document.createElement('div');
  status.className = loading ? 'content-loading' : 'content-empty';
  status.setAttribute('role', 'status');
  if (loading) {
    const spinner = document.createElement('span');
    spinner.className = 'spinner';
    spinner.setAttribute('aria-hidden', 'true');
    status.append(spinner);
  }
  const text = document.createElement('span');
  text.textContent = label;
  status.append(text);
  content.append(status);
  row.append(content);
  return row;
}
function paintCount(target, product) {
  const loading = ['pending', 'loading'].includes(product.countState);
  const cachedCount = product.countState !== 'done' && Number.isSafeInteger(product.transactionCount);
  target.textContent = cachedCount ? String(product.transactionCount) : loading ? '' : countLabel(product);
  target.title = cachedCount ? 'Jumlah tersimpan; sedang diperbarui' : '';
  target.className = 'numeric' + (loading ? ' is-loading' : '');
  target.setAttribute('aria-label', loading ? 'Menghitung transaksi lunas' : countLabel(product));
  target.setAttribute('aria-busy', String(loading));
}

function creationTime(product) {
  const value = product.createdAt;
  if (value == null || value === '') return null;
  const time = /^\d+$/.test(String(value)) ? Number(value) : Date.parse(value);
  return Number.isFinite(time) ? (time < 1e11 ? time * 1000 : time) : null;
}

function setLoading(id, loading) {
  const element = byId(id);
  element.className = element.className.replace(/\s*is-loading/g, '') + (loading ? ' is-loading' : '');
  element.setAttribute('aria-busy', String(loading));
}

let toastTimer;
let toastExitTimer;
function dismissToast(immediate = false) {
  clearTimeout(toastTimer);
  const toast = byId('toast');
  clearTimeout(toastExitTimer);
  const finish = () => { toast.hidePopover?.(); toast.hidden = true; };
  if (immediate || toast.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) finish();
  else {
    toast.className += ' toast-exit';
    toastExitTimer = setTimeout(finish, 180);
  }
}
function showToast(message, error = false) {
  clearTimeout(toastTimer);
  clearTimeout(toastExitTimer);
  const toast = byId('toast');
  toast.hidePopover?.();
  (dialog.open ? dialog : document.body).append(toast);
  byId('toast-message').textContent = message;
  toast.className = error ? 'toast toast-error' : 'toast';
  toast.hidden = false;
  toast.showPopover?.();
  toastTimer = setTimeout(dismissToast, error ? 6500 : 4000);
}
function statusBadge(value) {
  const status = String(value || '').toLowerCase();
  const badge = document.createElement('span');
  const tone = ['paid', 'settled', 'active', 'published'].includes(status) ? 'success'
    : ['pending', 'unpaid', 'draft'].includes(status) ? 'warning'
    : ['failed', 'cancelled', 'expired', 'inactive'].includes(status) ? 'muted' : 'neutral';
  badge.className = `badge badge-${tone}`;
  badge.textContent = status.replace(/(^|[\s_-])([a-z])/g, (_, separator, letter) => `${separator ? ' ' : ''}${letter.toUpperCase()}`) || '—';
  return badge;
}

function uniqueEmails(transactions) {
  return [...new Set(transactions.map(row => String(row.customerEmail || '').trim().toLowerCase()).filter(Boolean))];
}

async function copyEmails(emails, state) {
  if (!emails.length) return;
  try {
    await navigator.clipboard.writeText(emails.join(', '));
    if (activeDetail === state) showToast(`${emails.length} email disalin`);
  } catch {
    if (activeDetail === state) showToast('Tidak dapat menyalin. Periksa izin clipboard browser.', true);
  }
}

function readFiltersFromUrl() {
  const params = new URL(window.location.href).searchParams;
  publishedOnly = params.get('published') !== '0';
  byId('published-only').checked = publishedOnly;
  selected.clear();
  for (const id of params.getAll('product')) {
    if (/^[a-zA-Z0-9_-]{1,100}$/.test(id)) selected.add(id);
  }
  for (const [id, label] of pickerOptions) label.querySelector('input').checked = selected.has(id);
  renderProducts();
  void scheduleCounts();
}

function writeFiltersToUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete('published');
  url.searchParams.delete('product');
  url.searchParams.set('published', publishedOnly ? '1' : '0');
  for (const id of [...selected].sort()) url.searchParams.append('product', id);
  window.history.replaceState(null, '', url);
}

function isPublished(product) {
  return product.status === 'active' || product.status === 'published';
}

const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const dateTime = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit'
});

async function getJson(url, signal) {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Data tidak dapat dimuat. Coba lagi.');
  return body;
}

function cell(value, className = '') {
  const element = document.createElement('td');
  element.textContent = value;
  element.className = className;
  return element;
}

function visibleProducts() {
  return [...products.values()]
    .filter((product) => (!publishedOnly || isPublished(product)) &&
      (!selected.size || selected.has(product.id)))
    .sort((a, b) => {
      const pinOrder = Number(pinned.has(b.id)) - Number(pinned.has(a.id));
      if (pinOrder) return pinOrder;
      const nameOrder = a.name.localeCompare(b.name, 'id') || a.id.localeCompare(b.id);
      if (sortOrder === 'name-asc') return nameOrder;
      if (sortOrder === 'name-desc') return -nameOrder;
      const aTime = creationTime(a), bTime = creationTime(b);
      if (aTime === null || bTime === null) return aTime === bTime ? nameOrder : aTime === null ? 1 : -1;
      return (sortOrder === 'oldest' ? aTime - bTime : bTime - aTime) || nameOrder;
    });
}

function renderProducts() {
  const visible = visibleProducts();
  const fragment = document.createDocumentFragment();
  for (const product of visible) {
    const row = document.createElement('tr');
    const action = cell('', 'actions');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'icon-button';
    iconButton(button, 'list', `Lihat transaksi ${product.name}`);
    button.dataset.productId = product.id;
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', 'product-dialog');
    button.setAttribute('aria-label', `Lihat transaksi ${product.name}`);
    action.append(button);
    const nameCell = cell('');
    const name = document.createElement('span');
    name.textContent = product.name;
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'icon-button pin-button';
    iconButton(pin, 'pin', `${pinned.has(product.id) ? 'Lepas pin' : 'Pin'} ${product.name}`);
    pin.dataset.pinId = product.id;
    pin.setAttribute('aria-pressed', String(pinned.has(product.id)));
    pin.setAttribute('aria-label', `${pinned.has(product.id) ? 'Lepas pin' : 'Pin'} ${product.name}`);
    const wrapper = document.createElement('div');
    wrapper.className = 'product-name';
    wrapper.append(pin, name);
    nameCell.append(wrapper);
    row.className = pinned.has(product.id) ? 'pinned-row' : '';
    const countCell = cell('');
    paintCount(countCell, product);
    row.append(nameCell, countCell, action);
    fragment.append(row);
  }
  if (productsLoading) fragment.append(contentRow(3, visible.length ? 'Memuat produk lainnya…' : 'Memuat produk…', true));
  else if (!visible.length) fragment.append(contentRow(3, 'Tidak ada produk yang sesuai.'));
  byId('products-body').setAttribute('aria-busy', String(productsLoading));
  byId('products-body').replaceChildren(fragment);
  byId('results-title').textContent = `Produk (${visible.length})`;
  byId('selection-label').textContent = selected.size ? `${selected.size} produk dipilih` : 'Semua produk';
  byId('copy-products').disabled = visible.length === 0;
  renderCountStatus();
}

function renderPicker() {
  for (const [id, label] of pickerOptions) {
    if (!products.has(id)) { label.remove(); pickerOptions.delete(id); }
  }
  for (const product of products.values()) {
    let label = pickerOptions.get(product.id);
    if (!label) {
      label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = product.id;
      checkbox.checked = selected.has(product.id);
      const status = document.createElement('small');
      status.className = 'picker-status';
      label.append(checkbox, document.createElement('span'), status);
      pickerOptions.set(product.id, label);
      byId('product-options').append(label);
    }
    label.querySelector('span').textContent = product.name;
    label.querySelector('small').textContent = isPublished(product) ? '' : product.status || 'status tidak diketahui';
  }
  filterPicker();
}

function filterPicker() {
  const query = byId('product-search').value.trim().toLocaleLowerCase('id');
  let visible = 0;
  for (const [id, label] of pickerOptions) {
    label.hidden = !matchesSearch(products.get(id).name, query);
    if (!label.hidden) visible++;
  }
  byId('picker-empty').hidden = visible > 0 && !productsLoading;
  setLoading('picker-empty', productsLoading);
  byId('picker-empty').textContent = productsLoading
    ? 'Memuat produk…' : 'Tidak ada produk yang cocok.';
}

function renderCountStatus() {
  const visible = visibleProducts();
  const failed = visible.filter((product) => product.countState === 'error').length;
  const refreshing = visible.filter((product) => product.countState !== 'done' && product.countState !== 'error' && Number.isSafeInteger(product.transactionCount)).length;
  const done = visible.filter((product) => product.countState === 'done').length;
  const counting = visible.length - done - failed;
  byId('count-status').textContent = failed ? `${failed} jumlah transaksi gagal dimuat.`
    : refreshing ? `Menampilkan jumlah tersimpan. Memperbarui ${refreshing} produk…`
    : counting ? `Menghitung jumlah lunas: ${done} dari ${visible.length} produk` : '';
  const progress = byId('count-progress');
  progress.hidden = !counting;
  progress.value = visible.length ? done / visible.length : 0;
  byId('retry-counts').hidden = failed === 0;

}

async function scheduleCounts() {
  if (countsLoading) return;
  countsLoading = true;
  try {
    await freshness;
    while (true) {
      const product = visibleProducts().find((item) => item.countState === 'pending');
      if (!product) break;
      if (dialog.open) await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));
      // The filter might have changed while waiting for the dialog.
      if (!visibleProducts().includes(product) || product.countState !== 'pending') continue;
      product.countState = 'loading';
      updateCountCell(product.id);
      const revision = product.countRevision || 0;
      renderCountStatus();
      try {
        const result = await getJson(`/api/products/${encodeURIComponent(product.id)}/count`);
        if (!Number.isSafeInteger(result.transactionCount) || result.transactionCount < 0) {
          throw new Error('Jumlah transaksi lunas tidak tersedia.');
        }
        // A modal may have supplied a newer dataset while this request waited.
        if ((product.countRevision || 0) === revision) updateProductCount(product.id, result.transactionCount, result.countedAt);
      } catch {
        if (product.countState !== 'done') {
          product.countState = 'error';
          updateCountCell(product.id);
        }
      }
      renderCountStatus();
    }
  } finally {
    countsLoading = false;
    // A catalog page may have arrived just as this loop ended.
    if (visibleProducts().some((item) => item.countState === 'pending')) void scheduleCounts();
  }
}

async function loadProducts() {
  if (productsLoading || nextProductPage === null) return;
  productsLoading = true;
  filterPicker();
  renderProducts();
  byId('product-error').hidden = true;
  byId('retry-products').hidden = true;
  try {
    while (nextProductPage !== null) {
      // Let the modal use the shared API allowance before loading more catalog pages.
      if (dialog.open) await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));
      const page = await getJson(`/api/products?page=${nextProductPage}`);
      let newProducts = 0;
      for (const product of page.products) {
        if (!catalogSeen.has(product.id)) newProducts++;
        catalogSeen.add(product.id);
        if (!products.has(product.id)) products.set(product.id, { ...product, countState: 'pending' });
        else Object.assign(products.get(product.id), { name: product.name, status: product.status, createdAt: product.createdAt, cached: false });
      }
      if (page.nextPage !== null && (!newProducts || page.nextPage <= nextProductPage)) {
        throw new Error('Halaman produk berulang. Coba muat ulang halaman.');
      }
      nextProductPage = page.nextPage;
      if (nextProductPage === null) {
        for (const [id, product] of products) {
          if (product.cached && !catalogSeen.has(id)) { products.delete(id); pinned.delete(id); }
        }
      }
      saveCatalog();
      savePins();
      renderPicker();
      renderProducts();
      void scheduleCounts();
      byId('product-status').textContent = '';
    }
  } catch (error) {
    byId('product-error').textContent = error.message;
    byId('product-error').hidden = false;
    byId('retry-products').hidden = false;
    byId('product-status').textContent = `${products.size} produk dimuat. Daftar belum lengkap.`;
  } finally {
    productsLoading = false;

    renderProducts();
    filterPicker();
  }
}

async function loadProductDetail(state) {
  byId('retry-detail').hidden = true;
  byId('detail-meta').textContent = 'Memuat detail produk…';
  setLoading('detail-meta', true);
  try {
    const product = await getJson(`/api/products/${encodeURIComponent(state.id)}`, state.controller.signal);
    if (activeDetail !== state) return;
    byId('detail-title').textContent = product.name;
    const price = product.amount == null ? '—' : rupiah.format(Number(product.amount));
    const amount = document.createElement('span');
    amount.className = 'meta-price';
    amount.textContent = price;
    const type = document.createElement('span');
    type.className = 'meta-type';
    type.textContent = product.type || '—';
    byId('detail-meta').replaceChildren(amount, type, statusBadge(product.status));
  } catch (error) {
    if (state.controller.signal.aborted || activeDetail !== state) return;
    byId('detail-meta').textContent = error.message;
    byId('retry-detail').hidden = false;
  } finally {
    if (activeDetail === state) setLoading('detail-meta', false);
  }
}

async function loadTransactions(state) {
  if (state.loading || (state.transactions && state.loaded >= state.transactions.length)) return;
  state.loading = true;
  byId('transactions-body').setAttribute('aria-busy', 'true');
  if (!state.loaded) byId('transactions-body').replaceChildren(contentRow(6, 'Memuat transaksi…', true));
  const more = byId('more-transactions');
  more.disabled = true;
  byId('transaction-error').hidden = true;
  byId('transaction-status').textContent = '';
  try {
    if (!state.transactions) {
      const data = await getJson(`/api/products/${encodeURIComponent(state.id)}/transactions`, state.controller.signal);
      if (activeDetail !== state) return;
      if (!Array.isArray(data.transactions) || data.transactionCount !== data.transactions.length) {
        throw new Error('Jumlah transaksi tidak sesuai dengan rinciannya. Coba lagi.');
      }
      state.transactions = data.transactions;
      updateProductCount(state.id, data.transactionCount, data.countedAt);
    }
    if (!state.loaded) byId('transactions-body').replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const transaction of state.transactions.slice(state.loaded, state.loaded + 50)) {
      const row = document.createElement('tr');
      const date = transaction.createdAt == null ? null : new Date(Number(transaction.createdAt));
      const when = date && Number.isFinite(date.getTime()) ? dateTime.format(date) : '—';
      const statusCell = cell('');
      statusCell.append(statusBadge(transaction.status));
      row.append(cell(when), cell(transaction.id || '—', 'mono'),
        cell(transaction.customerName || '—'), emailCell(transaction.customerEmail),
        cell(transaction.amount == null ? '—' : rupiah.format(Number(transaction.amount)), 'numeric'),
        statusCell);
      fragment.append(row);
      state.loaded++;
    }
    byId('transactions-body').append(fragment);
    const total = state.transactions.length;
    const emails = uniqueEmails(state.transactions);
    byId('copy-emails').disabled = !emails.length;
    iconButton(byId('copy-emails'), 'copy', `Salin semua email (${emails.length} email unik)`);
    if (!total) byId('transactions-body').replaceChildren(contentRow(6, 'Belum ada transaksi lunas.'));
    byId('transaction-status').textContent = state.loaded
      ? `${state.loaded} dari ${total} transaksi`
      : '';
    more.textContent = 'Tampilkan berikutnya';
    more.hidden = state.loaded === total;
  } catch (error) {
    if (state.controller.signal.aborted || activeDetail !== state) return;
    if (!state.loaded) byId('transactions-body').replaceChildren(contentRow(6, 'Transaksi belum dapat dimuat. Coba lagi.'));
    byId('transaction-error').textContent = error.message;
    byId('transaction-error').hidden = false;
    byId('transaction-status').textContent = `${state.loaded} transaksi lunas ditampilkan. Pengambilan belum selesai.`;
    more.textContent = 'Coba lagi';
    more.hidden = false;
  } finally {
    state.loading = false;
    if (activeDetail === state) { more.disabled = false; byId('transactions-body').setAttribute('aria-busy', 'false'); }
  }
}

function openDetail(product) {
  dismissToast(true);
  const state = { id: product.id, controller: new AbortController(), transactions: null, loaded: 0, loading: false };
  activeDetail?.controller.abort();
  activeDetail = state;
  byId('detail-title').textContent = product.name;
  byId('transaction-total').textContent = product.countState === 'done' ? `${countLabel(product)} transaksi lunas` : 'Transaksi lunas';
  byId('transactions-body').replaceChildren();
  byId('copy-emails').disabled = true;
  iconButton(byId('copy-emails'), 'copy', 'Salin semua email');
  byId('transaction-error').hidden = true;
  byId('more-transactions').hidden = true;
  dialog.showModal();
  // Transaction rows are requested only when this product is opened.
  void loadProductDetail(state);
  void loadTransactions(state);
}

function countLabel(product) {
  if (product.countState === 'error') return 'Gagal dimuat';
  if (product.countState !== 'done') return 'Menghitung…';
  return String(product.transactionCount);
}

function updateProductCount(id, count, countedAt) {
  const product = products.get(id);
  if (!product) return;
  product.transactionCount = count;
  product.countedAt = Number.isSafeInteger(countedAt) ? countedAt : Date.now();
  product.countRevision = (product.countRevision || 0) + 1;
  product.countState = 'done';
  saveCatalog();
  updateCountCell(id);
  if (activeDetail?.id === id) byId('transaction-total').textContent = `${count} transaksi lunas`;
  renderCountStatus();
}

function updateCountCell(id) {
  const product = products.get(id);
  for (const button of byId('products-body').querySelectorAll('[data-product-id]')) {
    if (button.dataset.productId === id) {
      const target = button.closest('tr').children[1];
      paintCount(target, product);
    }
  }
}

byId('products-body').addEventListener('click', (event) => {
  const pin = event.target.closest('[data-pin-id]');
  if (pin) {
    const id = pin.dataset.pinId;
    if (pinned.has(id)) pinned.delete(id); else pinned.add(id);
    savePins(true);
    renderProducts();
    for (const button of byId('products-body').querySelectorAll('[data-pin-id]')) if (button.dataset.pinId === id) button.focus();
    return;
  }
  const button = event.target.closest('[data-product-id]');
  if (button) openDetail(products.get(button.dataset.productId));
});
byId('product-options').addEventListener('change', (event) => {
  const checkbox = event.target;
  if (checkbox.checked) selected.add(checkbox.value);
  else selected.delete(checkbox.value);
  renderProducts();
  writeFiltersToUrl();
  void scheduleCounts();
});
byId('published-only').addEventListener('change', (event) => {
  publishedOnly = event.target.checked;
  renderProducts();
  writeFiltersToUrl();
  void scheduleCounts();
});
function emailCell(email) {
  const element = cell('');
  const value = String(email || '').trim();
  const label = document.createElement('span');
  label.textContent = value || '—';
  element.append(label);
  if (value) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'icon-button copy-email';
    iconButton(button, 'copy', `Salin email ${value}`);
    button.dataset.email = value;
    button.setAttribute('aria-label', `Salin email ${value}`);
    element.append(button);
  }
  return element;
}
byId('transactions-body').addEventListener('click', event => {
  const button = event.target.closest('[data-email]');
  if (button && activeDetail) void copyEmails([button.dataset.email], activeDetail);
});
byId('copy-emails').addEventListener('click', () => {
  if (activeDetail?.transactions) return copyEmails(uniqueEmails(activeDetail.transactions), activeDetail);
});
byId('product-sort').value = sortOrder;
byId('product-sort').addEventListener('change', event => {
  sortOrder = event.target.value;
  renderProducts();
});
byId('product-search').addEventListener('input', filterPicker);
document.addEventListener('click', (event) => {
  const picker = byId('product-picker');
  if (picker.open && !picker.contains(event.target)) picker.open = false;
});
byId('product-picker').addEventListener('toggle', () => {
  if (byId('product-picker').open) byId('product-search').focus();
});
byId('product-picker').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    byId('product-picker').open = false;
    byId('selection-label').focus();
    event.preventDefault();
  }
});
byId('reset-products').addEventListener('click', () => {
  selected.clear();
  for (const label of pickerOptions.values()) label.querySelector('input').checked = false;
  renderProducts();
  writeFiltersToUrl();
  void scheduleCounts();
});
byId('copy-products').addEventListener('click', async () => {
  const visible = visibleProducts();
  if (!visible.length) return;
  const lines = visible.map((product, index) => {
    const name = product.name.replace(/\s+/g, ' ').trim();
    const stored = product.countState !== 'done' && Number.isSafeInteger(product.transactionCount);
    return `${index + 1}. ${name}: ${stored ? product.transactionCount : countLabel(product)}`;
  });
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    const unfinished = visible.filter((product) => product.countState !== 'done').length;
    showToast(`${visible.length} produk disalin${unfinished ? `, ${unfinished} jumlah masih diperbarui` : ''}`);
  } catch {
    showToast('Tidak dapat menyalin. Periksa izin clipboard browser.', true);
  }
});
byId('retry-products').addEventListener('click', loadProducts);
byId('retry-counts').addEventListener('click', () => {
  const visibleIds = new Set(visibleProducts().map((product) => product.id));
  for (const product of products.values()) {
    if (visibleIds.has(product.id) && product.countState === 'error') {
      product.countState = 'pending';
      updateCountCell(product.id);
    }
  }
  renderCountStatus();
  void scheduleCounts();
});
byId('retry-detail').addEventListener('click', () => { if (activeDetail) void loadProductDetail(activeDetail); });
byId('more-transactions').addEventListener('click', () => { if (activeDetail) void loadTransactions(activeDetail); });
dialog.addEventListener('close', () => {
  dismissToast(true);
  const id = activeDetail?.id;
  activeDetail?.controller.abort();
  activeDetail = null;
  void scheduleCounts();
  for (const button of byId('products-body').querySelectorAll('[data-product-id]')) {
    if (button.dataset.productId === id) button.focus();
  }
});
dialog.addEventListener('click', (event) => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
});
for (const [id, name, label] of [['reset-products', 'reset', 'Hapus pilihan produk'], ['close-detail', 'close', 'Tutup detail'], ['copy-emails', 'copy', 'Salin semua email']]) iconButton(byId(id), name, label);
{
  const copyLabel = document.createElement('span');
  copyLabel.textContent = 'Salin tabel';
  byId('copy-products').replaceChildren(icon('copy'), copyLabel);
}
byId('toast-close').addEventListener('click', () => dismissToast());
iconButton(byId('toast-close'), 'close', 'Tutup notifikasi');
window.addEventListener('popstate', readFiltersFromUrl);
renderPicker();
freshness = checkFreshness();
readFiltersFromUrl();
writeFiltersToUrl();
void loadProducts();

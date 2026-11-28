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
let tableQuery = '';
const tableMatches = new Map();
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

// Search ranks whole-word and prefix hits above scattered letters, and reports
// which characters matched so the picker can highlight them. Each query word must
// match in order; compact abbreviations ("trynov") still match as a subsequence.
const foldChar = character => character.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('id');
function searchMatch(name, query) {
  const words = foldChar(query).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { score: 0, marks: new Set(), exact: true };
  let text = '';
  const origin = [];
  [...name].forEach((character, index) => { for (const folded of foldChar(character)) { text += folded; origin.push(index); } });
  const marks = new Set();
  const mark = (start, length) => { for (let i = start; i < start + length; i++) marks.add(origin[i]); };
  const atWordStart = index => index === 0 || !/[\p{L}\p{N}]/u.test(text[index - 1]);
  let score = words.length > 1 && text.includes(words.join(' ')) ? 40 : 0;
  let exact = true;
  for (const word of words) {
    let first = -1, boundary = -1;
    for (let index = text.indexOf(word); index !== -1; index = text.indexOf(word, index + 1)) {
      if (first === -1) first = index;
      if (atWordStart(index)) { boundary = index; break; }
    }
    if (boundary !== -1) {
      const wholeWord = !/[\p{L}\p{N}]/u.test(text[boundary + word.length] || ' ');
      score += (boundary === 0 ? 40 : 30) + (wholeWord ? 8 : 0) - boundary * 0.05;
      mark(boundary, word.length);
      continue;
    }
    if (first !== -1) { score += 18 - first * 0.05; mark(first, word.length); continue; }
    exact = false;
    let position = 0, gaps = 0;
    for (const character of word) {
      const found = text.indexOf(character, position);
      if (found === -1) return null;
      gaps += found - position;
      marks.add(origin[found]);
      position = found + 1;
    }
    score += 6 - gaps * 0.1;
  }
  return { score: score - text.length * 0.01, marks, exact };
}
function matchesSearch(name, query) {
  return searchMatch(name, query) !== null;
}
function highlight(target, name, marks) {
  if (!marks?.size) { target.replaceChildren(); target.textContent = name; return; }
  const nodes = [];
  let run = '', marked = false;
  const flush = () => {
    if (!run) return;
    const part = document.createElement(marked ? 'mark' : 'span');
    part.textContent = run;
    nodes.push(part);
    run = '';
  };
  [...name].forEach((character, index) => {
    if (marks.has(index) !== marked) { flush(); marked = !marked; }
    run += character;
  });
  flush();
  target.replaceChildren(...nodes);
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
function iconButton(button, name, label, tip = label) {
  button.replaceChildren(icon(name));
  button.setAttribute('aria-label', label);
  button.dataset.tooltip = tip;
}

// One shared tooltip for controls and values without visible text: after a short
// pause on hover, at once on keyboard focus. It sits in the open dialog when the
// target is inside one, so the dialog's top layer does not cover it.
const tooltip = document.createElement('div');
tooltip.className = 'tooltip';
tooltip.setAttribute('aria-hidden', 'true');
tooltip.hidden = true;
let tooltipTimer = 0;
let tooltipTarget = null;
function hideTooltip() {
  clearTimeout(tooltipTimer);
  tooltipTarget = null;
  tooltip.hidden = true;
}
function showTooltip(target) {
  if (!target.isConnected || !target.dataset.tooltip) return;
  (target.closest('dialog') || document.body).append(tooltip);
  tooltip.textContent = target.dataset.tooltip;
  tooltip.hidden = false;
  const anchor = target.getBoundingClientRect();
  const box = tooltip.getBoundingClientRect();
  let top = anchor.top - box.height - 8;
  if (top < 8) top = anchor.bottom + 8;
  const left = Math.max(8, Math.min(anchor.left + anchor.width / 2 - box.width / 2, window.innerWidth - box.width - 8));
  tooltip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}
document.addEventListener('pointerover', (event) => {
  const target = event.target.closest?.('[data-tooltip]');
  if (target === tooltipTarget) return;
  hideTooltip();
  if (!target || event.pointerType === 'touch') return;
  tooltipTarget = target;
  tooltipTimer = setTimeout(() => showTooltip(target), 450);
});
document.addEventListener('pointerout', (event) => {
  if (tooltipTarget && !tooltipTarget.contains(event.relatedTarget)) hideTooltip();
});
document.addEventListener('focusin', (event) => {
  const target = event.target.closest?.('[data-tooltip]');
  hideTooltip();
  if (target?.matches(':focus-visible')) { tooltipTarget = target; showTooltip(target); }
});
document.addEventListener('focusout', hideTooltip);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hideTooltip(); });
// Scrolling keeps a shown tooltip on its element; a pending one still appears.
window.addEventListener('scroll', () => { if (tooltipTarget && !tooltip.hidden) showTooltip(tooltipTarget); }, true);
function contentRow(columns, label, loading = false, compact = false) {
  const row = document.createElement('tr');
  const content = cell('', compact ? 'empty content-state content-compact' : 'empty content-state');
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

// The quick search narrows the table and, while it has text, orders it by relevance.
function visibleProducts() {
  tableMatches.clear();
  const rows = [...products.values()]
    .filter((product) => {
      if ((publishedOnly && !isPublished(product)) || (selected.size && !selected.has(product.id))) return false;
      if (!tableQuery.trim()) return true;
      const match = searchMatch(product.name, tableQuery);
      if (match) tableMatches.set(product.id, match);
      return Boolean(match);
    });
  // Scattered-letter matches only show when no name contains every word outright.
  const exactOnly = [...tableMatches.values()].some(match => match.exact);
  return rows
    .filter(product => !exactOnly || !tableQuery.trim() || tableMatches.get(product.id).exact)
    .sort((a, b) => {
      const pinOrder = Number(pinned.has(b.id)) - Number(pinned.has(a.id));
      if (pinOrder) return pinOrder;
      if (tableMatches.size) {
        const relevance = tableMatches.get(b.id).score - tableMatches.get(a.id).score;
        if (relevance) return relevance;
      }
      const nameOrder = a.name.localeCompare(b.name, 'id') || a.id.localeCompare(b.id);
      if (sortOrder === 'paid-desc' || sortOrder === 'paid-asc') {
        const known = product => Number.isSafeInteger(product.transactionCount) ? product.transactionCount : null;
        const aCount = known(a), bCount = known(b);
        if (aCount === null || bCount === null) return aCount === bCount ? nameOrder : aCount === null ? 1 : -1;
        return (sortOrder === 'paid-desc' ? bCount - aCount : aCount - bCount) || nameOrder;
      }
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
    iconButton(button, 'list', `Lihat transaksi ${product.name}`, 'Lihat transaksi');
    button.dataset.productId = product.id;
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', 'product-dialog');
    button.setAttribute('aria-label', `Lihat transaksi ${product.name}`);
    action.append(button);
    const nameCell = cell('');
    const name = document.createElement('span');
    highlight(name, product.name, tableMatches.get(product.id)?.marks);
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'icon-button pin-button';
    iconButton(pin, 'pin', `${pinned.has(product.id) ? 'Lepas pin' : 'Pin'} ${product.name}`, pinned.has(product.id) ? 'Lepas pin' : 'Pin ke atas');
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
  // With rows on screen, more of the catalog loads in a slim row so nothing jumps when it ends.
  if (productsLoading) fragment.append(contentRow(3, visible.length ? 'Memuat produk lainnya…' : 'Memuat produk…', true, visible.length > 0));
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
  const query = byId('product-search').value;
  const ranked = [];
  for (const [id, label] of pickerOptions) {
    const product = products.get(id);
    const name = product.name;
    // With "Published" on, the picker lists only what the table can show.
    const match = !publishedOnly || isPublished(product) ? searchMatch(name, query) : null;
    label.hidden = !match;
    highlight(label.querySelector('span'), name, match?.marks);
    if (match) ranked.push([match.score, label, match.exact]);
  }
  // Scattered-letter matches only show when no name contains every word outright.
  if (ranked.some(([, , exact]) => exact)) {
    for (const entry of ranked) if (!entry[2]) entry[1].hidden = true;
    ranked.splice(0, ranked.length, ...ranked.filter(([, , exact]) => exact));
  }
  // Most relevant first while searching; catalog order otherwise.
  if (query.trim()) ranked.sort((a, b) => b[0] - a[0]);
  byId('product-options').append(...ranked.map(([, label]) => label));
  const visible = ranked.length;
  renderSelectResults(ranked.map(([, label]) => label));
  byId('picker-empty').hidden = visible > 0 && !productsLoading;
  setLoading('picker-empty', productsLoading);
  byId('picker-empty').textContent = productsLoading
    ? 'Memuat produk…' : 'Tidak ada produk yang cocok.';
}

const statNumber = new Intl.NumberFormat('id-ID');
const statTime = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// The overview strip: every figure comes from the rows on screen.
function renderSummary(visible = visibleProducts()) {
  const counted = visible.filter(product => Number.isSafeInteger(product.transactionCount));
  const done = visible.filter(product => product.countState === 'done').length;
  byId('stat-products').textContent = statNumber.format(visible.length);
  byId('stat-products-note').textContent = `dari ${statNumber.format(products.size)} produk dimuat`;
  byId('stat-paid').textContent = counted.length ? statNumber.format(counted.reduce((sum, product) => sum + product.transactionCount, 0)) : visible.length ? '…' : '0';
  byId('stat-paid-note').textContent = !visible.length ? '' : done === visible.length ? 'Semua produk sudah dihitung' : `${done} dari ${visible.length} produk sudah dihitung`;
  byId('stat-pinned').textContent = statNumber.format(visible.filter(product => pinned.has(product.id)).length);
  const latest = Math.max(0, ...visible.map(product => product.countedAt || 0));
  byId('stat-updated').textContent = latest ? statTime.format(new Date(latest)) : 'Belum ada';
}

// "Pilih semua" acts on the options the picker search leaves visible.
let pickerShown = [];
function renderSelectResults(shown) {
  pickerShown = shown;
  const button = byId('select-results');
  const searching = Boolean(byId('product-search').value.trim());
  const allChosen = shown.length > 0 && shown.every(label => selected.has(label.querySelector('input').value));
  button.disabled = !shown.length;
  button.dataset.mode = allChosen ? 'clear' : 'select';
  button.textContent = allChosen
    ? `Batalkan ${searching ? 'hasil ini' : 'semua'} (${shown.length})`
    : `Pilih ${searching ? 'semua hasil' : 'semua'} (${shown.length})`;
}

function renderCountStatus() {
  const visible = visibleProducts();
  const failed = visible.filter((product) => product.countState === 'error').length;
  const refreshing = visible.filter((product) => product.countState !== 'done' && product.countState !== 'error' && Number.isSafeInteger(product.transactionCount)).length;
  const done = visible.filter((product) => product.countState === 'done').length;
  const counting = visible.length - done - failed;
  byId('count-status').textContent = failed ? `${failed} jumlah gagal dimuat`
    : refreshing ? `Memakai jumlah tersimpan, memperbarui ${refreshing}…`
    : counting ? `Menghitung: ${done} dari ${visible.length} produk` : '';
  const progress = byId('count-progress');
  progress.hidden = !counting;
  progress.value = visible.length ? done / visible.length : 0;
  renderSummary(visible);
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
  if (!state.loaded) byId('transactions-body').replaceChildren(contentRow(transactionColumnCount(), 'Memuat transaksi…', true));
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
      state.columns = formColumns(data.transactions);
      renderTransactionHead(state.columns);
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
      const answers = new Map((transaction.customFields || []).map(field => [field.key, field.value]));
      row.append(cell(when), cell(transaction.customerName || '—'), emailCell(transaction.customerEmail),
        cell(transaction.customerPhone || '—', 'phone'), cell(paymentLabel(transaction.paymentMethod)),
        ...state.columns.map(column => clippedCell(answers.get(column.key))),
        cell(transaction.amount == null ? '—' : rupiah.format(Number(transaction.amount)), 'numeric'),
        statusCell, idCell(transaction.id));
      fragment.append(row);
      state.loaded++;
    }
    byId('transactions-body').append(fragment);
    const total = state.transactions.length;
    const emails = uniqueEmails(state.transactions);
    byId('copy-emails').disabled = !emails.length;
    byId('download-transactions').disabled = !total;
    iconButton(byId('copy-emails'), 'copy', `Salin semua email (${emails.length} email unik)`);
    if (!total) byId('transactions-body').replaceChildren(contentRow(transactionColumnCount(), 'Belum ada transaksi lunas.'));
    byId('transaction-status').textContent = state.loaded
      ? `${state.loaded} dari ${total} transaksi`
      : '';
    more.textContent = 'Tampilkan berikutnya';
    more.hidden = state.loaded === total;
  } catch (error) {
    if (state.controller.signal.aborted || activeDetail !== state) return;
    if (!state.loaded) byId('transactions-body').replaceChildren(contentRow(transactionColumnCount(), 'Transaksi belum dapat dimuat. Coba lagi.'));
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
  const state = { id: product.id, controller: new AbortController(), transactions: null, columns: [], loaded: 0, loading: false };
  activeDetail?.controller.abort();
  activeDetail = state;
  byId('detail-title').textContent = product.name;
  byId('transaction-total').textContent = product.countState === 'done' ? `${countLabel(product)} transaksi lunas` : 'Transaksi lunas';
  byId('transactions-body').replaceChildren();
  renderTransactionHead([]);
  byId('copy-emails').disabled = true;
  byId('download-transactions').disabled = true;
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
byId('select-results').addEventListener('click', () => {
  const choose = byId('select-results').dataset.mode !== 'clear';
  for (const label of pickerShown) {
    const checkbox = label.querySelector('input');
    checkbox.checked = choose;
    if (choose) selected.add(checkbox.value); else selected.delete(checkbox.value);
  }
  renderProducts();
  renderSelectResults(pickerShown);
  writeFiltersToUrl();
  void scheduleCounts();
});
byId('product-options').addEventListener('change', (event) => {
  const checkbox = event.target;
  if (checkbox.checked) selected.add(checkbox.value);
  else selected.delete(checkbox.value);
  renderSelectResults(pickerShown);
  renderProducts();
  writeFiltersToUrl();
  void scheduleCounts();
});
byId('published-only').addEventListener('change', (event) => {
  publishedOnly = event.target.checked;
  filterPicker();
  renderProducts();
  writeFiltersToUrl();
  void scheduleCounts();
});
// One column per checkout form field the product's buyers answered, at most eight.
function formColumns(transactions) {
  const columns = new Map();
  for (const transaction of transactions) {
    for (const field of transaction.customFields || []) {
      if (field?.key && !columns.has(field.key)) columns.set(field.key, field.label || field.key);
    }
  }
  return [...columns].slice(0, 8).map(([key, label]) => ({ key, label }));
}
function renderTransactionHead(columns) {
  const head = byId('transactions-head');
  for (const th of [...head.children]) if (th.dataset?.formColumn) th.remove();
  byId('nominal-head').before?.(...columns.map(column => {
    const th = document.createElement('th');
    th.scope = 'col';
    th.dataset.formColumn = column.key;
    th.textContent = column.label;
    if (column.label.length > 28) { th.className = 'clipped-head'; th.dataset.tooltip = column.label; }
    return th;
  }));
}
function transactionColumnCount() {
  return byId('transactions-head').children.length || 8;
}
function paymentLabel(method) {
  const value = String(method || '').trim();
  return value ? value.replace(/_/g, ' ') : '—';
}
// Long answers are cut to one line; the full text is in the tooltip.
function clippedCell(value) {
  const text = String(value ?? '').trim();
  const element = cell('');
  const content = document.createElement('span');
  content.textContent = text || '—';
  if (text.length > 32) { content.className = 'clipped'; content.dataset.tooltip = text; content.tabIndex = 0; }
  element.append(content);
  return element;
}
// IDs are rarely needed: show the start, the whole ID on hover or focus.
function idCell(id) {
  const value = String(id || '').trim();
  const element = cell('');
  const content = document.createElement('span');
  content.className = 'mono';
  content.textContent = value.length > 12 ? `${value.slice(0, 8)}…` : value || '—';
  if (value.length > 12) {
    content.className = 'mono id-short';
    content.dataset.tooltip = value;
    content.tabIndex = 0;
    content.setAttribute('aria-label', `ID transaksi ${value}`);
  }
  element.append(content);
  return element;
}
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
    iconButton(button, 'copy', `Salin email ${value}`, 'Salin email');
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
byId('table-search').addEventListener('input', (event) => {
  tableQuery = event.target.value;
  renderProducts();
});
byId('table-search').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && event.target.value) {
    event.target.value = '';
    tableQuery = '';
    renderProducts();
    event.preventDefault();
  }
});
// "/" jumps to the table search from anywhere outside a text field.
document.addEventListener('keydown', (event) => {
  const typing = event.target?.closest?.('input, select, textarea, [contenteditable="true"]');
  if (event.key !== '/' || typing || event.metaKey || event.ctrlKey || event.altKey || dialog.open) return;
  event.preventDefault();
  byId('table-search').focus();
});

// CSV of the open product's transactions, as shown in the detail panel.
function csvCell(value) {
  let text = String(value ?? '');
  // Spreadsheet apps run cells that start with these as formulas.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function transactionsCsv(transactions, columns) {
  const header = ['Tanggal (WIB)', 'Pelanggan', 'Email', 'Telepon', 'Metode', ...columns.map(column => column.label), 'Nominal', 'Status', 'ID transaksi'];
  const rows = transactions.map(transaction => {
    const date = transaction.createdAt == null ? null : new Date(Number(transaction.createdAt));
    const answers = new Map((transaction.customFields || []).map(field => [field.key, field.value]));
    return [date && Number.isFinite(date.getTime()) ? dateTime.format(date) : '', transaction.customerName, transaction.customerEmail,
      transaction.customerPhone, transaction.paymentMethod, ...columns.map(column => answers.get(column.key) ?? ''),
      transaction.amount ?? '', transaction.status, transaction.id];
  });
  return [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
}
byId('download-transactions').addEventListener('click', () => {
  const state = activeDetail;
  if (!state?.transactions) return;
  const blob = new Blob(['\ufeff', transactionsCsv(state.transactions, state.columns)], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  const name = (products.get(state.id)?.name || 'produk').replace(/[\\/:*?"<>|]+/g, ' ').trim();
  link.download = `${name} - transaksi lunas.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showToast(`${state.transactions.length} transaksi diunduh sebagai CSV`);
});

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
  renderSelectResults(pickerShown);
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
document.addEventListener('click', hideTooltip);
{
  const copyLabel = document.createElement('span');
  copyLabel.textContent = 'Salin tabel';
  byId('copy-products').replaceChildren(icon('copy'), copyLabel);
}
byId('toast-close').addEventListener('click', () => dismissToast());
iconButton(byId('toast-close'), 'close', 'Tutup notifikasi', 'Tutup');
window.addEventListener('popstate', readFiltersFromUrl);
renderPicker();
freshness = checkFreshness();
readFiltersFromUrl();
writeFiltersToUrl();
void loadProducts();

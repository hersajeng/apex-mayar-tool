const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copiedText = text; } } }); });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let releaseProducts, releaseTransactions;
    const productsGate = new Promise(resolve => { releaseProducts = resolve; });
    const transactionsGate = new Promise(resolve => { releaseTransactions = resolve; });
    await page.route('**/api/**', async route => {
      const url = route.request().url();
      let data;
      if (url.includes('?page=')) {
        await productsGate;
        data = { products: [{ id:'nov', name:'Tryout Mata November', status:'active', createdAt:1793491200000 }, {id:'oct',name:'Tryout Oktober', status:'active',createdAt:1790812800000}], nextPage:null };
      } else if (url.endsWith('/count')) data = { transactionCount:65 };
      else if (url.endsWith('/transactions')) {
        await transactionsGate;
        data = { transactions:Array.from({length:65},(_,i)=>({id:`t${i}`, customerName:`Peserta ${i+1}`, customerEmail:`peserta${i}@example.com`, createdAt:1793491200000,amount:99000,status:'paid'})), transactionCount:65 };
      } else data = {name:'Tryout Mata November',amount:99000,status:'active',type:'digital'};
      await route.fulfill({json:data});
    });
    await page.goto('http://localhost:3001');
    await page.locator('#products-body .spinner').waitFor();
    releaseProducts();
    await page.locator('[data-product-id="nov"]').waitFor();
    await page.locator('#published-only').focus();
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#published-only').isChecked(), false);
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#published-only').isChecked(), true);
    await page.locator('#selection-label').click();
    await page.waitForFunction(() => document.activeElement.id === 'product-search');
    for (const query of ['trynov','tynov']) {
      await page.locator('#product-search').fill(query);
      assert.equal(await page.locator('#product-options label:visible').count(),1);
      assert.match(await page.locator('#product-options label:visible').innerText(),/November/);
    }
    await page.locator('#selection-label').click();
    await page.locator('[data-pin-id="oct"]').click();
    assert.equal(await page.locator('#products-body [data-product-id]').first().getAttribute('data-product-id'),'oct');
    await page.locator('[data-pin-id="oct"]').click();
    await page.screenshot({path:'/tmp/apex-web-products.png',fullPage:true});
    await page.locator('[data-product-id="nov"]').click();
    await page.locator('#transactions-body .spinner').waitFor();
    assert.ok((await page.locator('#transactions-body').boundingBox()).height >= 180);
    await page.screenshot({path:'/tmp/apex-web-loading.png'});
    releaseTransactions();
    await page.waitForFunction(()=>document.querySelectorAll('#transactions-body tr').length===50);
    assert.equal(await page.locator('#transactions-body .spinner').count(),0);
    assert.match(await page.locator('#copy-emails').getAttribute('aria-label'),/65 email unik/);
    assert.equal(await page.locator('th #copy-emails').count(), 1);
    assert.equal(await page.locator('#transactions-body .badge-success').count(), 50);
    assert.equal(await page.locator('#transactions-body .badge-success').first().innerText(), 'Paid');
    await page.waitForFunction(() => document.querySelector('#detail-meta .badge-success'));
    const before = await page.locator('#transactions-body').boundingBox();
    await page.locator('#copy-emails').click();
    await page.locator('#toast:popover-open').waitFor();
    assert.match(await page.locator('#toast-message').innerText(), /65 email disalin/);
    assert.equal(await page.evaluate(() => window.copiedText.split(', ').length), 65);
    assert.deepEqual(await page.locator('#transactions-body').boundingBox(), before);
    await page.screenshot({path:'/tmp/apex-web-transactions.png'});
    await page.locator('#toast-close').click();
    await page.locator('#toast').waitFor({state:'hidden'});
    await page.locator('[data-email]').first().click();
    await page.locator('#toast:popover-open').waitFor();
    assert.match(await page.locator('#toast-message').innerText(), /1 email disalin/);
    await page.locator('#toast').waitFor({state:'hidden',timeout:6000});
    await page.locator('#close-detail').click();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.screenshot({path:'/tmp/apex-web-mobile.png',fullPage:true});
    await page.setViewportSize({width:1280,height:900});
    if (await page.locator('[data-pin-id="nov"]').getAttribute('aria-pressed') !== 'true') await page.locator('[data-pin-id="nov"]').click();
    assert.equal(await page.locator('[data-pin-id="nov"]').getAttribute('aria-pressed'), 'true');
    assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('apex-pinned-snapshots')).some(p => p.id === 'nov' && p.name === 'Tryout Mata November')));
    await page.unroute('**/api/**');
    let refreshCatalog, refreshCount;
    const refreshGate = new Promise(resolve => { refreshCatalog = resolve; });
    const countGate = new Promise(resolve => { refreshCount = resolve; });
    await page.route('**/api/**', async route => {
      if (route.request().url().endsWith('/count')) {
        await countGate;
        await route.fulfill({json:{transactionCount:72}});
      } else {
        await refreshGate;
        const second = route.request().url().includes('page=2');
        await route.fulfill({json:{ products: second ? [{id:'dec',name:'Tryout Desember',status:'active'}] : [{id:'nov',name:'Tryout Mata November Terbaru',status:'active'}], nextPage:second ? null : 2 }});
      }
    });
    await page.reload();
    await page.locator('[data-pin-id="nov"][aria-pressed="true"]').waitFor();
    assert.match(await page.locator('[data-product-id="nov"]').getAttribute('aria-label'), /Tryout Mata November$/);
    assert.match(await page.locator('[data-product-id="nov"]').locator('xpath=ancestor::tr').innerText(), /65/);
    assert.equal(await page.locator('#products-body .spinner').count(), 1);
    refreshCatalog(); refreshCount();
    await page.waitForFunction(() => document.querySelector('[data-product-id="nov"]').getAttribute('aria-label').includes('Terbaru'));
    await page.locator('[data-product-id="dec"]').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-product-id="nov"]').closest('tr').children[1].textContent === '72');
    assert.equal(await page.locator('#product-error').isVisible(), false);
    assert.equal(await page.locator('[data-product-id]').first().getAttribute('data-product-id'), 'nov');
    assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('apex-pinned-snapshots')).some(p => p.id === 'nov' && p.name.endsWith('Terbaru') && p.transactionCount === 72)));
    assert.deepEqual(errors,[]);
    console.log('PASS: content loaders, abbreviated search, pin order, transaction pagination, icon labels, mobile layout; no browser errors.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});

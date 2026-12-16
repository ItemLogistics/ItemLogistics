import { open, out } from './lib.mjs';
const b=process.argv[3]||'chromium'; let bad=0;
const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const {browser,context,page}=await open(+process.argv[2],{browser:b,locale:'de-DE'});
const errs=[]; page.on('pageerror',e=>errs.push(e.message)); let dlg=[]; page.on('dialog',d=>{dlg.push(d.message()); d.dismiss();});
const txt=s=>page.locator(s).innerText(); const vis=s=>page.locator(s).isVisible();
const scan=async s=>{await page.keyboard.type(s,{delay:8}); await page.keyboard.press('Enter');};
// Terminal
await page.goto('/Terminal');
await page.waitForTimeout(300); await scan('SFP-1G-LX'); await page.waitForTimeout(2200);
ok((await page.locator('body').innerText()).includes('SFP 1G LX') && !(await page.locator('#term-results, #term-picker').first().isVisible().catch(()=>false)),'terminal: card stays after 2 s');
const first=await page.evaluate(()=>document.getElementById('term-name')?.textContent||document.querySelector('[id*=item-name]')?.textContent);
await scan('TL-CABLE'); await page.waitForTimeout(800);
const second=await page.evaluate(()=>document.getElementById('term-name')?.textContent||document.querySelector('[id*=item-name]')?.textContent);
ok(first?.includes('SFP')&&second?.includes('Cable Tester'),'terminal: two scans in a row',[first,second].join(' | '));
await page.evaluate(()=>document.activeElement.blur()); await scan('SFP-1G-LX'); await page.waitForTimeout(800);
ok((await page.evaluate(()=>document.getElementById('term-search-input').value))==='SFP-1G-LX','terminal: scan without focus');
// Scan window
await page.goto('/'); await page.evaluate(()=>openScannerModal()); await page.waitForTimeout(700);
ok(await page.evaluate(()=>document.activeElement.id==='modal-manual-sku'),'scan window has the cursor');
await scan('TL-CABLE'); await page.waitForTimeout(700); ok((await txt('#item-name'))==='Cable Tester','scan window: first', await txt('#item-name'));
await scan('SFP-1G-LX'); await page.waitForTimeout(700); ok((await txt('#item-name'))==='SFP 1G LX','scan window: second');
// success message stays
await page.fill('#checkout-client-input','O\'Neil "<b>x</b>"'); await page.waitForTimeout(700);
await page.locator('#checkout-client-dd > *').last().dispatchEvent('mousedown'); await page.waitForTimeout(500);
ok((await page.inputValue('#checkout-client-input'))==='O\'Neil "<b>x</b>"','client with quotes created', await page.inputValue('#checkout-client-input'));
const before=await txt('#item-stats');
await page.locator('[onclick="doCheckout()"]').click(); await page.waitForTimeout(900);
ok(await vis('#scanner-action-alert'),'success message stays', await txt('#scanner-action-alert').catch(()=>'-'));
ok((await txt('#item-stats'))!==before,'numbers are refreshed');
await scan('GIBTSNICHT'); await page.waitForTimeout(700);
ok(await vis('#not-found') && !(await vis('#item-edit-link')) && !(await vis('#item-stock-badge').catch(()=>false)),'not found: nothing left of the last item');
await page.evaluate(()=>bootstrap.Modal.getInstance(document.getElementById('scannerModal')).hide()); await page.waitForTimeout(500);
// clients page delete
await page.goto('/Clients'); await page.locator('[onclick^="confirmDeleteClient"][data-name*="Neil"]').click(); await page.waitForTimeout(500);
ok((await page.locator('.modal.show, body').first().innerText()).includes('O\'Neil "<b>x</b>"')||dlg.some(d=>d.includes("O'Neil")),'client delete question', dlg.join());
// settings: names
for (const [tab,h] of [['categories','AddCategory'],['tags','AddTag']]) {
  await page.goto('/Settings?tab='+tab); const tok=await page.locator('input[name=__RequestVerificationToken]').first().inputValue();
  await page.request.post('/Settings?handler='+h,{form:{name:`');alert(1);('<i>`+tab,color:'#ff0000',__RequestVerificationToken:tok}});
  await page.goto('/Settings?tab='+tab); dlg=[];
  await page.locator('[data-name*="alert(1)"]').first().click(); await page.waitForTimeout(400);
  const e=page.locator('[onclick*="openEdit"][data-name*="alert(1)"]'); await page.goto('/Settings?tab='+tab);
  await e.click(); await page.waitForTimeout(400); const inp=await page.locator('.modal.show input[type=text], .modal.show input:not([type])').first().inputValue(); ok(inp.includes("');alert(1)"),tab+': edit shows the name',inp); await page.goto('/Settings?tab='+tab);
  const f=page.locator(`form[data-name*="alert(1)"] button`); await f.click(); await page.waitForTimeout(300);
  ok(dlg.length===1&&dlg[0].includes("');alert(1);('<i>"),tab+': name is only text',JSON.stringify(dlg));
}
// kit delete message
await page.goto('/Inventory'); await page.waitForTimeout(300);
// layouts
for (const u of ['/Settings?tab=users','/public','/Terminal','/Inventory','/Reports?tab=activity']) {
  await page.setViewportSize({width:390,height:800}); await page.goto(u); await page.waitForTimeout(400);
  const w=await page.evaluate(()=>[document.documentElement.scrollWidth,Math.max(0,...[...document.querySelectorAll('.table-responsive')].map(t=>t.scrollWidth-t.clientWidth))]);
  ok(w[0]<=390,'390px '+u,w.join()); if(u.includes('users')||u==='/public') await page.screenshot({path:out(process.argv[2])+`shot-${b}-${u.replace(/\W/g,'')}.png`});
}
await page.setViewportSize({width:1280,height:800});
// expiry sort
await page.goto('/Inventory'); const th=page.locator('th.sortable').nth(8); await th.click(); await page.waitForTimeout(200);
console.log('     expiry asc', (await page.$$eval('#inv-tbody tr',r=>r.slice(0,7).map(x=>x.cells[8].innerText.trim()+'/'+x.cells[8].dataset.sort))).join(' '));
// signed out
await page.goto('/Terminal'); await scan('SFP-1G-LX'); await page.waitForTimeout(600);
const p2=await context.newPage(); await p2.goto('/Inventory'); await p2.waitForTimeout(300);
await p2.evaluate(()=>openScannerModal('TL-CABLE')); await p2.waitForTimeout(800);
const saved=await context.cookies(); await context.clearCookies(); 
await scan('TL-CABLE'); await page.waitForTimeout(700); ok(await vis('#term-alert'),'signed out: terminal scan', await txt('#term-alert').catch(()=>'-'));
ok(!(await page.locator('body').innerText()).includes('nicht gefunden'),'not "not found"');
await p2.evaluate(()=>{document.getElementById('checkout-client-input').value='Sam'; doCheckout();}); await p2.waitForTimeout(700);
console.log('     scan window', await p2.locator('#scanner-action-alert').innerText());
console.log('     link', await p2.locator('#scanner-action-alert a').getAttribute('href').catch(()=>'none'));
const r=await p2.evaluate(async()=>{const x=await fetch('/api/inventory/status?sku=A');const y=await fetch('/api/inventory/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});return [x.status,y.status]}); ok(r.join()==='401,401','api 401',r.join());
await p2.goto('/Reports?tab=lost'); ok(p2.url().includes('/Auth/Login?ReturnUrl='),'page still leads to login',p2.url());
ok(errs.length===0,'no script errors',errs.join(' ; ')); await browser.close(); console.log(b,bad?bad+' FAILED':'all ok');

import { open, settled, until, watchCalls, holds } from './lib.mjs'; import { openDb } from './db.mjs'; import { scanKeys } from './keys.mjs';
const port=+process.argv[2], dir=new URL(`./.data/${port}/`,import.meta.url).pathname; let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const db=(sql,...a)=>{const d=openDb(dir+'inventory-dev.db'); try{return d.prepare(sql).all(...a);}finally{d.close();}};
const {browser,page,context}=await open(port,{locale:'de-DE',onContext:watchCalls}); await holds(context); const errs=[]; const watch=p=>{p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error'&&!m.location().url.includes('/api/clients'))errs.push(m.text())});}; watch(page);
// w: until every call of the page is answered and shown (settled in lib.mjs), except those the test holds back
const w=(p=page,except='')=>settled(p,{except}); const shot=n=>page.screenshot({path:dir+n+'.png'});
// Clients page
await page.goto('/Clients'); const add=async(first,nr)=>{await page.evaluate(()=>openClientEdit(null)); await w(); await page.fill('#edit-firstname',first); await page.fill('#edit-number',nr); if(nr==='K-100')await shot('c-edit'); const reload=page.waitForNavigation({waitUntil:'load'}).catch(()=>{}); await page.click('#btn-save-client'); await Promise.race([reload, page.waitForSelector('#client-edit-alert:not(.d-none)').catch(()=>{})]);}; // a save reloads the page and a refusal shows the alert: wait for either, not a fixed time
await add('Müller GmbH','K-100'); ok(db("select Number n from Clients where FirstName='Müller GmbH'")[0]?.n==='K-100','saved with number');
await add('Zweiter',' k-100 '); ok((await page.innerText('#client-edit-alert')).includes('gehört bereits zu Müller GmbH'),'number twice',await page.innerText('#client-edit-alert')); await page.goto('/Clients'); await add('Zweiter','K-200');
await page.goto('/Clients?q=k-10'); ok(await page.locator('tbody tr').count()===1,'search by number'); await shot('c-list');
const M=db("select Id from Clients where Number='K-100'")[0].Id, Z=db("select Id from Clients where Number='K-200'")[0].Id;
const items=db("select Id,Name,SKU from InventoryItems where ItemType=1 and SKU<>'' and Quantity-CheckedOutCount-LostCount-coalesce(OutForMaintenanceCount,0)>2 order by Id limit 4"), used=db("select Id,Name,SKU,Quantity from InventoryItems where ItemType=0 and SKU<>'' and Quantity>10 order by Id limit 1")[0], kit=db("select Id,Name,SKU from InventoryItems where ItemType=2 order by Id limit 1")[0];
  console.log('     ',items.map(i=>i.SKU),used.SKU,JSON.stringify(kit));
const last=()=>db('select InventoryItemId i,ClientId c,Quantity q,CheckedOutBy b from CheckoutRecords order by Id desc limit 1')[0];
// Terminal
await page.goto('/Terminal'); await w(); await shot('t0'); const scan=async c=>{await page.fill('#term-search-input',c); await page.press('#term-search-input','Enter'); await w();}; const bar=async()=>(await page.innerText('#term-for')).trim();
await scan(items[0].SKU); ok(await page.locator('#term-client').isVisible()&&(await page.innerText('#term-checkout-btn')).trim()==='Ausleihen','without client: as before'); await shot('t1');
await scan('k-100'); ok((await bar()).includes('Müller GmbH')&&await page.locator('#term-result').isVisible(),'item first, then client',await bar());
  ok(!await page.locator('#term-client').isVisible()&&(await page.innerText('#term-checkout-btn')).includes('an Müller GmbH'),'button names client'); await shot('t2');
await page.fill('#term-co-qty','2'); await scan('K-100'); ok(await page.inputValue('#term-co-qty')==='2','typed quantity stays');
for (const [n,it] of items.slice(0,3).entries()){ if(n)await scan(it.SKU); await page.click('#term-checkout-btn'); await w(); const r=last(); ok(r.i===it.Id&&r.c===M&&r.b==='Müller GmbH'&&r.q===(n?1:2),'booked '+it.SKU,JSON.stringify(r)+' '+await page.innerText('#term-alert')); }
await scan(used.SKU); await shot('t3'); await page.fill('#term-adjust-qty','3'); await page.click('#term-consume-btn'); await w(); ok(db('select ClientId c,Quantity q from StockMovements order by Id desc limit 1')[0].c===M,'used for client',await page.innerText('#term-alert'));
await scan('K-200'); ok((await bar()).includes('Zweiter')&&!await page.locator('#term-result').isVisible(),'next client: card of before is gone',await bar()); await shot('t4');
await page.click('#term-for button'); ok((await bar()).includes('Zuerst Kunde'),'released with x'); await scan(items[0].SKU);
  ok(await page.locator('#term-client').isVisible(),'asks again'); await page.click('#term-checkout-btn'); await w();
  ok((await page.innerText('#term-alert')).includes('wer ausleiht'),'no name, no booking');
// field finds number
await page.fill('#term-client-input','K-200'); await page.press('#term-client-input','Enter'); await w();
  ok(await page.inputValue('#term-client-input')==='Zweiter'&&await page.inputValue('#term-client-id')===String(Z),'number in client field');
  await page.fill('#term-client-input','mül'); await page.locator('#term-client-dd .client-row').first().waitFor(); await shot('t5'); ok((await page.innerText('#term-client-dd')).includes('K-100'),'list shows number');
  await page.locator('#term-client-dd .client-row').first().click(); await page.click('#term-checkout-btn'); await w(); ok(last().c===M,'field books');
  ok((await bar()).includes('Zuerst Kunde'),'a client of one item is not kept');
// a scanner into the field, as after "who takes it?": kept for the next items as well (#200)
  await scan(items[0].SKU); const lent=last(); await page.focus('#term-client-input'); await scanKeys(page,'K-200'); await until(async()=>(await bar()).includes('Zweiter')); await w();
  ok((await page.innerText('#term-checkout-btn')).includes('an Zweiter')&&await page.inputValue('#term-client-input')===''&&JSON.stringify(last())===JSON.stringify(lent),'scanned into the field: kept, nothing booked',await bar());
  await scan(items[1].SKU); ok((await page.innerText('#term-checkout-btn')).includes('an Zweiter'),'so is the next item for that client'); await page.click('#term-for button');
if(kit?.SKU){await scan(kit.SKU); await page.focus('#term-kit-by'); await scanKeys(page,'K-100'); await until(async()=>(await bar()).includes('Müller')); await w();
  ok(!await page.locator('#term-kit-client').isVisible()&&(await page.innerText('#term-kit-text')).includes('an Müller'),'into the field of a kit too'); await page.click('#term-for button'); ok(await page.inputValue('#term-kit-by')==='','let go of: the field is empty');}
// a name is in the field already, and Check Out asked for one: the code does not go on with that name, and the message goes (#200). into: typed by hand, and the scan as long after it as a hand needs
const into=async(id,before,code)=>{await page.fill(id,''); await page.locator(id).pressSequentially(before,{delay:90}); await page.waitForTimeout(250); await scanKeys(page,code);}; let late; const slowly=async code=>{late=null; await page.route('**/api/clients/search?q='+code,async r=>{await new Promise(d=>late=d); await r.continue();});};
  const answered=async code=>{late(); await w(); await page.unroute('**/api/clients/search?q='+code);};
  await scan(items[0].SKU); await page.click('#term-checkout-btn'); await w(); ok(await page.locator('#term-alert').isVisible(),'asks for a name'); await into('#term-client-input','Carl','K-200'); await until(async()=>(await bar()).includes('Zweiter')); await w();
  ok((await page.innerText('#term-checkout-btn')).includes('an Zweiter')&&!await page.locator('#term-alert').isVisible()&&await page.inputValue('#term-client-input')==='','scanned after a name: kept, and nothing asks any more',await page.inputValue('#term-client-input')); await shot('t9'); await page.setViewportSize({width:375,height:800}); await shot('t9-ph'); await page.setViewportSize({width:1280,height:800}); await page.click('#term-for button');
  await into('#term-client-input','Carl','NIEMAND-9'); await page.locator('#term-client-dd [data-create]').waitFor(); await w(); ok(await page.inputValue('#term-client-input')==='NIEMAND-9'&&!(await bar()).includes('Zweiter'),'a code nobody has: alone in the field',await page.inputValue('#term-client-input'));
if(kit?.SKU){await scan(kit.SKU); await into('#term-kit-by','Carl','K-100'); await until(async()=>(await bar()).includes('Müller')); await w(); await page.click('#term-for button'); ok(await page.inputValue('#term-kit-by')==='','so in a kit');
  await slowly('K-200'); await into('#term-kit-by','Carl','K-200'); await until(()=>late); await page.click('#term-for button'); await page.locator('#term-for input').pressSequentially('mül'); await page.locator('#term-for .client-row').first().click(); await answered('K-200');
  ok((await bar()).includes('Müller')&&(await page.innerText('#term-kit-text')).includes('an Müller')&&(await page.innerText('#term-alert')).includes('K-200'),'a late answer does not replace the client picked by hand',await bar()+' '+await page.innerText('#term-alert')); await page.click('#term-for button');}
  await scan(items[0].SKU); await slowly('K-200'); await into('#term-client-input','','K-200'); await until(()=>late); await page.fill('#term-search-input','K-100'); await page.press('#term-search-input','Enter'); await until(async()=>(await bar()).includes('Müller')); await answered('K-200'); ok((await bar()).includes('Müller'),'nor the one scanned after it',await bar()); await page.click('#term-for button');
// by hand
await page.click('#term-for button'); await page.locator('#term-for input').pressSequentially('zwei'); await page.locator('#term-for .client-row').first().waitFor(); await w(); await shot('t6');
  await page.locator('#term-for .client-row').first().click(); await w(); ok((await bar()).includes('Zweiter'),'picked by hand');
  await page.keyboard.type(items[1].SKU); await page.keyboard.press('Enter'); await w();
  ok((await page.innerText('#term-checkout-btn')).includes('an Zweiter'),'scan without a click works');
// kit
if(kit?.SKU){await scan(kit.SKU); await shot('t7'); ok(!await page.locator('#term-kit-client').isVisible(),'kit asks no name');
  if(await page.locator('#term-kit .term-btn-lg').isEnabled()){await page.locator('#term-kit .term-btn-lg').click(); await w();
  const k=db('select ClientId c,CheckedOutBy b from KitCheckouts order by Id desc limit 1')[0]; ok(k.c===Z,'kit booked',JSON.stringify(k));}}
// kit with the kits module off: the panel only offers to check in the kits that are out, and goes when none is out
if(kit?.SKU){const out=()=>db('select Id from KitCheckouts where KitItemId=? and CheckedInAt is null and IsLost=0',kit.Id).length, was=db("select Value v from AppSettings where Key='module.kits.enabled'")[0]?.v;
  db("insert or replace into AppSettings(Key,Value,UpdatedAt) values('module.kits.enabled','false','2026-01-01 00:00:00')");
  const p3=await context.newPage(); watch(p3); await p3.goto('/Terminal'); const s4=async c=>{await p3.fill('#term-search-input',c); await p3.press('#term-search-input','Enter'); await w(p3);};
  await s4(kit.SKU); const n=out(); await p3.screenshot({path:dir+'t7-off.png'});
  ok(n>0&&await p3.locator('#term-kit').isVisible()&&!await p3.locator('#term-kit .term-btn-lg, #term-kit-by').count()&&await p3.locator('#term-kit .btn-success').count()===n,'kits off: only check-in',n);
  while(out()&&await p3.locator('#term-kit .btn-success').count()){const before=out(); await p3.locator('#term-kit .btn-success').first().click(); await w(p3); if(out()===before)break;}
  ok(out()===0,'kits off: kits checked in',await p3.innerText('#term-alert').catch(()=>''));
  await s4(kit.SKU); ok(await p3.locator('#term-result').isVisible()&&!await p3.locator('#term-kit').isVisible(),'kits off, none out: no kit panel');
  await p3.close(); was===undefined?db("delete from AppSettings where Key='module.kits.enabled'"):db("update AppSettings set Value=? where Key='module.kits.enabled'",was);}
// quick: client B and then at once an item
let hold; await page.route('**/api/scan?code=K-100',async r=>{await new Promise(d=>hold=d); await r.continue();}); await page.fill('#term-search-input','K-100');
  await page.press('#term-search-input','Enter'); await until(()=>hold);
  await page.fill('#term-search-input',items[1].SKU); await page.press('#term-search-input','Enter'); await w(page,'code=K-100'); hold(); await w();
  ok((await bar()).includes('Müller')&&(await page.innerText('#term-checkout-btn')).includes('an Müller')&&await page.locator('#term-result').isVisible(),'late answer still changes client');
  await page.unroute('**/api/scan?code=K-100');
// both
db("update Clients set Number=? where Id=?",items[2].SKU.toLowerCase(),Z); await scan(items[1].SKU); await scan(items[2].SKU);
  ok(await page.locator('#term-picker-list button').count()===2,'item and client: asks'); await shot('t8');
  await page.locator('#term-picker-list button').first().click(); await w();
  ok((await bar()).includes('Zweiter')&&(await page.innerText('#term-item-name'))===items[1].Name,'client chosen, item of before is back'); await scan(items[2].SKU);
  await page.locator('#term-picker-list button').nth(1).click(); await w(); ok((await page.innerText('#term-item-name'))===items[2].Name,'item chosen');
  db("update Clients set Number='K-200' where Id=?",Z);
await scan('GIBTSNICHT'); ok(await page.locator('#term-notfound').isVisible()&&(await bar()).includes('Zweiter'),'unknown code keeps client');
await page.setViewportSize({width:375,height:800}); await scan(items[1].SKU); await shot('t-ph'); ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'phone width'); await page.setViewportSize({width:1280,height:800});
// 10 minutes, in a context of its own: the clock of a test replaces the time of each key in all pages of its context, and a scan on a busy
// computer would be taken for typing
const timed=await browser.newContext({baseURL:`http://localhost:${port}`,locale:'de-DE',storageState:await context.storageState()}); await watchCalls(timed); const p2=await timed.newPage(); watch(p2); await p2.clock.install(); await p2.goto('/Terminal'); const s2=async c=>{await p2.fill('#term-search-input',c);
  await p2.press('#term-search-input','Enter'); await p2.clock.runFor(100); await w(p2);}; await s2('K-100'); await p2.clock.runFor(9*60000);
  ok((await p2.innerText('#term-for')).includes('Müller'),'9 minutes'); await s2(items[1].SKU); await p2.clock.runFor(9*60000);
  ok((await p2.innerText('#term-for')).includes('Müller'),'a scan starts again'); await p2.clock.runFor(61000);
  ok(!(await p2.innerText('#term-for')).includes('Müller')&&await p2.locator('#term-client').isVisible(),'released after 10 minutes'); await timed.close();
// scan window
// Bootstrap ignores a click on the close button while the window still opens
const openScan=async()=>{await page.evaluate(()=>openScannerModal()); await page.waitForFunction(()=>!bootstrap.Modal.getInstance(document.querySelector('#scannerModal'))._isTransitioning); await w();};
await page.goto('/Inventory'); await openScan(); await shot('w0'); const s3=async c=>{await page.fill('#modal-manual-sku',c); await page.press('#modal-manual-sku','Enter'); await w();}; const bar3=async()=>(await page.innerText('#scan-for')).trim();
await s3(items[0].SKU); await page.fill('#action-qty','2'); await s3('K-100');
  ok((await bar3()).includes('Müller')&&await page.locator('#btn-checkout').isVisible()&&await page.inputValue('#action-qty')==='2','window: item first');
  await shot('w1'); await page.click('#btn-checkout'); await w(); ok(last().c===M&&last().q===2,'window: booked',await page.innerText('#scanner-action-alert'));
  await s3(used.SKU); await page.click('#btn-consume'); await w();
  ok(db('select ClientId c from StockMovements order by Id desc limit 1')[0].c===M,'window: used',await page.innerText('#scanner-action-alert'));
await s3('K-200'); ok((await bar3()).includes('Zweiter')&&!await page.locator('#scanner-result').isVisible(),'window: next client');
  await Promise.all([page.waitForNavigation(),page.locator('#scannerModal .modal-header .btn-close').click()]); await w(); await openScan();
  const desk=async()=>(await page.innerText('#desk-for')).trim(); ok((await bar3()).includes('Zweiter')&&(await desk()).includes('Zweiter'),'window: closed and the page loaded anew, the client is kept'); await page.locator('#scannerModal .modal-header .btn-close').click();
  await page.waitForFunction(()=>!document.body.classList.contains('modal-open')); await w(); await openScan(); ok((await bar3()).includes('Zweiter'),'window: closing does not release'); await page.click('#scan-for button'); ok(!(await bar3()).includes('Zweiter')&&await desk()==='','window: released there, it is gone from the desk as well'); await page.reload(); await w(); ok(await desk()==='','and stays so');
// a scanner into the field of the scan window: kept for the next items as well (#200); typed there it is for that item only
await openScan(); await s3(items[0].SKU); await page.fill('#checkout-client-input','K-200'); await page.press('#checkout-client-input','Enter'); await w(); ok(await page.inputValue('#checkout-client-input')==='Zweiter'&&!(await bar3()).includes('Zweiter')&&await desk()==='','window: typed into the field, for this item only');
  await page.fill('#checkout-client-input',''); await scanKeys(page,'K-100'); await until(async()=>(await bar3()).includes('Müller')); await w(); ok((await desk()).includes('Müller')&&(await page.innerText('#checkout-text')).includes('an Müller GmbH')&&!await page.locator('#checkout-client').isVisible(),'window: scanned into the field, kept',await bar3()); await shot('w2');
  await s3(items[1].SKU); ok((await page.innerText('#checkout-text')).includes('an Müller GmbH'),'window: the next item is for that client'); await page.click('#scan-for button'); ok(await desk()===''&&await page.locator('#checkout-client').isVisible()&&await page.inputValue('#checkout-client-input')==='','window: let go of, it asks again');
  await into('#checkout-client-input','Carl','K-200'); await until(async()=>(await bar3()).includes('Zweiter')); await w(); ok((await desk()).includes('Zweiter')&&(await page.innerText('#checkout-text')).includes('an Zweiter'),'window: scanned after a name, kept'); await shot('w3'); await page.setViewportSize({width:375,height:800}); await shot('w3-ph'); await page.setViewportSize({width:1280,height:800}); await page.click('#scan-for button');
  await slowly('K-200'); await page.focus('#checkout-client-input'); await scanKeys(page,'K-200'); await until(()=>late); await page.locator('#scannerModal .modal-header .btn-close').click(); await page.waitForFunction(()=>!document.body.classList.contains('modal-open')); await answered('K-200'); ok(await desk()==='','window: closed before the answer, nobody is kept',await desk());
// item window
await page.goto('/Inventory'); await page.evaluate(i=>openItemModal(i),items[1].Id); await w(); await page.fill('#co-by','K-100'); await page.press('#co-by','Enter'); await w(); ok(await page.inputValue('#co-by')==='Müller GmbH','item window finds number'); await shot('i1');
// client window
await page.goto('/Clients?open='+M); await page.locator('#client-history [data-show]').first().waitFor(); await w(); console.log('     ',(await page.innerText('#client-history')).replace(/\s+/g,' ').slice(0,400));
  ok((await page.innerText('#client-history')).includes('Verbraucht 2'),'used items in the window'); await page.click('[data-show="Used"]'); await shot('c-view');
  const csv=await page.evaluate(async i=>(await (await fetch(`/api/clients/${i}/history.csv?show=Used`)).text()),M);
  ok(csv.trim().split('\n').length===3,'csv of used',csv.split('\n')[1]);
await page.goto('/Reports?tab=checkout&show=All'); ok(!(await page.locator('select[name=show]').innerText()).includes('Verbraucht'),'report has no used state');
ok(errs.length===0,'no script errors',errs.join(' | ')); await browser.close(); console.log(bad?bad+' FAILED':'all ok');

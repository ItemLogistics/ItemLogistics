import { open } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port=+process.argv[2], dir=new URL(`./.data/${port}/`,import.meta.url).pathname; let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const db=(sql,...a)=>{const d=new DatabaseSync(dir+'inventory-dev.db',{timeout:20000}); try{return d.prepare(sql).all(...a);}finally{d.close();}};
const {browser,page}=await open(port,{locale:'de-DE'}); const errs=[],dlg=[]; page.on('pageerror',e=>errs.push(e.message)); page.on('dialog',d=>{dlg.push(d.message()); d.accept();}); const w=ms=>page.waitForTimeout(ms??500);
const [a,b,c]=db("select Id,Name,SKU,Location from InventoryItems where SKU in ('NB-14','MON-27','KIT-FIBER') order by SKU desc").sort((x,y)=>x.SKU<y.SKU?1:-1).map(x=>x);
  const A=[a,b,c].find(x=>x.SKU==='NB-14'),B=[a,b,c].find(x=>x.SKU==='MON-27'),K=[a,b,c].find(x=>x.SKU==='KIT-FIBER');
  const W=db("select Id from Locations where Name='Workbench'")[0].Id, code='LOC'+String(W).padStart(5,'0');
let slow=null; await page.route('**/api/**',async r=>{const u=r.request().url(); if(slow&&u.includes(slow))await new Promise(d=>setTimeout(d,1500)); await r.continue().catch(()=>{});});
for (const win of [false,true]) { const n=win?'window':'terminal', inp=win?'#modal-manual-sku':'#term-search-input', box=win?'#scan-location':'#term-location'; slow=null;
 await page.goto(win?'/Inventory':'/Terminal'); if(win){await page.evaluate(()=>openScannerModal()); await w(800);} const scan=async(x,ms=700)=>{await page.fill(inp,x); await page.press(inp,'Enter'); await w(ms);};
 const move=()=>page.locator(box+' [data-move]'); 
 await scan(A.SKU); slow='MON-27'; await scan(B.SKU,50); await scan(code); ok(!await move().count(),n+': quick second scan offers nothing'); await w(1500); ok(await page.locator(box).isVisible(),n+': late answer ignored');
 slow=null; await scan(A.SKU); await scan(code); await scan(code); ok((await page.innerText(box)).includes(A.Name)&&await move().count()===1,n+': label twice keeps the offer');
 slow='/move'; await move().click(); await scan(B.SKU); await w(1800); const card=win?'#item-name':'#term-item-name';
   ok(await page.innerText(card)===B.Name&&!await page.locator(box).isVisible(),n+': slow move leaves the next card',await page.innerText(win?'#scanner-action-alert':'#term-alert'));
   ok(db('select Location l from InventoryItems where Id=?',A.Id)[0].l==='Workbench',n+': moved'); db('update InventoryItems set Location=? where Id=?',A.Location,A.Id);
   slow=null;
 if(!win){await scan(A.SKU); await page.fill(inp,''); await page.type(inp,'Switch',{delay:60}); await w(700); await scan(code);
   ok(!await move().count(),'terminal: other list while typing forgets'); await scan(A.SKU); await page.fill(inp,''); await page.type(inp,code,{delay:330});
   await page.press(inp,'Enter'); await w(700); ok(await move().count()===1,'terminal: label typed slowly keeps the offer');}
 else {await scan(K.SKU); ok(/verfügbar 1\b/i.test((await page.innerText('#item-stats')).replace(/\s+/g,' '))&&!await page.locator('#consumable-actions').isVisible(),'window: kit',(await page.innerText('#item-stats')).replace(/\s+/g,' '));}}
// long words
db("update InventoryItems set Name=? where Id=?",'Bohrmaschinenzubehörkoffer'.repeat(4),A.Id); db('update InventoryItems set Location=? where Id=?','Workbench',A.Id);
  await page.setViewportSize({width:375,height:750}); await page.goto('/Terminal'); await page.fill('#term-search-input',code);
  await page.press('#term-search-input','Enter'); await w(700); ok(await page.evaluate(()=>document.documentElement.scrollWidth<=376),'phone: long name');
  await page.screenshot({path:dir+'long.png'}); await page.setViewportSize({width:1280,height:800});
// settings: manage, count, delete
await page.goto('/Settings?tab=locations'); await page.click('button[data-bs-target="#addLocationModal"]'); await w(); await page.fill('#add-loc-name','Aa Empty'); await Promise.all([page.waitForNavigation(),page.press('#add-loc-name','Enter')]);
const row=page.locator('tr').filter({has:page.locator('button[data-name="Aa Empty"]')}); await page.evaluate(()=>openManageLocationModal('Aa Empty')); await w(800);
  await page.evaluate(()=>mgrAddItem()); await w(800); await Promise.all([page.waitForNavigation(),page.locator('#manageLocationModal .btn-close').click()]);
  ok((await row.innerText()).includes('1'),'count is fresh after managing',page.url().split('?')[1]);
const id=db("select Id from Locations where Name='Aa Empty'")[0].Id; db("update InventoryItems set Location='Aa Empty' where Id=?",B.Id);
  await Promise.all([page.waitForNavigation(),row.locator('form button').click()]);
  ok((await page.innerText('.alert-danger')).includes('inzwischen'),'changed meanwhile: refused',dlg.at(-1));
  await Promise.all([page.waitForNavigation(),row.locator('form button').click()]);
  ok(!db('select 1 from Locations where Id=?',id).length&&dlg.at(-1).includes('2 Artikel'),'then deleted',dlg.at(-1));
// printer icon after a search
await page.goto('/Reports?tab=barcodes&show=locations'); await page.fill('#f-bc-q','Workb'); await w(600);
  await page.goto('/Reports?tab=barcodes&show=locations&pick='+db("select Id from Locations where Name='Rack Lab'")[0].Id); await w(900);
  ok(await page.locator('.barcode-card',{hasText:'Rack Lab'}).isVisible(),'picked card visible'); await page.goto('/Reports?tab=barcodes&show=locations'); await w(600);
  ok(await page.inputValue('#f-bc-q')==='Workb','search still remembered');
// edit form open during a move
await page.goto('/Inventory?open='+B.Id); await w(1200); await page.evaluate(id=>window.openEditModal?openEditModal(id):0,B.Id).catch(e=>console.log(e.message));
  await w(900); if(await page.locator('#edit-location').isVisible()){db("update InventoryItems set Location='Rack Lab' where Id=?",B.Id);
  await page.fill('#edit-description','neu').catch(()=>{});
  const [r]=await Promise.all([page.waitForResponse(x=>x.url().includes('/api/inventory/edit')&&x.request().method()==='POST'),page.evaluate(()=>(window.saveEdit||window.saveEditItem||window.submitEditItem)())]);
  console.log('     ',(await r.text()).slice(0,100)); ok(db('select Location l from InventoryItems where Id=?',B.Id)[0].l==='Rack Lab','edit form keeps the move');
  } else ok(false,'edit form not open');
ok(!errs.length,'no script errors',errs.join('|')); await browser.close(); console.log(bad?bad+' FAILED':'all ok');

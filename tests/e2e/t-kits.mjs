// Kits and maintenance in the browser (#65 step 10e): the members in the edit window, a kit out and back in the item
// window and on the Terminal with the count of what was used, "Skip for now" only while the reports are there, an item
// out for maintenance and back. What is booked is read from the database.
import { open, out } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port=+process.argv[2], O=out(port); let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const db=(sql,...a)=>{const d=new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`,import.meta.url).pathname,{timeout:5000}); try{const s=d.prepare(sql); return /^select/i.test(sql)?s.all(...a):s.run(...a);}finally{d.close();}};
const set=(k,v)=>db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')",k,v);
const {browser,context,page}=await open(port,{locale:'de-DE',viewport:{width:1300,height:950}}); const errs=[]; const watch=p=>p.on('pageerror',e=>errs.push(e.message)); watch(page);
for(const [k,v] of [['module.kits.enabled','true'],['module.kits.reconcile','true'],['module.kits.reconcile.mode','used'],['module.maintenance.enabled','true']]) set(k,v);
const until=async(f,ms=30000)=>{for(const end=Date.now()+ms;Date.now()<end;await page.waitForTimeout(50)) if(await f()) return true; return false;};
await page.goto('/Inventory');
const mk=(name,itemType,quantity,sku)=>page.evaluate(async b=>(await (await apiSend('/api/inventory/create',b)).json()).id,{name,itemType,quantity,sku,minimumQuantity:0});
const drill=await mk('E-Bohrer','Reusable',5,'E-DRILL'), tape=await mk('E-Band','Consumable',20,'E-TAPE'), kit=await mk('E-Koffer','Kit',1,'E-KIT');
const members=()=>db('select ComponentItemId i,Quantity q from KitComponents where KitItemId=? order by Id',kit).map(m=>m.i+'x'+m.q).join();
const left=()=>db('select Quantity q from InventoryItems where Id=?',tape)[0].q, away=()=>db('select CheckedOutCount o,OutForMaintenanceCount m from InventoryItems where Id=?',drill)[0];
const last=()=>db('select * from KitCheckouts where KitItemId=? order by Id desc limit 1',kit)[0];

// The edit window: search, add, change, remove
await page.goto('/Inventory'); await page.evaluate(id=>openEditModal(id),kit); await page.waitForSelector('#edit-kit-search',{state:'visible'});
for(const name of ['E-Bohrer','E-Band']){ await page.fill('#edit-kit-search',name); await page.locator('#edit-kit-dd div',{hasText:name}).first().dispatchEvent('mousedown');
  await page.locator('#edit-kit-members',{hasText:name}).waitFor(); }
ok(members()===`${drill}x1,${tape}x1`,'members added',members());
const line=name=>page.locator('#edit-kit-members > div',{hasText:name});
await line('E-Band').locator('input').fill('4'); await line('E-Band').locator('input').press('Tab'); ok(await until(()=>members()===`${drill}x1,${tape}x4`),'quantity changed',members());
await line('E-Bohrer').locator('button').click(); ok(await until(async()=>await line('E-Bohrer').count()===0)&&members()===`${tape}x4`,'member removed',members());
await page.evaluate(id=>addKitMember(id),drill); ok(await until(async()=>await line('E-Bohrer').count()===1)&&members()===`${tape}x4,${drill}x1`,'and added again',members());
// Another window took it out in the meantime: the refusal is shown, and the line goes
db('delete from KitComponents where KitItemId=? and ComponentItemId=?',kit,drill); await line('E-Bohrer').locator('button').click();
ok(await until(async()=>await line('E-Bohrer').count()===0)&&await line('E-Band').count()===1&&await page.locator('text=Der Artikel gehört nicht zu diesem Kit.').first().isVisible(),'a member that is none is refused and leaves the list');
await page.screenshot({path:O+'kits-edit.png'}); await page.evaluate(id=>addKitMember(id),drill); ok(await until(()=>members()===`${tape}x4,${drill}x1`),'and added once more',members());

// The item window: out, then back with a count, once with Skip and once without
const show=async(p=page)=>{await p.goto('/Inventory'); await p.evaluate(id=>openItemModal(id),kit); await p.waitForSelector('#kit-co-by',{state:'visible'});};
const take=async()=>{await page.fill('#kit-co-by','Sam'); await page.click('button[onclick="handleKitCheckout()"]'); await page.locator('button[onclick^="handleKitCheckin("]').first().waitFor();};
const plus=(where,n)=>page.evaluate(([where,n])=>{for(let i=0;i<n;i++) [...document.querySelectorAll(where+' .modal-body button')].at(-1).click();},[where,n]);
await show(); await page.fill('#kit-co-qty','6'); await page.fill('#kit-co-by','Sam'); await page.click('button[onclick="handleKitCheckout()"]');
ok(await until(async()=>/E-Bohrer/.test(await page.innerText('#kit-shortage').catch(()=>'')))&&last()===undefined,'what is short is named, nothing booked',(await page.innerText('#kit-shortage')).replace(/\s+/g,' '));
await show(); await take(); ok(left()===16&&away().o===1,'kit out',left());
await page.locator('button[onclick^="handleKitCheckin("]').first().click(); await page.waitForSelector('#kit-recon-modal.show'); ok(await page.locator('#kit-recon-skip').isVisible(),'Skip while the reports are there');
await page.click('#kit-recon-skip'); ok(await until(()=>last().CheckedInAt!==null)&&last().NeedsReconciliation===1&&left()===16,'skipped: the kit waits for its count');
db('update KitCheckouts set NeedsReconciliation=0');

// Without the reports
set('module.reports.enabled','false'); const without=async p=>ok(await p.evaluate(()=>window.modules.reports)===false,'reports off');
await show(); await without(page); await take(); await page.locator('button[onclick^="handleKitCheckin("]').first().click(); await page.waitForSelector('#kit-recon-modal.show');
ok(await page.locator('#kit-recon-skip').count()===0&&await page.locator('#kit-recon-confirm').isVisible(),'item window: no Skip'); await plus('#kit-recon-modal',3); await page.screenshot({path:O+'kits-count.png'});
await page.click('#kit-recon-confirm'); ok(await until(()=>last().CheckedInAt!==null)&&last().NeedsReconciliation===0&&left()===13,'three used, one is back',left());
// A page that was open since before the reports were turned off can still send no count; everything out counts as used
{const post=(a,b)=>page.evaluate(([a,b])=>apiSend('/api/inventory/kit/'+a,b),[a,b]); await post('checkout',{kitId:kit,quantity:1,checkedOutBy:'Sam'}); await post('checkin',{kitCheckoutId:last().Id});
  ok(last().CheckedInAt!==null&&last().NeedsReconciliation===0,'a check-in without a count sets nothing aside');}
// A page that was loaded while kits was off cannot ask for the count: once kits is on again it books nothing and says so
{await show(); await take(); const n=left(), inButton=page.locator('button[onclick^="handleKitCheckin("]').first();
  set('module.kits.enabled','false'); await page.goto('/Inventory'); await page.evaluate(id=>openItemModal(id),kit); await inButton.waitFor(); ok(await page.locator('#kit-co-by').count()===0,'loaded while kits is off');
  set('module.kits.enabled','true'); await inButton.click(); await page.locator('#modal-alert.alert-danger',{hasText:'Diese Seite ist nicht mehr aktuell.'}).waitFor();
  ok(last().CheckedInAt===null&&left()===n,'kits on again: the old page books nothing and asks to be loaded again',left());
  await show(); await inButton.click(); await page.waitForSelector('#kit-recon-modal.show'); await page.click('#kit-recon-confirm'); ok(await until(()=>last().CheckedInAt!==null)&&left()===n+4,'loaded again: counted, all back',left());}
const before=left();

// The Terminal
const term=await context.newPage(); watch(term); await term.goto('/Terminal'); await without(term);
const scan=async c=>{await term.fill('#term-search-input',c); await term.press('#term-search-input','Enter'); await term.waitForSelector('#term-kit',{state:'visible'});};
await scan('E-KIT'); await term.fill('#term-kit-by','Kim'); await term.locator('#term-kit .term-btn-lg').click(); ok(await until(()=>last().CheckedOutBy==='Kim'),'Terminal: kit out');
await term.locator('#term-kit .btn-success').first().click(); await term.waitForSelector('#term-recon-modal.show'); ok(await term.locator('#term-recon-skip').count()===0,'Terminal: no Skip'); await term.screenshot({path:O+'kits-term.png'});
await term.click('#term-recon-confirm'); ok(await until(()=>last().CheckedInAt!==null)&&last().NeedsReconciliation===0&&left()===before,'nothing used, all back',left());
set('module.reports.enabled','true'); await term.goto('/Terminal'); await scan('E-KIT'); await term.fill('#term-kit-by','Kim'); await term.locator('#term-kit .term-btn-lg').click(); await until(()=>last().CheckedInAt===null);
await term.locator('#term-kit .btn-success').first().click(); await term.waitForSelector('#term-recon-modal.show'); ok(await term.locator('#term-recon-skip').isVisible(),'Terminal: Skip while the reports are there');
await term.click('#term-recon-skip'); ok(await until(()=>last().NeedsReconciliation===1),'and it waits for its count'); await term.close();

// Maintenance
await page.goto('/Inventory'); await page.evaluate(id=>openItemModal(id),drill); const send=page.locator('button[onclick="handleMaintenanceOut()"]'), back=page.locator('button[onclick="handleMaintenanceReturn()"]');
// Every booking shows the first tab again
const seen=b=>until(async()=>{await page.locator('[data-bs-target="#view-pane-maintenance"]').click().catch(()=>{}); return b.isVisible();});
await seen(send); await page.fill('#maint-qty','2'); await send.click(); ok(await seen(back)&&away().m===2,'two out for maintenance'); await page.screenshot({path:O+'kits-maint.png'});
await back.click(); ok(await seen(send)&&away().m===0,'and back');
ok(!errs.length,'no script errors',errs.join('|')); await browser.close(); console.log(bad?bad+' FAILED':'all ok');

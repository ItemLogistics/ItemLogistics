// n7/de-more.mjs: German, desktop, Admin, on from de-tabs: a lookup when the mode is switched (D5), returning part of a
// checkout, kits, and the rest; closes the German session.
import { ok, shared, port, H, O, dir, restart, db, id, item, openRecs, setting, diff, pushes, session, tools } from './common.mjs';
export async function run(S){
const {browser,page,errs,w,scan,list,button,alert,row,count,book,to,WHO,JOB,scanInto,note,inView,DISCARD,keptKeys,watch,losing,armLose}=S;
// D5: a lookup on its way when the mode is switched: said, not lost without a word
{
const lookups=u=>u.pathname==='/api/scan';
await page.route(lookups,async r=>{ await new Promise(res=>setTimeout(res,1500)); await r.continue(); });
await page.click('#term-list-btn'); await w(200); await scan('PSU-800',100); await page.click('#term-list-btn'); await w(2000);
const one=await alert();
ok(one==='PSU-800: Der Modus wurde gewechselt, bevor die Antwort kam. Erneut scannen.'&&await count()===0&&!await page.locator('#term-result').isVisible()&&(await page.getAttribute('#term-alert','class')).includes('alert-warning'),'D5: scanned one at a time, switched to the list before the answer: said, not in the list',one);
await scan('PSU-800',100); await page.click('#term-list-btn'); await w(2000); const two=await alert();
ok(two==='PSU-800: Der Modus wurde gewechselt, bevor die Antwort kam. Erneut scannen.'&&!await page.locator('#term-result').isVisible(),'D5: scanned into the list, switched to one at a time before the answer: said',two);
await page.click('#term-list-btn'); await w(300); ok(await count()===0,'D5: and not put into the hidden list',await count());
await page.unroute(lookups);
await scan('PSU-800'); ok(await count()===1,'D5: scanned again: in the list'); await page.click('#term-list-box [data-act=clear]'); await w(200);
}

// 2 of 5 back: 3 stay out, job and client history add up
await page.evaluate(()=>fetch('/api/inventory/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({itemId:13,checkedOutBy:'Beispiel AG',clientId:2,quantity:5,jobNumber:'J-88'})}));
await scan('HDD-12TB-SAS'); await row('HDD 12').locator('input[type=number]').fill('2'); await row('HDD 12').locator('input[type=number]').press('Tab'); await w(300);
ok((await button()).trim()==='2 zurückgeben','"Return 2"',await button()); await book();
const parts=db("select Quantity q,CheckedInAt i,ClientId c,JobNumber j,CheckedOutAt a,CheckedOutBy b from CheckoutRecords where InventoryItemId=13 and JobNumber='J-88' order by Id");
ok(parts.length===2&&parts[0].q===3&&!parts[0].i&&parts[1].q===2&&parts[1].i&&parts.every(p=>p.c===2&&p.a===parts[0].a&&p.b==='Beispiel AG'),'split: 3 out, 2 back, same client, job and time',JSON.stringify(parts));
ok(item('HDD-12TB-SAS').CheckedOutCount===3,'3 out');
await page.goto('/Reports?tab=jobs'); const card=page.locator('.job-card',{hasText:'J-88'}); const lines=await card.locator('tbody tr').allInnerTexts();
ok(lines.length===2&&lines.some(l=>/\b3\b/.test(l))&&lines.some(l=>/\b2\b/.test(l)),'jobs report: both parts',lines.join(' | '));
const hist=(await page.evaluate(()=>fetch('/api/clients/2/history').then(r=>r.json()))).filter(r=>r.jobNumber==='J-88');
ok(hist.length===2&&hist.reduce((n,r)=>n+r.quantity,0)===5&&hist.filter(r=>!r.checkedInAt).reduce((n,r)=>n+r.quantity,0)===3,'client history: 5 in all, 3 out',JSON.stringify(hist.map(r=>[r.quantity,r.standing])));
await page.goto('/Terminal'); await w(); await page.click('#term-list-btn'); await w(300);

// 10 on Shelf A1, 3 with Anna, one scanned, then Shelf B1
await page.goto('/Inventory'); const token=await page.inputValue('#af-token');
await page.evaluate(async t=>{await fetch('/Inventory?handler=CreateItem',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({name:'T-Bohrer',quantity:10,minimumQuantity:0,itemType:'Reusable',location:'Shelf A1',sku:'T-BOHRER',__RequestVerificationToken:t})});},token);
if(!item('T-BOHRER')) db("update InventoryItems set SKU='T-BOHRER' where Name='T-Bohrer'");
await page.evaluate(i=>fetch('/api/inventory/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({itemId:i,checkedOutBy:'Anna',quantity:3})}),id('T-BOHRER'));
await page.goto('/Terminal'); await w(); await page.click('#term-list-btn'); await w(300);
await scan('T-BOHRER'); await scan('LOC00008'); const ab=await row('T-Bohrer').innerText();
ok(ab.includes('Rückgabe von Anna. Der feste Platz bleibt Shelf A1')&&ab.includes('Stattdessen alle Stücke nach Shelf B1 umlagern'),'the row says the place stays, with one tap to move all',ab); await page.screenshot({path:O+'n7-ab.png',fullPage:true});
await book(); ok(item('T-BOHRER').Location==='Shelf A1'&&item('T-BOHRER').CheckedOutCount===2,'one back, the others stay on Shelf A1',item('T-BOHRER').Location+' '+item('T-BOHRER').CheckedOutCount);
await scan('T-BOHRER'); await scan('LOC00008'); await row('T-Bohrer').locator('[data-act=moveall]').click(); await w(300);
ok((await row('T-Bohrer').innerText()).includes('Alle Stücke werden nach Shelf B1 umgelagert'),'move all instead'); await book(); ok(item('T-BOHRER').Location==='Shelf B1'&&item('T-BOHRER').CheckedOutCount===1,'moved all',item('T-BOHRER').Location);

// kits: refused with a hint; its parts back one by one, then the kit check-in
const before=await count(); await scan('KIT-WORK');
ok((await alert()).includes('Workplace Kit ist ein Kit')&&await page.locator('#term-alert button',{hasText:'Kit öffnen'}).count()===1&&await count()===before,'kit refused with a hint to open it',await alert());
const kitCo=db('select Id from KitCheckouts where KitItemId=49 and CheckedInAt is null')[0].Id;
for(const [n,c] of ['NB-14','DOCK-USBC','MON-27'].entries()){ await scan(c); const r=page.locator('#term-list-box [data-i]').first(); ok((await r.innerText()).includes('Bei mehreren ausgeliehen'),'several have '+c+': it asks'); if(n===0) await page.screenshot({path:O+'n7-whose.png',fullPage:true});
  if(n===0) ok((await r.locator('[data-act=whose]').first().getAttribute('class')).includes('btn-outline-primary'),'holder choices look like buttons');
  await r.locator('[data-act=whose]',{hasText:'Lena Hartmann'}).click(); await w(300); ok((await r.innerText()).includes('Rückgabe von Lena Hartmann'),'chosen: Lena');
  if(n===0){ const c=r.locator('[data-act=whose][aria-pressed=true]'); ok((await c.getAttribute('class')).includes('btn-primary')&&!(await c.getAttribute('class')).includes('outline')&&await c.locator('.bi-check-circle-fill').count()===1&&(await c.innerText()).includes('Lena'),'the chosen holder is clearly marked'); }
  await book(); }
const back=await alert(); ok(back.includes('Alle Teile von Kit Workplace Kit sind zurück. Zum Abschluss das Kit zurückgeben.'),'the last part says the kit is back',back); await page.screenshot({path:O+'n7-kit.png',fullPage:true});
await page.click('#term-alert button:has-text("Kit öffnen")'); await w(900); ok(await page.locator('#term-result').isVisible()&&(await page.innerText('#term-item-name'))==='Workplace Kit','the link opens the kit');
await page.locator('#term-kit button',{hasText:'Zurückgeben'}).first().click(); await w(1200); const recon=page.locator('#term-recon-confirm'); if(await recon.isVisible()){await recon.click(); await w(1200);}
ok(db('select CheckedInAt from KitCheckouts where Id=?',kitCo)[0].CheckedInAt!==null,'kit check-in still works',await alert());
ok(diff().length===0,'counters match the records',JSON.stringify(diff()));

// duplicate SKUs ask
db("update InventoryItems set SKU='DUP-77' where Id in (3,4)"); await page.click('#term-list-btn'); await w(300); const n0=await count();
await scan('DUP-77'); ok(await page.locator('#term-picker').isVisible()&&await page.locator('#term-picker-list button').count()===2&&await count()===n0,'duplicate SKU: asks',await page.innerText('#term-picker'));
await page.locator('#term-picker-list button').nth(1).click(); await w(700); ok(await count()===n0+1&&!await page.locator('#term-picker').isVisible(),'the one picked is in the list',await page.innerText('#term-list-box [data-i]'));
// R4-5: a choice from the picker that the list cannot take now is named
db("update Clients set Number='DUP-77' where Id=2");
await to('Pick Test'); await scan('DUP-77'); const pickNames=await page.locator('#term-picker-list button').allInnerTexts();
await page.route('**/api/scan/move',async r=>{ await new Promise(res=>setTimeout(res,3000)); await r.continue(); });
await page.click('#term-list-box [data-act=send]'); await w(300);
const firstItem=db('select Name from InventoryItems where Id in (3,4) order by Id')[0].Name;
await page.locator('#term-picker-list button',{hasText:firstItem}).click(); await w(500);
await page.locator('#term-picker-list button',{hasText:'Beispiel AG'}).click(); await w(500); const picked=await alert();
ok(picked.includes(firstItem+': Eine Buchung wird gerade gesendet. Danach erneut scannen.')&&picked.includes('Beispiel AG: Eine Buchung wird gerade gesendet. Danach erneut scannen.'),'R4-5: picked item and client refused by name',pickNames.join(' / ')+' | '+picked);
await w(3200); await page.unroute('**/api/scan/move');
db("update Clients set Number=NULL where Id=2");
db("update InventoryItems set SKU='QSFP28-SR4' where Id=3"); db("update InventoryItems set SKU='SW-48G-POE' where Id=4");
ok(!errs.length,'no script errors (de, desktop)',errs.join(' | ')); await browser.close();
}

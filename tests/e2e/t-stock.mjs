import { open, out } from './lib.mjs'; import { openDb } from './db.mjs';
const port=+process.argv[2], api=process.argv[3]==='api';
const {browser,context,page}=await open(port,{locale:'de-DE'}); let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const errs=[]; page.on('pageerror',e=>errs.push(e.message)); const W=ms=>page.waitForTimeout(ms);
const q=(sql,...a)=>{const d=openDb(new URL(`./.data/${port}/inventory-dev.db`,import.meta.url).pathname,{readOnly:true}); const r=d.prepare(sql).all(...a); d.close(); return r;};
const post=(path,body)=>page.evaluate(async([p,b])=>{const token=document.querySelector('#af-token,[name=__RequestVerificationToken]')?.value; const r=await fetch(p,{method:'POST',headers:{'Content-Type':'application/json','RequestVerificationToken':token||''},body:JSON.stringify(b)}); return {s:r.status,t:await r.text()};},[path,body]);
const form=(h,b)=>page.evaluate(async([h,b])=>{const t=document.getElementById('af-token').value; const r=await fetch('/Inventory?handler='+h,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...b,__RequestVerificationToken:t})}); return {s:r.status,t:await r.text()};},[h,b]);
const diff=()=>q(`select i.Id,i.Name,i.CheckedOutCount c,(select coalesce(sum(Quantity),0) from CheckoutRecords r where r.InventoryItemId=i.Id and CheckedInAt is null and IsLost=0) r from InventoryItems i where ItemType=1 and CheckedOutCount<>(select coalesce(sum(Quantity),0) from CheckoutRecords r where r.InventoryItemId=i.Id and CheckedInAt is null and IsLost=0) order by i.Id`);
await page.goto('/Inventory');
console.log('     before:',JSON.stringify(diff()));
const mk=async(name,type,qty)=>JSON.parse((await post('/api/inventory/create',{name,quantity:qty,minimumQuantity:0,itemType:type})).t).id;
const drill=await mk('T-Bohrer','Reusable',40), screws=await mk('T-Schrauben','Consumable',20), kit=await mk('T-Kit','Kit',0);
for(const [componentItemId,quantity] of [[drill,1],[screws,2]]) await post('/api/inventory/kit/link',{kitId:kit,componentItemId,quantity});
const rs=await Promise.all(Array.from({length:60},(_,i)=>i%2?post('/api/inventory/kit/checkout',{kitId:kit,quantity:1,checkedOutBy:'Sam'}):post('/api/inventory/checkout',{itemId:drill,quantity:1,checkedOutBy:'Sam'})));
const codes={}; rs.forEach(r=>codes[r.s]=(codes[r.s]||0)+1); console.log('     60 parallel:',JSON.stringify(codes));
const item=id=>q('select * from InventoryItems where Id=?',id)[0]; const openQty=()=>q('select coalesce(sum(Quantity),0) n from CheckoutRecords where InventoryItemId=? and CheckedInAt is null and IsLost=0',drill)[0].n;
ok(item(drill).CheckedOutCount===openQty()&&openQty()<=40,'counter = open records',item(drill).CheckedOutCount+' / '+openQty());
const kits=q('select Id from KitCheckouts where KitItemId=?',kit); ok(item(screws).Quantity===20-2*kits.length&&item(screws).Quantity>=0,'screws fit the kits',item(screws).Quantity+' left, '+kits.length+' kits');
const recs=q('select Id from CheckoutRecords where InventoryItemId=? and KitCheckoutId is null and CheckedInAt is null',drill);
const back=await Promise.all([...recs,...recs].map(r=>post('/api/inventory/checkin',{recordId:r.Id})).concat([...kits,...kits].map(k=>post('/api/inventory/kit/checkin',{kitCheckoutId:k.Id,usage:[{consumableItemId:screws,usedQuantity:0}]}))));
ok(back.filter(r=>r.s===200).length===recs.length+kits.length,'each return works once',back.filter(r=>r.s===200).length+' of '+back.length+' ok');
ok(item(drill).CheckedOutCount===0&&openQty()===0,'all back',item(drill).CheckedOutCount+' / '+openQty()); ok(item(screws).Quantity===20,'screws back',String(item(screws).Quantity));
for(const [p,b] of [['checkout',{itemId:drill,checkedOutBy:'Sam'}],['consume',{itemId:screws}],['restock',{itemId:screws}],['kit/checkout',{kitId:kit,checkedOutBy:'Sam'}]]) for(const n of [0,-5]){const r=await post('/api/inventory/'+p,{...b,quantity:n}); ok(r.s===400,p+' '+n,r.s+' '+r.t.slice(0,60));}
console.log('     after:',JSON.stringify(diff()));
if(!api){
 const alert=async()=>(await page.locator('#edit-alert').isVisible())?(await page.locator('#edit-alert').innerText()).trim():'';
 const openEdit=async id=>{await page.goto('/Inventory'); await page.evaluate(i=>openEditModal(i),id); await page.locator('#edit-form').waitFor({state:'visible'}); await W(400);};
 const save=async()=>{await page.click('#edit-save-btn'); await W(900);};
 // stock changes while the window is open, only the name is edited
 await openEdit(screws); await post('/api/inventory/consume',{itemId:screws,quantity:3}); await page.fill('#edit-name','T-Schrauben 2'); await save();
 ok(item(screws).Quantity===17&&item(screws).Name==='T-Schrauben 2','rename keeps the new stock',item(screws).Name+' '+item(screws).Quantity);
 // both changed
 await openEdit(screws); await post('/api/inventory/consume',{itemId:screws,quantity:2}); await page.fill('#edit-quantity','30'); await save();
 ok(item(screws).Quantity===15&&(await alert()).includes('15'),'conflict is told',await alert()); await page.screenshot({path:out(port)+'conflict.png'});
 ok(await page.inputValue('#edit-quantity')==='30','typed number stays'); await save(); ok(item(screws).Quantity===30,'saving again takes it',String(item(screws).Quantity));
 // limit with maintenance
 await post('/api/inventory/checkout',{itemId:drill,quantity:2,checkedOutBy:'Sam'}); const m=await post('/api/inventory/maintenance/out',{itemId:drill,quantity:3}); console.log('     maintenance:',m.s);
 await openEdit(drill); await page.fill('#edit-quantity','3'); await save(); ok(item(drill).Quantity===40,'too low refused',await alert());
 const n=m.s===200?5:2; await page.fill('#edit-quantity',String(n)); await save(); ok(item(drill).Quantity===n,'down to what is away',String(item(drill).Quantity));
 const r=await form('UpdateItem',{id:drill,name:'x',quantity:1}); ok(item(drill).Name==='T-Bohrer','UpdateItem handler is gone',String(r.s));
}
ok(!errs.length,'no script errors',errs.join()); await browser.close(); console.log(bad?bad+' FAILED':'all ok');

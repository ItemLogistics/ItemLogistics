import { open } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port=+process.argv[2], dir=new URL(`./.data/${port}/`,import.meta.url).pathname; let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const db=(sql,...a)=>{const d=new DatabaseSync(dir+'inventory-dev.db',{timeout:20000}); try{return d.prepare(sql).all(...a);}finally{d.close();}};
const {browser,page}=await open(port); const errs=[]; page.on('pageerror',e=>errs.push(e.message)); page.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
const w=ms=>page.waitForTimeout(ms??500);
// category with the box ticked
await page.goto('/Settings?tab=categories'); await page.click('button[data-bs-target="#addCategoryModal"]'); await w();
await page.fill('#addCategoryModal input[name=name]','Power Tools'); await page.check('#addCatLocationRequired');
await Promise.all([page.waitForNavigation(),page.click('#addCategoryModal button[type=submit]')]);
const cat=db("select Id,LocationRequired from Categories where Name='Power Tools'")[0]; ok(cat?.LocationRequired===1,'category stored with box',JSON.stringify(cat));
// add item without location in that category
await page.goto('/Inventory'); await page.evaluate(()=>openAddItemModal()); await w(900);
await page.fill('#add-name','Drill'); ok(!await page.locator('#add-location-star').isVisible(),'no star at first');
await page.selectOption('#add-category',String(cat.Id)); ok(await page.locator('#add-location-star').isVisible(),'star after picking category');
await page.click('#add-save-btn'); await w(900); const a=await page.locator('#add-alert').innerText().catch(()=>''); 
ok(db("select count(*) n from InventoryItems where Name='Drill'")[0].n===0,'not saved without location',a);
await page.screenshot({path:dir+'add-refused.png'});
await page.fill('#add-location','Shelf A'); await page.click('#add-save-btn'); await w(1200);
ok(db("select count(*) n from InventoryItems where Name='Drill' and Location='Shelf A'")[0].n===1,'saved with location');
// item box on an item without category
await page.goto('/Inventory'); await page.evaluate(()=>openAddItemModal()); await w(900);
await page.fill('#add-name','Tape'); await page.check('#add-location-required'); ok(await page.locator('#add-location-star').isVisible(),'star from item box');
await page.fill('#add-location','Bin 2'); await page.click('#add-save-btn'); await w(1200);
const tape=db("select Id,LocationRequired from InventoryItems where Name='Tape'")[0]; ok(tape?.LocationRequired===1,'item box stored');
// edit: clear location refused
await page.goto('/Inventory'); await page.evaluate(id=>openEditModal(id),tape.Id); await w(1200);
ok(await page.isChecked('#edit-location-required')&&await page.locator('#edit-location-star').isVisible(),'edit shows box and star');
await page.fill('#edit-location',''); await page.evaluate(()=>saveEditItem()); await w(1000);
ok(db("select Location l from InventoryItems where Id=?",tape.Id)[0].l==='Bin 2','edit without location refused',await page.locator('#edit-alert').innerText().catch(()=>''));
await page.screenshot({path:dir+'edit-refused.png'});
// clear location in settings refused
await page.goto('/Settings?tab=locations'); await page.screenshot({path:dir+'locs.png'});
ok(errs.length===0,'no script errors',errs.join(' | ')); console.log(bad?bad+' FAILED':'all ok'); await browser.close();

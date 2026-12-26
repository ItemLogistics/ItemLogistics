import { open, watchCalls, settled } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port=+process.argv[2], dir=new URL(`./.data/${port}/`,import.meta.url).pathname; let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const db=(sql,...a)=>{const d=new DatabaseSync(dir+'inventory-dev.db',{timeout:20000}); try{return d.prepare(sql).all(...a);}finally{d.close();}};
const {browser,page}=await open(port,{locale:'de-DE',onContext:watchCalls}); const errs=[]; page.on('pageerror',e=>errs.push(e.message)); page.on('console',m=>{if(m.type()==='error')errs.push(m.text())}); let dlg=[]; page.on('dialog',d=>{dlg.push(d.message()); d.accept();});
const w=()=>settled(page), shown=id=>page.locator(id+'.show').waitFor(); const code=id=>'LOC'+String(id).padStart(5,'0'); const loc=n=>db('select Id from Locations where Name=?',n)[0]?.Id;
const used=db("select count(distinct Location) n from InventoryItems where coalesce(Location,'')<>''")[0].n, all=db('select count(*) n from Locations')[0].n; ok(used===all,'every location in use has a row',`${used}/${all}`);
// settings
await page.goto('/Settings?tab=locations'); await page.screenshot({path:dir+'set.png'});
await page.click('button[data-bs-target="#addLocationModal"]'); await shown('#addLocationModal'); await page.fill('#add-loc-name','Regal Ü9'); await Promise.all([page.waitForNavigation(),page.press('#add-loc-name','Enter')]);
ok((await page.locator('.alert-success').first().innerText()).includes('„Regal Ü9“ angelegt'),'created'); ok(await page.locator('tr',{hasText:'Regal Ü9'}).count()===1,'empty location listed');
await page.click('button[data-bs-target="#addLocationModal"]'); await shown('#addLocationModal'); await page.fill('#add-loc-name','regal ü9');
  await Promise.all([page.waitForNavigation(),page.press('#add-loc-name','Enter')]);
  ok((await page.locator('.alert-danger').first().innerText()).includes('schon vorhanden'),'twice refused');
const names=db('select Location n,count(*) c from InventoryItems where Location is not null group by Location order by c desc').map(r=>r.n); const [A,B]=names; console.log('     A',A,'B',B); const idA=loc(A), idB=loc(B), id9=loc('Regal Ü9');
const row=n=>page.locator('tr').filter({has:page.locator(`button[data-name="${n}"]`)});
await row('Regal Ü9').locator('button[onclick^=openRename]').click(); await shown('#renameLocationModal'); await page.fill('#renameLocTo','Regal Ü10'); await Promise.all([page.waitForNavigation(),page.click('#renameLocSubmit')]); ok(loc('Regal Ü10')===id9,'renamed, same id');
await row(B).locator('button[onclick^=openRename]').click(); await shown('#renameLocationModal'); ok(!await page.locator('#renameLocWarning').isVisible(),'no warning at first');
  await page.fill('#renameLocTo',A.toUpperCase());
  ok(await page.locator('#renameLocWarning').isVisible()&&await page.innerText('#renameLocSubmit')==='Zusammenlegen','merge warning',await page.innerText('#renameLocWarning'));
  await page.screenshot({path:dir+'merge.png'});
const nA=db('select count(*) n from InventoryItems where Location=?',A)[0].n,nB=db('select count(*) n from InventoryItems where Location=?',B)[0].n;
  await Promise.all([page.waitForNavigation(),page.click('#renameLocSubmit')]);
  ok(!loc(B)&&db('select count(*) n from InventoryItems where Location=?',A)[0].n===nA+nB,'merged',`${nA}+${nB}`);
const C=names.find(n=>n.startsWith('Cabinet')&&loc(n)), idC=loc(C); await Promise.all([page.waitForNavigation(),row(C).locator('form button').click()]); console.log('     ',dlg.at(-1)); ok(!loc(C)&&dlg.at(-1).includes('Artikel'),'deleted');
// print
await Promise.all([page.waitForNavigation(),row('Regal Ü10').locator('a[href*=pick]').click()]); await w();
  ok(await page.locator('.barcode-card.selected,.barcode-card.ticked,[data-pick="1"]').count()===1,'one card picked');
  console.log('     ',(await page.locator('body').innerText()).match(/.*(ausgewählt|Lagerorten).*/g)); await page.screenshot({path:dir+'print.png'});
// terminal
const item=db("select Id,Name,SKU,Location from InventoryItems where SKU<>'' and Location is not null and ItemType=0 limit 1")[0]??db("select Id,Name,SKU,Location from InventoryItems where SKU<>'' and Location is not null limit 1")[0]; console.log('     ',JSON.stringify(item));
await page.goto('/Terminal'); const scan=async(c)=>{await page.fill('#term-search-input',c); await page.press('#term-search-input','Enter'); await w();};
await scan(code(idA)); ok(await page.locator('#term-location').isVisible()&&!await page.locator('[data-move]').count(),'label alone: contents, no move'); await page.screenshot({path:dir+'t1.png'});
await scan(item.SKU); ok(await page.locator('#term-result').isVisible(),'item'); await scan(code(id9)); ok(await page.locator('[data-move]').isVisible(),'offer',await page.innerText('[data-move]')); await page.screenshot({path:dir+'t2.png'});
await page.click('[data-move]'); await w();
  ok(db('select Location l from InventoryItems where Id=?',item.Id)[0].l==='Regal Ü10','moved',await page.innerText('#term-alert'));
  ok((await page.innerText('#term-location-box')).includes(item.Name)&&!await page.locator('[data-move]').count(),'list is fresh, no second offer');
await page.locator('#term-location-box [data-item]').first().click(); await w(); ok(await page.locator('#term-result').isVisible(),'list opens item'); await scan(code(id9)); ok((await page.innerText('#term-location-box')).includes('schon hier'),'already here');
await scan(code(idB)); ok((await page.innerText('#term-alert')).includes('gibt es nicht mehr'),'merged label',await page.innerText('#term-alert')); await scan(code(idA)); ok(!await page.locator('[data-move]').count(),'after an error nothing is offered');
// scan window
await page.goto('/Inventory'); await page.evaluate(()=>openScannerModal()); await shown('#scannerModal'); const s2=async c=>{await page.fill('#modal-manual-sku',c); await page.press('#modal-manual-sku','Enter'); await w();};
await s2(item.SKU); await page.evaluate(()=>resetScanner()); await s2(code(idA));
  ok(await page.locator('#scan-location [data-move]').isVisible(),'window: offer after "Scan Another Item"'); await page.screenshot({path:dir+'w1.png'});
  await page.click('#scan-location [data-move]'); await w();
  ok(db('select Location l from InventoryItems where Id=?',item.Id)[0].l===A,'window: moved',await page.innerText('#scanner-action-alert'));
await s2('LOC99999'); ok(!await page.locator('#not-found').isVisible(),'window: gone label offers no new item'); await page.screenshot({path:dir+'w2.png'});
await page.evaluate(()=>{document.getElementById('modal-search-name').click()}); ok(await page.isChecked('#modal-search-name'),'name mode on'); await s2(code(idA)); ok(await page.locator('#scan-location').isVisible(),'name mode takes a label');
// phone width
await page.setViewportSize({width:375,height:750}); for (const u of ['/Settings?tab=locations','/Reports?tab=barcodes&show=locations','/Terminal']){await page.goto(u);
  await w(); ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'phone '+u);
  await page.screenshot({path:dir+'ph'+u.replace(/\W/g,'')+'.png'});}
// rights
const api=async(ctx)=>{const p=await ctx.newPage(); await p.goto('/');
  return p.evaluate(async([i,l,c])=>{const m=await fetch('/api/inventory/move',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({itemId:i,locationId:l})});
  const s=await (await fetch('/api/scan?code='+c)).json(); return [m.status,m.redirected,m.url.replace(location.origin,''),s.location?.canMove]},[item.Id,id9,code(id9)]);
  };
await browser.close(); for (const [role,name] of [[3,'role3'],[2,'role2'],[1,'role1']]){db(`update Users set Role=${role} where Username='testadmin'`);
  const x=await open(port,{locale:'de-DE'});
  console.log('     role',role,JSON.stringify(await api(x.context)), db('select Location l from InventoryItems where Id=?',item.Id)[0].l);
  db("update InventoryItems set Location=? where Id=?",A,item.Id); await x.browser.close();} db("update Users set Role=0 where Username='testadmin'");
ok(errs.length===0,'no script errors',errs.join(' | ')); console.log(bad?bad+' FAILED':'all ok');

// t-errs.mjs <port>: every page and settings tab, the item window and the scan window, as Admin, Manager, Viewer and Staff:
// no script errors (#47). Console errors are listed for information; the failed load of /Activity (404) is expected.
import { open, ok } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port=+process.argv[2], f=new URL(`./.data/${port}/inventory-dev.db`,import.meta.url).pathname; const db=s=>{const d=new DatabaseSync(f,{timeout:20000}); try{return d.prepare(s).all();}finally{d.close();}};
const tabs=['account','general','users','network','publicview','database','notifications','modules','categories','tags','locations','vendors','about','security','api'].map(t=>'/Settings?tab='+t);
const reps=['stock','checkout','lost','inventory','kits','expiry','barcodes','activity','valuation','forecast','maintenance','jobs'].map(t=>'/Reports?tab='+t);
const urls=['/','/Inventory','/Inventory?open=1','/Clients','/Clients?open=1','/Terminal','/public','/Activity','/Reports','/Reports?tab=barcodes&show=locations',...reps,...tabs]; const perRole={};
for(const [role,name] of [[0,'Admin'],[1,'Manager'],[2,'Viewer'],[3,'Staff']]){ db(`update Users set Role=${role} where Username='testadmin'`); const {browser,page}=await open(port,{locale:'de-DE'}); let at=''; const seen=new Set();
 page.on('pageerror',e=>{const k=at+' '+e.message+' @ '+((e.stack||'').split('\n')[1]||'').trim(); if(!seen.has(k)){seen.add(k); perRole[name]=(perRole[name]||0)+1;
   console.log('    ',name,k);}});
   page.on('console',m=>{if(m.type()==='error'&&!/ERR_(PROXY|TUNNEL|INTERNET|CONNECTION)/.test(m.text())){const k=at+' console: '+m.text()+' '+m.location().url;
   if(!seen.has(k)){seen.add(k); console.log('     console',name,k);}}});
 const done=new Set(); for(const u of urls){at=u; await page.goto(u).catch(()=>{}); const p=page.url().replace(/^https?:\/\/[^/]+/,''); done.add(p); await page.waitForTimeout(250);
  if(p.startsWith('/Inventory')&&!u.includes('open')){ await page.evaluate(()=>typeof openItemModal==='function'&&openItemModal(2)).catch(()=>{}); await page.waitForTimeout(500);} }
 await page.goto('/Inventory'); at='scan window'; await page.evaluate(()=>window.openScannerModal&&openScannerModal()).catch(()=>{}); await page.waitForTimeout(500); console.log('     ',name,done.size,'different pages'); await browser.close();
 ok(!perRole[name],'no script errors as '+name,(perRole[name]||0)+' errors on '+done.size+' pages'); }
db("update Users set Role=0 where Username='testadmin'");

// t-privacy.mjs <port> [worktree]: no request leaves the machine, also on the lookup pages (#65 step 7i; the product modal
// says there is no connection, step 8e); the switches for tunnels, update checks and map links. Needs the app
// outside proxy mode: NOPROXY=1 ./suite.sh ../.. 5051 t-privacy (see suite.sh).
import { open, out } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
const H=new URL('.',import.meta.url).pathname, port=+process.argv[2], O=out(port), wt=process.argv[3]||readlinkSync(`/proc/${readFileSync(`${H}.data/pid-${port}`,'utf8').trim()}/cwd`).replace(/\/src\/InventoryStore\.App$/,''), dir=`${H}.data/${port}/`, live=dir+'inventory-dev.db';
let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const set=o=>{const d=new DatabaseSync(live,{timeout:20000}); for(const[k,v]of Object.entries(o)) v===null?d.prepare('delete from AppSettings where Key=?').run(k):d.prepare("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')").run(k,v); d.close();};
const app=(...a)=>execFileSync(H+'app.sh',a,{stdio:['ignore','ignore','inherit']});
// A stand-in for cloudflared: prints an address and stays.
fs.mkdirSync(dir+'tools',{recursive:true}); fs.writeFileSync(dir+'tools/cloudflared',`#!/bin/sh\necho started >> ${dir}cf.log\nsleep 1\necho "https://demo-test.trycloudflare.com" >&2\nexec sleep 300\n`,{mode:0o755});
const mods=Object.fromEntries(['sds','cost','forecast','webhooks','api','kits','jobs','maintenance','email','lookup'].map(k=>['module.'+k+'.enabled','true']));
set({...mods,'public.view.enabled':'true','module.lookup.enabled':'false'});
const outside=[]; const watch=async ctx=>{await ctx.route(u=>!['localhost','127.0.0.1'].includes(u.hostname)&&/^https?:|^wss?:/.test(u.protocol),r=>{outside.push(r.request().url()+'  <- '+(r.request().frame()?.url()||'')); r.abort();});};
const pages=['/','/Inventory','/Inventory?open=1','/Clients','/Terminal','/public','/UserGuide','/guide/index.html','/api/docs','/Auth/Login',
 ...['account','general','users','categories','tags','locations','network','modules','notifications','publicview','database','info','vendors','webhooks','api'].map(t=>'/Settings?tab='+t),
 ...['stock','checkout','lost','inventory','kits','expiry','barcodes','activity','valuation','forecast','jobs','maintenance'].map(t=>'/Reports?tab='+t)];
for(const name of ['chromium','firefox']){
 const {browser,context,page}=await open(port,{browser:name,locale:'de-DE'}); await watch(context); const errs=[],miss=[];
   page.on('pageerror',e=>errs.push(page.url()+' '+e.message));
   page.on('response',r=>{if(r.status()>=400&&!r.url().includes('/api/')&&!/\/(Kits|Maintenance)$/.test(r.url()))miss.push(r.status()+' '+r.url());});
 outside.length=0; for(const p of pages){await page.goto(p,{waitUntil:'load'}).catch(e=>miss.push(p+' did not load: '+e.message.split('\n')[0])); await page.waitForTimeout(250);}
 ok(!outside.length,name+': no request to another server on '+pages.length+' pages',[...new Set(outside)].slice(0,6).join('\n')); ok(!miss.length,name+': nothing missing',[...new Set(miss)].slice(0,6).join(' ')); ok(!errs.length,name+': no script errors',[...new Set(errs)].slice(0,4).join(' | '));
 await page.goto('/Reports?tab=nope'); ok((await page.title()).startsWith('Bestandsbericht'),name+': an unknown tab is the stock report',await page.title());
 await page.goto('/Reports?tab=barcodes'); const n=await page.evaluate(()=>[document.querySelectorAll('.barcode-svg').length,document.querySelectorAll('.barcode-svg rect').length]); ok(n[0]>5&&n[1]>n[0],name+': barcodes drawn',n.join('/'));
 const read=await page.evaluate(async()=>{const add=s=>new Promise((y,n)=>{const e=document.createElement('script');e.src=s;e.onload=y;e.onerror=n;
   document.head.append(e);}); await add('/lib/qrcode/qrcode.js'); const out=[]; const scan=async c=>{const b=await new Promise(y=>c.toBlob(y));
   try{return await BarcodeScanner.scanFromImageFile(new File([b],'a.png',{type:'image/png'}));}catch(e){return 'ERR '+e.message;}};
  let c=document.createElement('canvas'); JsBarcode(c,'SFP-1G-LX',{format:'CODE128',width:3,height:120,margin:30}); out.push(await scan(c));
    c=document.createElement('canvas'); await QRCode.toCanvas(c,'QR-42',{width:300,margin:4}); out.push(await scan(c));
    out.push('BarcodeDetector' in window, !!window.zbarWasm); return out;});
 ok(read[0]==='SFP-1G-LX'&&read[1]==='QR-42'&&read[3],name+': bar code and QR code read with the shipped reader',JSON.stringify(read)); ok(!outside.length,name+': still no outside request');
 // The lookup pages with the lookup and sds modules on (#65 step 7i): the product modal's lookup, the explorer's Refresh, the safety data lookup of
 // an item's Edit view with a stored sheet, and the internet card. The server's own calls cannot leave the namespace; the browser may ask only the
 // picture server of a stored product ("Product pictures" on the card), and must ask it (the explorer shows the picture).
 set({'module.lookup.enabled':'true'}); let sdsItem; {const d=new DatabaseSync(live,{timeout:9000}); d.prepare("delete from ProductMetadata where Barcode='4006381333931'").run();
   d.prepare("insert into ProductMetadata(Barcode,Source,Name,ImageUrl,FetchedAt) values('4006381333931','openfoodfacts','Ctest Marker','https://pictures.example.invalid/p.jpg','2026-01-01 00:00:00')").run();
   sdsItem=d.prepare('select Id from InventoryItems order by Id limit 1').get().Id; d.prepare("delete from SafetyDataSheets where ChemicalName='Ctest Ethanol'").run();
   d.prepare("insert into SafetyDataSheets(InventoryItemId,Source,ChemicalName,Cid,CasNumber,SignalWord,Pictograms,HazardStatements,PrecautionaryStatements,SdsUrl,FetchedAt) values(?,'pubchem','Ctest Ethanol','702','64-17-5','Danger','GHS02; GHS07','H225','P210','https://pubchem.ncbi.nlm.nih.gov/compound/702','2026-01-01 00:00:00')").run(sdsItem); d.close();}
 outside.length=0; const said=[]; await page.goto('/Inventory'); await page.evaluate(()=>openAddItemModal()); await page.fill('#add-sku','4006381333948');
   let ans=page.waitForResponse(r=>r.url().includes('/api/barcode-lookup'),{timeout:20000}); await page.locator('#addItemModal button[onclick^="openUpcLookup"]').click();
   said.push((await ans).status()); await page.locator('#upc-lookup-spinner.d-none').waitFor({state:'attached',timeout:15000});
   // No source can be reached: the modal says so (#65 step 8e, owner decision O3), not "no products found"
   const offline=(await page.locator('#upc-lookup-results .alert-warning').allInnerTexts()).map(x=>x.trim()).join('|'), empty=await page.locator('#upc-lookup-empty:not(.d-none)').count();
   ok(offline==='Suche fehlgeschlagen: keine Verbindung.'&&empty===0,name+': the product modal says there is no connection',offline+' empty='+empty);
 await page.goto('/Inventory'); await page.evaluate(()=>openMetadataExplorer()); await page.locator('#md-explorer-table-wrap:not(.d-none)').waitFor({timeout:10000});
   ans=page.waitForResponse(r=>r.url().includes('/refresh'),{timeout:20000}); await page.locator('#md-explorer-tbody tr',{hasText:'4006381333931'}).locator('button[onclick="mdRefresh(this)"]').click(); said.push((await ans).status());
 await page.goto('/Inventory'); await page.evaluate(id=>openEditModal(id),sdsItem); await page.click('#edit-tab-safety-btn'); await page.locator('#edit-sds-result',{hasText:'Ctest Ethanol'}).waitFor({timeout:10000});
   await page.fill('#edit-sds-name','Ctestanol'); ans=page.waitForResponse(r=>r.url().includes('/api/sds/lookup'),{timeout:20000}); await page.click('#edit-sds-lookup-btn'); said.push((await ans).status());
   await page.locator('#edit-sds-lookup-btn:not([disabled])').waitFor({timeout:15000}); await page.waitForTimeout(400); const sheet=await page.innerText('#edit-sds-result');
 await page.goto('/Settings?tab=general'); await page.locator('#lookup-source-pubchem').waitFor({timeout:10000}); await page.waitForTimeout(400);
 ok(said.join()==='200,200,200'&&sheet.includes('Ctest Ethanol')&&sheet.includes('64-17-5'),name+': lookup, Refresh and the safety data lookup answered, the stored sheet shown',said.join()+' '+sheet.slice(0,80));
 const others=outside.filter(u=>!u.startsWith('https://pictures.example.invalid/')), pics=outside.length-others.length;
 ok(pics>0,name+': the stored product picture was asked from its server ('+pics+')'); ok(!others.length,name+': lookup pages: no request to another server but the stored picture\'s',[...new Set(others)].slice(0,6).join('\n'));
 {const d=new DatabaseSync(live,{timeout:9000}); d.prepare("delete from SafetyDataSheets where ChemicalName='Ctest Ethanol'").run(); d.close();} set({'module.lookup.enabled':'false'}); outside.length=0;
 await page.goto('/UserGuide'); const f=page.frameLocator('iframe'); ok(await f.locator('#internet h2').count()===1&&await f.locator('.site-header').isHidden(),name+': guide shown without website header'); await page.waitForTimeout(400); await page.screenshot({path:O+`guide-${name}.png`});
 if(name==='chromium'){
  const post=p=>page.evaluate(async p=>{const r=await fetch(p,{method:'POST'}); return r.status+' '+(await r.text()).slice(0,90);},p), status=()=>page.evaluate(async()=>(await (await fetch('/api/tunnel/status')).json()).state);
  const general=async o=>{await page.goto('/Settings?tab=general'); for(const[k,v]of Object.entries(o))await page.locator('#inet-'+k).setChecked(v); await Promise.all([page.waitForNavigation(),page.locator('form[action*=SaveInternet] button').click()]);};
  await page.goto('/Settings?tab=general'); ok(await page.locator('#inet-maps').isChecked()&&await page.locator('#inet-updates').isChecked()&&await page.locator('#inet-tunnels').isChecked(),'all switches on at first'); await page.screenshot({path:O+'card.png',fullPage:true});
  await page.goto('/Settings?tab=network'); console.log('     start:',await post('/api/tunnel/start-quick')); await page.waitForTimeout(3500); await page.reload();
    await page.waitForTimeout(500); ok(await status()==='Running','tunnel runs');
    ok(await page.locator('#qr-container canvas').count()===1,'QR code of the tunnel address shown'); await page.screenshot({path:O+'network-on.png'});
  const cf=()=>{try{return execFileSync('pgrep',['-f',dir+'tools/cloudflared|sleep 300']).toString().trim().split('\n').length;}catch{return 0;}};
  const before=cf(); await general({tunnels:false}); ok(await status()==='Stopped','switching off stops it',before+' -> '+cf()+' processes'); for(const p of ['quick','named','localtunnel','serveo']){const r=await post('/api/tunnel/start-'+p); ok(r.startsWith('403'),'start-'+p+' refused',r);} 
  await page.goto('/Settings?tab=network');
    ok(!await page.locator('#tunnel-badge').count()&&!await page.locator('#serveo-section').count()&&!await page.locator('#lt-section').count()&&!await page.locator('#autostart-section').count()&&await page.locator('#https-section').count()===1,'tunnel section gone, HTTPS stays');
    await page.screenshot({path:O+'network-off.png'});
  // off while starting
  await general({tunnels:true}); await post('/api/tunnel/start-quick'); await general({tunnels:false}); await page.waitForTimeout(3000); ok(await status()==='Stopped','off while starting ends stopped',cf()+' processes');
  console.log('     check:',await post('/api/updates/check')); await page.goto('/Settings?tab=info');
    ok(await page.locator('#btn-check-updates').count()===1,'update button there'); await general({updates:false});
    ok((await post('/api/updates/check')).startsWith('403'),'update check refused'); await page.goto('/Settings?tab=info');
    ok(await page.locator('#btn-check-updates').count()===0,'update button gone');
  const d=new DatabaseSync(live,{timeout:9000}); const cid=d.prepare("select Id from Clients limit 1").get().Id; d.prepare("update Clients set Address='Hauptstr. 1 <b>' where Id=?").run(cid); d.close();
  const addr=async()=>{await page.goto('/Clients'); await page.evaluate(i=>openClientView(i),cid); await page.waitForTimeout(700);
    return page.evaluate(()=>({link:!!document.querySelector('#view-modal-body a[href*="maps.google"]'),text:document.getElementById('view-modal-body').innerText.includes('Hauptstr. 1 <b>')}));
    };
  let a=await addr(); ok(a.link&&a.text,'map link on',JSON.stringify(a)); await general({maps:false}); a=await addr(); ok(!a.link&&a.text,'map link off',JSON.stringify(a));
  set({'tunnel.autostart':'quick'}); const starts=()=>fs.readFileSync(dir+'cf.log','utf8').split('\n').length; const s0=starts(); app('start',wt,String(port));
    await new Promise(r=>setTimeout(r,2500)); ok(await status()==='Stopped'&&starts()===s0,'no automatic tunnel while off'); set({'privacy.tunnels':null});
    app('start',wt,String(port)); await new Promise(r=>setTimeout(r,3000)); ok(await status()==='Running','automatic tunnel while on'); await post('/api/tunnel/stop');
    set({'tunnel.autostart':null});
 } await browser.close(); }
console.log(bad?bad+' FAILED':'all ok');

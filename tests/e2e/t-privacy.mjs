// t-privacy.mjs <port> [worktree]: no request leaves the machine; the switches for tunnels, update checks and map links. Needs the app
// outside proxy mode: NOPROXY=1 ./suite.sh ../.. 5051 t-privacy (see suite.sh).
import { open, out } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
const H=new URL('.',import.meta.url).pathname, port=+process.argv[2], O=out(port), wt=process.argv[3]||readlinkSync(`/proc/${readFileSync(`${H}.data/pid-${port}`,'utf8').trim()}/cwd`).replace(/\/src\/InventoryStore\.App$/,''), dir=`${H}.data/${port}/`, live=dir+'inventory-dev.db';
let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const set=o=>{const d=new DatabaseSync(live,{timeout:20000}); for(const[k,v]of Object.entries(o)) v===null?d.prepare('delete from AppSettings where Key=?').run(k):d.prepare("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')").run(k,v); d.close();};
const app=(...a)=>execFileSync(H+'app.sh',a,{stdio:['ignore','ignore','inherit']});
// A stand-in for cloudflared: prints an address and stays.
fs.mkdirSync(dir+'tools',{recursive:true}); fs.writeFileSync(dir+'tools/cloudflared',`#!/bin/sh\necho started >> ${dir}cf.log\nsleep 1\necho "https://demo-test.trycloudflare.com" >&2\nexec sleep 300\n`,{mode:0o755});
const mods=Object.fromEntries(['sds','cost','forecast','webhooks','api','kits','jobs','maintenance','ai','email','lookup'].map(k=>['module.'+k+'.enabled','true']));
set({...mods,'public.view.enabled':'true','module.lookup.enabled':'false'});
const outside=[]; const watch=async ctx=>{await ctx.route(u=>!['localhost','127.0.0.1'].includes(u.hostname)&&/^https?:|^wss?:/.test(u.protocol),r=>{outside.push(r.request().url()+'  <- '+(r.request().frame()?.url()||'')); r.abort();});};
const pages=['/','/Inventory','/Inventory?open=1','/Clients','/Terminal','/public','/UserGuide','/guide/index.html','/api/docs','/Auth/Login',
 ...['account','general','users','categories','tags','locations','network','modules','notifications','publicview','database','info','vendors','webhooks','api'].map(t=>'/Settings?tab='+t),
 ...['stock','checkedout','lost','barcodes','activity','expiry','valuation','forecast','jobs','clients','lowstock','maintenance'].map(t=>'/Reports?tab='+t)];
for(const name of ['chromium','firefox']){
 const {browser,context,page}=await open(port,{browser:name,locale:'de-DE'}); await watch(context); const errs=[],miss=[];
   page.on('pageerror',e=>errs.push(page.url()+' '+e.message));
   page.on('response',r=>{if(r.status()>=400&&!r.url().includes('/api/')&&!/\/(Kits|Maintenance)$/.test(r.url()))miss.push(r.status()+' '+r.url());});
 outside.length=0; for(const p of pages){await page.goto(p,{waitUntil:'load'}).catch(e=>miss.push(p+' did not load: '+e.message.split('\n')[0])); await page.waitForTimeout(250);}
 ok(!outside.length,name+': no request to another server on '+pages.length+' pages',[...new Set(outside)].slice(0,6).join('\n')); ok(!miss.length,name+': nothing missing',[...new Set(miss)].slice(0,6).join(' ')); ok(!errs.length,name+': no script errors',[...new Set(errs)].slice(0,4).join(' | '));
 await page.goto('/Reports?tab=barcodes'); const n=await page.evaluate(()=>[document.querySelectorAll('.barcode-svg').length,document.querySelectorAll('.barcode-svg rect').length]); ok(n[0]>5&&n[1]>n[0],name+': barcodes drawn',n.join('/'));
 const read=await page.evaluate(async()=>{const add=s=>new Promise((y,n)=>{const e=document.createElement('script');e.src=s;e.onload=y;e.onerror=n;
   document.head.append(e);}); await add('/lib/qrcode/qrcode.js'); const out=[]; const scan=async c=>{const b=await new Promise(y=>c.toBlob(y));
   try{return await BarcodeScanner.scanFromImageFile(new File([b],'a.png',{type:'image/png'}));}catch(e){return 'ERR '+e.message;}};
  let c=document.createElement('canvas'); JsBarcode(c,'SFP-1G-LX',{format:'CODE128',width:3,height:120,margin:30}); out.push(await scan(c));
    c=document.createElement('canvas'); await QRCode.toCanvas(c,'QR-42',{width:300,margin:4}); out.push(await scan(c));
    out.push('BarcodeDetector' in window, !!window.zbarWasm); return out;});
 ok(read[0]==='SFP-1G-LX'&&read[1]==='QR-42'&&read[3],name+': bar code and QR code read with the shipped reader',JSON.stringify(read)); ok(!outside.length,name+': still no outside request');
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

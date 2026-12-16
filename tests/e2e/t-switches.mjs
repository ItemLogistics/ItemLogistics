// Findings of the review: stopping during a start, restore, long address, failed usage message.
import { open, out } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const port=+process.argv[2], dir=new URL(`./.data/${port}/`,import.meta.url).pathname, live=dir+'inventory-dev.db'; let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const set=o=>{const d=new DatabaseSync(live,{timeout:20000}); for(const[k,v]of Object.entries(o)) v===null?d.prepare('delete from AppSettings where Key=?').run(k):d.prepare("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')").run(k,v); d.close();};
const get=k=>{const d=new DatabaseSync(live,{timeout:20000}); const r=d.prepare('select Value from AppSettings where Key=?').get(k); d.close(); return r?.Value;};
const fake=wait=>{fs.mkdirSync(dir+'tools',{recursive:true}); fs.rmSync(dir+'tools/cloudflared',{force:true}); fs.writeFileSync(dir+'tools/cloudflared',`#!/bin/sh\nsleep ${wait}\necho "https://demo-test.trycloudflare.com" >&2\nexec sleep 311\n`,{mode:0o755});};
const procs=()=>{try{return execFileSync('pgrep',['-f',dir+'tools/cloudflared|^sleep 311']).toString().trim().split('\n').length;}catch{return 0;}};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const {browser,context,page}=await open(port,{locale:'de-DE'}); await page.goto('/Settings?tab=general');
const post=p=>page.evaluate(async p=>{const r=await fetch(p,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}); return r.status;},p), state=()=>page.evaluate(async()=>(await (await fetch('/api/tunnel/status')).json()).state);
const general=async o=>{await page.goto('/Settings?tab=general'); for(const[k,v]of Object.entries(o))await page.locator('#inet-'+k).setChecked(v); await Promise.all([page.waitForNavigation(),page.locator('form[action*=SaveInternet] button').click()]);};
fake(4); await post('/api/tunnel/start-quick'); await wait(300); await general({tunnels:false}); await general({tunnels:true});
  ok(await state()==='Stopped','off and on during a start: stopped'); await wait(5000);
  ok(await state()==='Stopped','it does not start by itself later',procs()+' processes');
await post('/api/tunnel/start-quick'); await wait(300); await general({tunnels:false}); await general({tunnels:true}); await post('/api/tunnel/start-quick');
  await wait(6000); ok(await state()==='Running','second start runs',procs()+' processes'); await general({tunnels:false}); await wait(500);
  ok(await state()==='Stopped'&&procs()===0,'off: stopped, no process left',procs());
// restore of a backup with tunnels off
const backup=dir+'off.db'; fs.rmSync(backup,{force:true}); {const d=new DatabaseSync(live,{timeout:20000}); d.exec(`vacuum into '${backup}'`); d.close();}
fake(0); await general({tunnels:true}); await post('/api/tunnel/start-quick'); await wait(1500); ok(await state()==='Running','running before the restore');
await page.goto('/Settings?tab=general'); const token=await page.inputValue('[name=__RequestVerificationToken]');
  const r=await context.request.post('/Settings?handler=RestoreBackup',{multipart:{__RequestVerificationToken:token,backupFile:{name:'b.db',mimeType:'application/octet-stream',buffer:fs.readFileSync(backup)}},maxRedirects:0});
  ok((r.headers().location||'').includes('success'),'restored');
  ok(await state()==='Stopped'&&procs()===0,'restore with tunnels off stops the tunnel',procs()+' processes');
// open page from before
await general({tunnels:true,updates:true}); await page.goto('/Settings?tab=network'); set({'privacy.tunnels':'false'});
  const btn=page.locator(`button[onclick*="startTunnel(\\'quick"]`);
  if(await btn.count()){await Promise.all([page.waitForNavigation({timeout:5000}).catch(()=>{}),btn.click()]); await wait(800);
  ok(!await page.locator('#tunnel-badge').count(),'old network page reloads without tunnels');} else console.log('     no quick button found');
await page.goto('/Settings?tab=info'); set({'privacy.updates':'false'}); if(await page.locator('#btn-check-updates').count()){await page.locator('#btn-check-updates').click(); await wait(1500); ok(!await page.locator('#btn-check-updates').count(),'old info page reloads without the button');}
// usage message without connection
set({'usage.installid':null}); console.log('     usage report:',await post('/api/usage/report'),'stored id:',get('usage.installid'));
// long address on a phone, Let's Encrypt
set({'ntfy.enabled':'true','ntfy.server':'https://benachrichtigungen.musterfirma-mit-langem-namen.example.com','https.enabled':'true','https.mode':'letsencrypt'});
  await page.setViewportSize({width:360,height:800}); await page.goto('/Settings?tab=general');
  const over=await page.evaluate(()=>[...document.querySelectorAll('form[action*=SaveInternet]')].map(f=>f.closest('.card')).flatMap(c=>[...c.querySelectorAll('.badge')]).filter(b=>b.getBoundingClientRect().right>355).length);
  ok(over===0,'badges stay on the screen at 360 px',over);
await page.locator('form[action*=SaveInternet]').locator('xpath=ancestor::*[contains(@class,"card")][1]').screenshot({path:out(port)+'card-360.png'});
  console.log("     Let's Encrypt row:",await page.evaluate(()=>[...document.querySelectorAll('li,tr,div.d-flex')].map(e=>e.innerText.replace(/\s+/g,' ')).find(t=>/Let's Encrypt/.test(t)&&t.length<120)));
set({'https.enabled':null,'https.mode':null,'ntfy.enabled':null,'ntfy.server':null,'privacy.tunnels':null,'privacy.updates':null}); await browser.close(); console.log(bad?bad+' FAILED':'all ok');

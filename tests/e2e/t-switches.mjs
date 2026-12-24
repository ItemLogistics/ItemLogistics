// Findings of the review: an info page opened before the update check was switched off, and a long address on a phone.
import { open, out } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port=+process.argv[2], dir=new URL(`./.data/${port}/`,import.meta.url).pathname, live=dir+'inventory-dev.db'; let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const set=o=>{const d=new DatabaseSync(live,{timeout:20000}); for(const[k,v]of Object.entries(o)) v===null?d.prepare('delete from AppSettings where Key=?').run(k):d.prepare("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')").run(k,v); d.close();};
const {browser,page}=await open(port,{locale:'de-DE'}); set({'privacy.updates':null});
await page.goto('/Settings?tab=info'); set({'privacy.updates':'false'});
const reloaded=page.waitForEvent('load',{timeout:15000}).then(()=>true,()=>false); await page.locator('#btn-check-updates').click();
  ok(await reloaded&&await page.locator('#btn-check-updates').count()===0,'old info page reloads without the button');
// long address on a phone, Let's Encrypt
set({'ntfy.enabled':'true','ntfy.server':'https://benachrichtigungen.musterfirma-mit-langem-namen.example.com','https.enabled':'true','https.mode':'letsencrypt'});
  await page.setViewportSize({width:360,height:800}); await page.goto('/Settings?tab=general');
  const over=await page.evaluate(()=>[...document.querySelectorAll('form[action*=SaveInternet]')].map(f=>f.closest('.il-sheet')).flatMap(c=>[...c.querySelectorAll('.il-st')]).filter(b=>b.getBoundingClientRect().right>355).length);
  ok(over===0,'badges stay on the screen at 360 px',over);
await page.locator('form[action*=SaveInternet]').locator('xpath=ancestor::*[contains(@class,"il-sheet")][1]').screenshot({path:out(port)+'card-360.png'});
  console.log("     Let's Encrypt row:",await page.evaluate(()=>[...document.querySelectorAll('li,tr,div.d-flex')].map(e=>e.innerText.replace(/\s+/g,' ')).find(t=>/Let's Encrypt/.test(t)&&t.length<120)));
set({'https.enabled':null,'https.mode':null,'ntfy.enabled':null,'ntfy.server':null,'privacy.updates':null}); await browser.close(); console.log(bad?bad+' FAILED':'all ok');

// t-restore9.mjs <old port> <new port>: backup downloaded from the old version (.NET 9, 470f47b, with demo.sh), restored in the new
// one (app.sh start <worktree> <new port> fresh)
import { open, out } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const [p9,p11]=process.argv.slice(2).map(Number); const f=out(p11)+'restore9.db';
const live=new URL(`./.data/${p11}/inventory-dev.db`,import.meta.url).pathname; let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const counts=file=>{const d=new DatabaseSync(file,{readOnly:true,timeout:20000}); try{return Object.fromEntries(d.prepare("select name from sqlite_master where type='table' and name not like 'sqlite%'").all().map(t=>[t.name,d.prepare(`select count(*) n from "${t.name}"`).get().n]));}finally{d.close();}};
let s=await open(p9,{locale:'de-DE',acceptDownloads:true}); await s.page.goto('/Settings?tab=database');
const [dl]=await Promise.all([s.page.waitForEvent('download'),s.page.click('a[href*="DownloadBackup"]')]); await dl.saveAs(f); await s.browser.close();
const before=counts(f); ok(before.InventoryItems>10,'backup from the old version',before.InventoryItems+' items');
// The new version is a fresh start: answer its question about usage data first, as demo.sh does, so that the dialog does not cover the page.
{const d=new DatabaseSync(live,{timeout:20000}); d.prepare("insert or replace into AppSettings(Key,Value,UpdatedAt) values('usage.prompt.resolved','true','2026-01-01 00:00:00')").run(); d.close();}
s=await open(p11,{locale:'de-DE'}); const errs=[]; s.page.on('pageerror',e=>errs.push(e.message)); s.page.on('dialog',d=>d.accept());
await s.page.goto('/Settings?tab=database'); await s.page.setInputFiles('[name=backupFile]',f);
await Promise.all([s.page.waitForNavigation({timeout:150000}),s.page.click('form[action*="RestoreBackup"] button[type=submit]')]);
console.log('     message:',(await s.page.locator('.alert:visible').first().innerText().catch(()=>'')).trim());
const after=counts(live); const diff=Object.keys({...before,...after}).filter(k=>before[k]!==after[k]&&!(before[k]===undefined&&after[k]===0)); // tables that came later are there, empty
ok(!diff.length,'same rows in every table after the restore',diff.map(k=>`${k} ${before[k]}->${after[k]}`).join(', '));
for(const u of ['/','/Inventory','/Clients','/Reports','/Terminal','/Settings?tab=database','/Settings?tab=locations']){const r=await s.page.goto(u); ok(r.status()===200&&!s.page.url().includes('Login'),'page works and still signed in',u);}
ok(!errs.length,'no script errors',errs.join(' | ')); await s.browser.close(); process.exit(bad?1:0);

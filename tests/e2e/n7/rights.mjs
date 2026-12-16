// n7/rights.mjs: rights and modules: the jobs module off, Staff, Viewer and Manager, and other users asking about a list.
import { ok, shared, port, H, dir, restart, db, id, item, openRecs, setting, diff, pushes, session, tools } from './common.mjs';
export async function run(){
setting('module.jobs.enabled','false');
const s=await session(3,{locale:'de-DE'}); const {w,scan,book,to}=tools(s.page);
await s.page.goto('/Terminal'); await w(); await s.page.click('#term-list-btn'); await w(300); ok(await s.page.locator('#term-list-box input[maxlength="50"]').count()===0,'jobs module off: no job number field');
await scan('TL-SCREW'); await to('Staffer'); await book(); ok(openRecs('TL-SCREW','Staffer').length===1,'Staff can book a list'); ok(!s.errs.length,'no script errors (Staff)',s.errs.join(' | ')); await s.browser.close();
setting('module.jobs.enabled','true');
for(const [role,name] of [[2,'Viewer'],[1,'Manager']]){ const v=await session(role,{locale:'de-DE'}); await v.page.goto('/');
  const r=await v.page.evaluate(async()=>{const x=await fetch('/api/scan/move',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:'r-'+Math.random(),rows:[{itemId:31,quantity:1}],to:'Rolle'})}); return x.status+' '+x.redirected;});
  const g=await v.page.evaluate(async id=>{const x=await fetch('/api/scan/move/'+id,{redirect:'manual'}); return x.status+' '+(x.status===200?JSON.stringify(await x.json()):'');},shared.askId);
  ok(name==='Viewer'?!g.startsWith('200'):g.startsWith('200')&&g.includes('"booked":true'),name+': asking about an own list: '+g);
  const t=await v.page.goto('/Terminal').then(()=>v.page.url());
  ok(name==='Viewer'?!r.startsWith('200')&&openRecs('TL-SCREW','Rolle').length===0&&!t.endsWith('/Terminal'):r.startsWith('200'),name+': API '+r+', Terminal '+t.replace(/^https?:\/\/[^/]+/,'')); await v.browser.close(); }
db("update Users set Role=0 where Username='testadmin'");
// another user does not learn about the lists of testadmin
{ const a=await session(0,{locale:'de-DE'}); await a.page.goto('/Settings?tab=users');
  await a.page.evaluate(async PASS=>{const body=new URLSearchParams({'add.Username':'other1','add.Password':PASS,'add.Role':'Manager','add.FirstName':'Other',__RequestVerificationToken:document.querySelector('input[name=__RequestVerificationToken]').value}); await fetch('/Settings?handler=AddUser',{method:'POST',body});},'Local-Test-Only-42!');
  const c=await a.browser.newContext({baseURL:`http://localhost:${port}`}); const p=await c.newPage(); await p.goto('/Auth/Login');
  await p.locator('input[type=text],input:not([type])').first().fill('other1'); await p.locator('input[type=password]').first().fill('Local-Test-Only-42!');
  await Promise.all([p.waitForNavigation(),p.locator('input[type=password]').first().press('Enter')]);
  const g=await p.evaluate(async id=>{const x=await fetch('/api/scan/move/'+id); return x.status+' '+(x.status===200?JSON.stringify(await x.json()):'');},shared.askId);
  ok(g==='200 {"booked":false,"result":null}','another user asking about that list: not booked for them',g); await a.browser.close(); }
}

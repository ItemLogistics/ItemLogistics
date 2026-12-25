import { open, out } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import { execFileSync as run } from 'node:child_process';
const port=+process.argv[2], H=new URL('.',import.meta.url).pathname, O=out(port), live=H+`.data/${port}/inventory-dev.db`; let bad=0; const ok=(c,m,x='')=>{console.log(c?'  ok ':'FAIL ',m,x); if(!c){bad++;process.exitCode=1;}};
const q=(s,...a)=>{const d=new DatabaseSync(live,{timeout:20000}); const r=d.prepare(s).all(...a); d.close(); return r;};
const {browser,page}=await open(port,{locale:'de-DE',viewport:{width:1300,height:950}}); const errs=[]; page.on('pageerror',e=>errs.push(e.message));
const pdf=async()=>{const f=O+'lb2.pdf'; await page.pdf({path:f,preferCSSPageSize:true}); const i=run('pdfinfo',[f]).toString();
  return {pages:+i.match(/Pages:\s+(\d+)/)[1],mm:i.match(/size:\s+([\d.]+) x ([\d.]+)/).slice(1).map(x=>Math.round(x/72*25.4)),text:run('pdftotext',[f,'-']).toString().trim()};
  };
const set=async(w,h,wait=450)=>{await page.fill('#label-width',''+w); await page.fill('#label-height',''+h); await page.waitForTimeout(wait);}; const btn=page.locator('#print-report');
await page.goto('/Reports?tab=barcodes'); const total=await page.locator('.barcode-card').count();
await page.selectOption('#label-paper','printer'); await set(200,100); await page.selectOption('#label-paper','a4'); ok(await btn.isDisabled(),'200 mm on A4: print is off'); let r=await pdf(); ok(r.pages===1&&r.text.includes('Breite'),'keyboard prints only the reason',r.text.slice(0,90));
await page.reload(); ok(await page.inputValue('#label-paper')==='printer'&&await page.locator('.barcode-picture svg').count()>0&&!await btn.isDisabled(),'reload: last valid choice',await page.inputValue('#label-width'));
await page.evaluate(()=>localStorage.setItem('label-print','{"paper":"a4","code":"qr","width":200,"height":100}')); await page.reload(); r=await pdf();
  ok(r.pages===1,'bad stored size cannot hang',r.text.slice(0,50)); await page.evaluate(()=>localStorage.setItem('label-print','broken')); await page.reload();
  ok(await page.inputValue('#label-paper')==='list'&&!await btn.isDisabled(),'broken storage: defaults');
await page.selectOption('#label-paper','printer'); await page.locator('.barcode-card').nth(1).click(); await set(100,29,0); r=await pdf(); ok(r.pages===1&&r.mm.join()==='100,29','printed at once: new size',r.pages+' '+r.mm);
await set(5,29); await page.selectOption('#label-code','qr'); r=await pdf(); ok(r.pages===1&&r.text.includes('Breite'),'wrong size: no labels'); await set(15,15);
  ok((await page.locator('.barcode-card').nth(1).innerText()).trim().length>0,'tiny label: name on the card',await page.locator('.barcode-card').nth(1).innerText());
// hint follows what is printed
const item=q('select Id,SKU,Name from InventoryItems where SKU is not null order by Id desc limit 1')[0];
  q('update InventoryItems set SKU=? where Id=?','X'.repeat(60),item.Id); await page.evaluate(()=>localStorage.clear()); await page.reload();
  const miss=page.locator('#label-missing'); ok(await miss.isVisible(),'hint for the long one',await page.locator('#label-missing-text').innerText());
await page.locator('.barcode-card').nth(1).click(); ok(!await miss.isVisible(),'hint gone when others are ticked'); await page.click('#label-clear');
  ok(await miss.isVisible(),'and back'); await page.fill('#f-bc-q','zzz'); await page.waitForTimeout(400); ok(!await miss.isVisible(),'hint follows the search');
  await page.fill('#f-bc-q',''); await page.waitForTimeout(400);
const paper=await page.inputValue('#label-paper'); await page.selectOption('#label-paper','a4');    // with the fields for the size beside it
for(const width of [390,768,1024,1366]){ await page.setViewportSize({width,height:950});    // German has the longest names
  const cut=await page.evaluate(()=>{ const e=document.getElementById('label-paper'), css=getComputedStyle(e), c=document.createElement('canvas').getContext('2d'); c.font=css.font; const room=e.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
    return [...e.options].map(o=>[o.text,Math.round(c.measureText(o.text).width),room]).filter(([,w,r])=>w>r).map(x=>x.join(' ')); });
  ok(!cut.length,`${width} px: every choice of "Print as" can be read`,cut.join()); }
await page.selectOption('#label-paper',paper);
await page.emulateMedia({media:'print'}); await page.setViewportSize({width:718,height:1000});
  const w=await page.evaluate(()=>[...new Set([...document.querySelectorAll('.barcode-card')].map(c=>Math.round(c.getBoundingClientRect().width)))]);
  ok(Math.max(...w)-Math.min(...w)<=1,'columns stay equal',w.join());
ok(!errs.length,'no script errors',errs.join('|')); for(const tab of ['stock','lost','activity']){ await page.goto('/Reports?tab='+tab); } ok(!errs.length,'other tabs'); await browser.close(); console.log(bad?bad+' FAILED':'all ok');

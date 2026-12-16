import { open } from './lib.mjs'; const port=+process.argv[2]; const {browser,context,page}=await open(port,{locale:'de-DE'}); let bad=0;
for(const c of [2,3,4]){ await page.goto('/Clients'); await page.evaluate(i=>openClientView(i),c); await page.waitForSelector('#client-history'); await page.click('#client-history [data-show=Out]');
 const win=(await page.locator('#client-history tbody .fw-semibold').allInnerTexts()).join('|'); const x=await (await context.request.get(await page.locator('#client-history a').getAttribute('href'),{headers:{'Accept-Language':'de-DE'}})).text();
 const file=x.trim().split(/\r?\n/).slice(1).map(l=>l.split(';')[2]).join('|'); const good=win===file&&win.includes('|'); if(!good){bad++;process.exitCode=1;} console.log(good?'ok  ':'FAIL',c,win,good?'':file); }
await browser.close(); console.log(bad?'FAILED':'all ok');

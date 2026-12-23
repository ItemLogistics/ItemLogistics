// rv-regression-upd.mjs <port> save|check <file>: a sign-in survives an update (#56). "save" on the version before, "check"
// after starting this version on the same data. It counts for versions from #65 step 5 on, whose sign-ins are rows of the database.
import { open, ok, launch } from './lib.mjs';
import { readFileSync, writeFileSync } from 'fs';
const [port, mode, file] = [+process.argv[2], process.argv[3], process.argv[4]];
if (mode === 'save') {
  const { browser, context } = await open(port);
  writeFileSync(file, JSON.stringify(await context.cookies()));
  console.log('saved', (await context.cookies()).map(c => c.name + ' exp=' + c.expires).join());
  await browser.close();
} else {
  const browser = await launch();
  const ctx = await browser.newContext({ baseURL: `http://localhost:${port}` });
  await ctx.addCookies(JSON.parse(readFileSync(file)));
  const r = await ctx.request.get('/', { maxRedirects: 0 });
  ok(r.status() === 200, 'the sign-in from before the update still counts', 'status ' + r.status() + ', location ' + (r.headers().location || '-'));
  await browser.close();
}

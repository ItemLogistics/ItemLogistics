// rv-regression-upd.mjs <port> save|check <file>: a sign-in survives the update to the key folder in the data folder (#56). "save" on
// the version before (19e1619, its keys in HOME/.aspnet), "check" after starting this version on the same data; run both
// apps with the same temporary HOME (and NUGET_PACKAGES, DOTNET_CLI_HOME), so that the real one stays untouched.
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

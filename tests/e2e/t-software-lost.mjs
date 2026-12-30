// t-software-lost.mjs <port>: the licence keys while licence.key, the file that decrypts them, is missing from the data folder or is another one (#459). "Show key" says what is wrong
// and shows nothing, the rest of the window works, and another key can be entered and is shown. A file that is no key: nothing new is saved, and the form says so and keeps what was typed.
// Settings > Database says how many cannot be read, and what is needed while all can. The right file back in its place works without a restart. In German on a phone, too.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'; import { join } from 'node:path';
import { open, ok, summary, until, settled, watchCalls, apiPost, out, dbFile } from './lib.mjs'; import { dataDir, openDb, openLicenceKey } from './db.mjs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim(), file = join(dataDir(port), 'licence.key'), aside = `${file}.aside`, MARK = 'KEYMARK';
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } }, stored = id => openLicenceKey(port, db('select LicenceKey from SoftwareEntries where Id=?', id)[0].LicenceKey);
db("delete from AppSettings where Key='module.software.enabled'"); db("insert into AppSettings (Key, Value, UpdatedAt) values ('module.software.enabled', 'true', '2026-01-01 00:00:00')");

const { browser, context, page } = await open(port, { locale: 'en-US', onContext: watchCalls, viewport: { width: 1280, height: 900 } });
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
const settingsText = async (p = page) => { await p.goto('/Settings?tab=database'); await settled(p); return flat(await p.innerText('#content-wrapper')); }, alarm = (p = page) => p.locator('.il-note-alarm[data-licence-keys]');
const view = page.locator('#softwareViewModal'), form = page.locator('#softwareEditModal'), shown = async modal => { await modal.and(page.locator('.show')).waitFor(); await settled(page); };
const openEntry = async id => { await page.goto(`/Software?open=${id}`); await shown(view); }, said = async (what = '') => flat(await page.innerText(`#software-${what}alert`)), says = (text, what) => until(async () => (await said(what)).includes(text));
const key = page.locator('#software-key-text'), save = async () => { await Promise.all([page.waitForNavigation(), page.click('#software-save')]); await settled(page); };
const NOT_READ = 'This licence key cannot be read. The file licence.key in the data folder of the server is missing or is another one. Put the right file back, or enter the key again.';
const NOT_SAVED = "The licence key cannot be saved, so nothing was saved. The file licence.key in the data folder of the server cannot be made or read; the server's log names the reason.";

// ── All can be read ──
ok(!existsSync(file) && !(await settingsText()).includes('licence.key'), 'without a licence key there is no file, and the settings say nothing of one');
const add = async name => { const r = await apiPost(page, '/api/software/add', { requestId: `lost-${name}`, kind: 'licence', name, seats: 5, key: `${MARK}-${name}` }); ok(r.ok(), `${name} is added`, r.ok() ? '' : await r.text()); return (await r.json()).id; };
const one = await add('One'), two = await add('Two'), saved = readFileSync(file, 'utf8');
ok(stored(one) === `${MARK}-One` && !JSON.stringify(db('select * from SoftwareEntries')).includes(MARK), 'the database has the keys encrypted');
const note = await settingsText(); ok(note.includes(note.includes('PostgreSQL: ') ? 'also the file licence.key: without it the licence keys cannot be read.' : 'The licence keys are encrypted in the backup.') && await alarm().count() === 0, 'the settings name the file that is needed', note); await page.screenshot({ path: `${shots}lost-settings-all.png` });

// ── The file is gone ──
renameSync(file, aside);
await openEntry(one); await page.click('#software-key-show'); ok(await says(NOT_READ) && await key.isHidden() && await page.inputValue('#software-key-text') === '' && await page.locator('#software-key-show').isEnabled(), '"Show key" says what is wrong and shows none', await said()); await page.screenshot({ path: `${shots}lost-key.png` });
ok(db("select count(*) as n from AuditEntries where Action='LicenceKeyShown'")[0].n === 0 && !existsSync(file), 'nobody is said to have seen it, and no file was made');
const wide = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const german = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await context.storageState() }); await watchCalls(german); const p = watch(await german.newPage());
await p.goto(`/Software?open=${one}`); await p.locator('#softwareViewModal.show').waitFor(); await settled(p); await p.tap('#software-key-show'); const text = async () => flat(await p.innerText('#software-alert'));
ok(await until(async () => (await text()).startsWith('Dieser Lizenzschlüssel ist nicht lesbar.')) && await wide(p), 'in German on a phone too', await text()); await p.screenshot({ path: `${shots}lost-key-phone.png` });
const lost = await settingsText(p); ok(lost.includes('2 Lizenzschlüssel sind nicht lesbar. Die Datei licence.key im Datenordner dieses Servers fehlt') && await alarm(p).count() === 1 && await wide(p), 'and the settings say how many', lost); await alarm(p).scrollIntoViewIfNeeded(); await p.screenshot({ path: `${shots}lost-settings-phone.png` }); await german.close();

// ── Another key is entered ──
await openEntry(one); await page.click('#software-edit'); await shown(form); await page.fill('#software-key', `${MARK}-New`); await save(); const made = readFileSync(file, 'utf8');
ok(stored(one) === `${MARK}-New` && made !== saved, 'another key can be entered, encrypted with a new file');
await openEntry(one); await page.click('#software-key-show'); await key.waitFor(); ok(await page.inputValue('#software-key-text') === `${MARK}-New`, 'and it is shown');
const other = await settingsText(); ok(other.includes('1 licence key cannot be read.') && await alarm().count() === 1, 'the settings say that one is left', other); await page.screenshot({ path: `${shots}lost-settings.png` });
await openEntry(two); await page.click('#software-edit'); await shown(form); await page.fill('#software-seats', '7'); await save(); ok(db('select Seats from SoftwareEntries where Id=?', two)[0].Seats === 7 && stored(two).startsWith('NOT READ'), 'the entry of the other is changed, and keeps its key as it is', stored(two));

// ── A file that is none ──
writeFileSync(file, 'x'); await openEntry(two); await page.click('#software-edit'); await shown(form); await page.fill('#software-key', `${MARK}-Lost`); await page.fill('#software-seats', '9'); await page.click('#software-save');
ok(await says(NOT_SAVED, 'edit-') && await page.inputValue('#software-key') === `${MARK}-Lost` && db('select Seats from SoftwareEntries where Id=?', two)[0].Seats === 7 && readFileSync(file, 'utf8') === 'x', 'nothing is saved, what was typed stays, and so does the file', await said('edit-')); await page.screenshot({ path: `${shots}lost-form.png` });
// The new file with the line of the old one below it, without a restart
writeFileSync(file, made + saved); await save(); ok(stored(two) === `${MARK}-Lost` && stored(one) === `${MARK}-New`, 'with both lines in the file it is saved');
rmSync(aside); ok(await settingsText() !== '' && await alarm().count() === 0, 'and the settings have no alarm any more');
ok(errors.length === 0, 'no script error', errors.join(' | '));
await browser.close(); summary();

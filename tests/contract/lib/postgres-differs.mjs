// The records of expected/ that a server with PostgreSQL answers in another way (#50), each with its reason. Every other record counts for both
// databases as it is, and so does the rest of these: an entry says exactly what the answer must be instead, made from the recorded one. It
// is for the tabs "Database" and "App Info", the backup and the restore only. An answer that differs anywhere else is a fault of the
// server, not an entry here. An entry that no record needed fails the run too.
//
//   file     the records: a name in expected/, without .json
//   name     the case; without it every record of the file. Of a page or handler only what admins are given differs: the refusals to
//            everybody else stay as recorded.
//   reason   why the answer differs
//   instead  (recorded, lang, dataDir) -> the record the server must give
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DATABASE, readPlace } from '../../../server/src/db/place.ts';
import { POSTGRES, appAddress } from './app-db.mjs';
import { maskText } from './mask.mjs';

const GERMAN = JSON.parse(readFileSync(new URL('../../../server/texts/de.json', import.meta.url), 'utf8'));
const say = (lang, text, ...values) => (lang === 'de' ? GERMAN[text] : text).replace(/\{(\d)\}/g, (_, i) => values[i]);
const NOT_HERE = 'The backup is made on the database server. It cannot be downloaded or restored here.';
/** The database of the app as the pages name it. */
function placeNames(dataDir) {
    const { database, host, port } = readPlace({ [DATABASE]: appAddress(dataDir) }, '');
    return [database, `${host}:${port}`];
}

/** Nothing is done, and the tab says who makes the backup. */
const refused = lang => ({ status: 302, type: '', location: `/Settings?tab=database&error=${encodeURIComponent(say(lang, NOT_HERE))}`, body: '' });

/** A page whose record names other lines for its body (expected/fragments), and with noScripts no script of its own. */
function withBody(recorded, change, noScripts = false) {
    const nameOf = lines => createHash('sha256').update(`${lines.join('\n')}\n`).digest('hex').slice(0, 12), { fingerprint } = recorded;
    const lines = readFileSync(new URL(`../expected/fragments/${fingerprint.body}.txt`, import.meta.url), 'utf8').split('\n').slice(0, -1);
    return { ...recorded, fingerprint: { ...fingerprint, body: nameOf(change(lines)), ...(noScripts ? { scripts: nameOf([]) } : {}) } };
}
/** The one place of this line. */
function placeOf(lines, line) {
    const at = lines.indexOf(line);
    if (at < 0 || lines.includes(line, at + 1)) throw new Error(`${line} is not there once: lib/postgres-differs.mjs has to follow the page`);
    return at;
}
const shown = (dataDir, text) => JSON.stringify(maskText(text, { dataDir }));

/** App Info with the database where the file was. */
const withName = (recorded, _lang, dataDir) => withBody(recorded, (lines) => {
    const [database, server] = placeNames(dataDir);
    return lines.with(placeOf(lines, '"<data>/inventory-dev.db"'), shown(dataDir, `PostgreSQL: ${database} (${server})`));
});

const ITS_NAME = 'App Info names the database in use';
const ONLY_FILE = 'the backup and the restore on this tab are for a SQLite file; with PostgreSQL the tab names the database and says who makes the backup';
export const DIFFERS = [
    { file: 'fingerprints', name: 'settings-database', reason: ONLY_FILE,
        instead: (recorded, lang, dataDir) => withBody(recorded, lines => [
            ...lines.slice(0, placeOf(lines, '<p class="il-set-say mb-0">')),
            '<p class="il-set-say">', shown(dataDir, say(lang, 'PostgreSQL: {0} on {1}.', ...placeNames(dataDir))), '</p>',
            '<p class="il-set-say mb-0">', JSON.stringify(`${say(lang, NOT_HERE)} ${say(lang, 'Certificates and keys are in the data folder of this server and need a backup of their own.')}`), '</p>',
            '</div>', '</section>', ...lines.slice(lines.lastIndexOf('</section>') + 1)], true) },
    { file: 'settings', name: 'settings-database', reason: ONLY_FILE,
        instead({ body, ...recorded }, lang) {
            const gone = ['Backup', 'Restore from Backup', 'Restore Database'].map(text => say(lang, text)), stays = text => !gone.includes(text);
            return { ...recorded, body: { ...body, headings: body.headings.filter(stays), buttons: body.buttons.filter(stays),
                forms: body.forms.filter(form => form.action !== '/Settings?handler=RestoreBackup') } };
        } },
    { file: 'assets', reason: 'the script of the restore is linked by no page', instead({ '/js/settings-database.js': _, ...recorded }) { return recorded; } },
    { file: 'fingerprints', name: 'settings-info', reason: ITS_NAME, instead: withName },
    { file: 'writes-settings-network', name: 'network-info', reason: ITS_NAME,
        instead: ({ answer, ...recorded }, lang, dataDir) => ({ answer: withName(answer, lang, dataDir), ...recorded }) },
    { file: 'settings', name: 'download-backup', reason: 'a PostgreSQL database is no file that could be downloaded', instead: (_, lang) => refused(lang) },
    { file: 'unsafe-pages-admin', name: 'restore-backup-empty', reason: 'no backup is restored in the browser, so no file is asked for',
        instead: (_, lang) => refused(lang) },
    { file: 'writes-restore', reason: 'no backup is restored in the browser: every file is refused, no row changes and every sign-in stays',
        instead: ({ checks }, lang) => ({ answer: refused(lang), db: {}, ...(checks ? { checks: { ownSessionKept: true, otherSessionEnded: false, everyStampChanged: false } } : {}) }) },
];

const used = new Set();
function entryOf(file, key) {
    const [name, who] = key.replace(/^[\w-]+\//, '').split('|');
    return DIFFERS.find(entry => entry.file === file && (entry.name === undefined || (entry.name === name && who === 'admin')));
}
/** The record the server has to give for this key: the one of expected/, or with PostgreSQL what an entry says. */
export function wanted(file, key, recorded, dataDir) {
    const entry = POSTGRES && recorded !== undefined ? entryOf(file, key) : undefined;
    if (entry === undefined) return recorded;
    used.add(entry);
    return entry.instead(recorded, key.split('|')[2], dataDir);
}
/** The entries for these files that no record needed. */
export const unusedOf = files => (POSTGRES ? DIFFERS.filter(entry => files.includes(entry.file) && !used.has(entry)).map(({ file, name = 'all' }) => `${file}: ${name}`) : []);

// Nothing goes online that the card "Connections to the internet" (Settings > General, modules/settings/internet-list.ts) does
// not show (#65 steps 7f, 11f and 15e). It gets the rows of the modules from their manifests:
// - every address of another server in the source, in the scripts, styles and pages of wwwroot is one
//   of CONNECTIONS, those of the manifests and of the rows written in the card, or of ONLY_MENTIONED: a host needs a dot, digits and dots alone are local;
// - every file of server/src that can open a connection is named in CALLS with its row of the card, or with why it
//   needs none. Whoever adds one adds it there and, if it leaves this computer, to the card. A file is found by what it
//   imports (Node's network modules, node:child_process, as a program can go online too, and the senders of SENDERS)
//   and by fetch and its like. One that is only handed a ready sender is not: the file that makes it is;
// - the hosts and redirect domains of the online lookups are no literals (get.ts builds the URLs), so they are checked
//   on their own: each host is one of a manifest, whose switch names it and the redirect domain (module-manifest.test.ts);
// - no page, script or style loads anything from another server.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { SERVICES } from '../src/lib/outbound/get.ts';
import { userGuidePage } from '../src/modules/guide/page.ts';
import { MODULES } from '../src/modules/registry.ts';
import { browserScripts, context, isBrowserScript, texts, webPath } from './pages-helpers.ts';
import { settingsApp } from './settings-helpers.ts';

const ROOT = new URL('../..', import.meta.url).pathname;
const SRC = join(ROOT, 'server/src');
const WEBROOT = join(ROOT, 'server/wwwroot');
const ADDRESS = /\b(?:https?|wss?):\/\/([a-zA-Z0-9.-]+[a-zA-Z0-9])/g;
const isLocal = (host: string): boolean => /^[\d.]+$/.test(host);

/** Shown in the card. */
const CONNECTIONS = [
    ...MODULES.flatMap((module) => (module.connections ?? []).flatMap(({ hosts }) => hosts)),
    'ntfy.sh', // Notifications
    'maps.google.com', // Map links
    'acme-v02.api.letsencrypt.org', // Automatic certificate (Let's Encrypt)
];
/** Names, examples and links to read more. Nothing is loaded from there. */
const ONLY_MENTIONED = [
    'learn.microsoft.com', 'letsencrypt.org', 'inventory.example.com', 'example.com', 'sqlite.org',
    'github.com', 'forgejo.skyfar.de', // the project page and the source, links under "App Info"
    'www.w3.org', // the name of the SVG format, in the pictures css/site.css holds itself (data:)
];

/**
 * The files of server/src that can open a connection: the rows of the card it belongs to, or in one text why it needs none.
 */
const CALLS: Readonly<Record<string, readonly string[] | string>> = {
    'lib/outbound/http.ts': 'the way out itself, for the files that import it',
    'lib/outbound/proxy.ts': 'the proxy of the environment, for the same',
    'lib/outbound/get.ts': 'the lookups, which start-parts.ts makes',
    'start-parts.ts': ['Online Product Lookup', 'Safety Data Sheets'],
    'notify/deliver.ts': ['Notifications', 'Webhooks & Integrations', 'Email Delivery'],
    'notify/routes.ts': ['Notifications', 'Webhooks & Integrations'],
    'notify/sender.ts': ['Notifications', 'Webhooks & Integrations', 'Email Delivery'],
    'notify/send-one.ts': ['Email Delivery'],
    'modules/email/mail-routes.ts': ['Email Delivery'],
    'notify/adapters/mail/index.ts': ['Email Delivery'],
    'notify/adapters/mail/smtp.ts': ['Email Delivery'],
    'signin/pages/forgot.ts': ['Email Delivery'],
    'front/migrate.ts': 'starts this server once more, for the migrations of the database',
    'front/waiting.ts': 'the same database as postgres/worker.ts: whether anything answers there',
    'hosting/acme/client.ts': ["Automatic certificate (Let's Encrypt)"],
    'hosting/certificate.ts': 'a handshake with itself inside the process, over a pair of streams and no socket',
    'restore/children.ts': 'this program itself, as the child of a restore or a backup',
    'hosting/local-status.ts': 'asks the system for its route only: a UDP socket that sends nothing',
    'hosting/ready.ts': 'systemd-notify, a program of the system on this computer',
    'lib/local-address.ts': 'asks the system for its route only: a UDP socket that sends nothing',
    'pages/offline.ts': 'the browser asks this server',
    'postgres/worker.ts': 'the database of this server, on the computer the operator names in its environment',
    'update/cert-switch.ts': 'this server, on this computer',
    'update/service.ts': 'this server, on this computer, and the system\'s own programs',
};
/** The files (a folder ends with /) that send for the others: importing one is a way out */
const SENDERS = ['lib/outbound/', 'notify/adapters/mail/', 'notify/deliver.ts', 'notify/send-one.ts'];
/** What the network modules and the senders have that opens no connection */
const HARMLESS = new Set(['isIP', 'isIPv4', 'isIPv6', 'BlockList', 'createServer', 'createSecureContext']);
const HARMLESS_OF_SENDERS = new Set(['hostOf', 'userAgent', 'smtpReady', 'mailReady', 'mailFingerprint', 'mailOutcome', 'isAddress']);
const NETWORK = /^(?:node:)?(?:net|tls|https?|http2|dgram|dns(?:\/promises)?|child_process)$|^(?:undici|nodemailer)(?:\/|$)/;
const IMPORT = /^(?:import|export)\s+(?!type\b)((?:[\w$]+\s*,\s*)?(?:\{[^}]*\}|\*(?:\s*as\s+[\w$]+)?)|[\w$]+)\s*from\s*['"]([^'"]+)['"]/gm;
const LOADED = /\b(?:import|require|getBuiltinModule)\(\s*['"`]([^'"`]+)['"`]/g;
const PLATFORM = /(?<![\w$.'"`]|\?!)fetch\b(?!\s*:|['"`])|\bglobalThis\s*(?:\.\s*fetch\b|\[)|=\s*globalThis\b|\bnew\s+(?:globalThis\.)?(?:WebSocket|EventSource)\b/;

/** The text of the user guide: "fetch" is a word there, so only what these files import counts. */
const PROSE = 'modules/guide/text/';

/** Whether the source of a file (its path below server/src) can open a connection. */
function opens(source: string, file = 'modules/a.ts'): boolean {
    const code = source.replace(/^\s*(?:\/\/|\/?\*).*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    const sender = (from: string): boolean => {
        const path = from.startsWith('.') ? join(dirname(file), from) : '';
        return SENDERS.some((s) => (s.endsWith('/') ? path.startsWith(s) : path === s));
    };
    const wayOut = (from: string): boolean => NETWORK.test(from) || sender(from);
    const imported = [...code.matchAll(IMPORT)].some(([, clause, from]) => wayOut(from!) && clause!.replace(/[{}]/g, ',').split(',')
        .map((name) => name.trim().split(/\s+as\s+/)[0]!)
        .some((name) => name !== '' && !name.startsWith('type ') && !(sender(from!) ? HARMLESS_OF_SENDERS : HARMLESS).has(name)));
    return imported || [...code.matchAll(LOADED)].some((m) => wayOut(m[1]!)) || (!file.startsWith(PROSE) && PLATFORM.test(code));
}

/** What makes a browser load something from another server */
const LOADING = new RegExp([
    /<(?:script|img|iframe|source|video|audio|embed)\b[^>]*\bsrc=["'](?:https?:)?\/\/[^"']*/,
    /<link\b(?![^>]*\brel="canonical")[^>]*\bhref=["'](?:https?:)?\/\/[^"']*/,
    /@import\s+(?:url\()?["']?(?:https?:)?\/\/[^"')]*/,
    /\burl\(["']?(?:https?:)?\/\/[^"')]*/,
    /\b(?:fetch|import|importScripts|Worker|EventSource|WebSocket|sendBeacon)\(\s*["'`](?:https?:|wss?:)?\/\/[^"'`]*/,
    /\.src\s*=\s*["'`](?:https?:)?\/\/[^"'`]*/,
].map((r) => r.source).join('|'), 'gi');

/** The files below a folder with one of the endings, without the scripts of the pages; skip: folders of that name */
function files(dir: string, endings: readonly string[] = ['.ts'], skip: readonly string[] = []): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? (skip.includes(e.name) ? [] : files(join(dir, e.name), endings, skip)) : endings.some((x) => e.name.endsWith(x)) ? [join(dir, e.name)] : [])
        .filter((path) => !isBrowserScript(path));
}
// lib/ of wwwroot holds the libraries as they came
const ownWeb = (): string[] => [...files(WEBROOT, ['.css', '.html'], ['lib']), ...browserScripts().values()];

/** The addresses in the files that neither list knows, "file: host" */
function unknownHosts(all: readonly string[]): string[] {
    const found = all.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(ADDRESS)].map((m) => [relative(ROOT, file), m[1]!.toLowerCase()] as const))
        .filter(([, host]) => host.includes('.') && !CONNECTIONS.includes(host) && !ONLY_MENTIONED.includes(host) && !isLocal(host))
        .map(([file, host]) => `${file}: ${host}`);
    return [...new Set(found)];
}

test('every host the Node code names is a connection of the card or only mentioned', () => {
    const all = files(SRC);
    assert.ok(all.some((f) => f.includes('/lib/outbound/')), 'lib/ is read too');
    assert.deepEqual(unknownHosts(all), []);
});

test('so is every host the scripts, styles and pages of wwwroot and of the modules name', () => {
    const all = ownWeb();
    assert.ok(['js/site.js', 'js/reports.js', 'sw.js'].every((name) => all.includes(webPath(name))) && all.some((f) => f.endsWith('/site.css')) && !all.some((f) => f.includes('/lib/')), 'the own files are read, not the libraries');
    assert.deepEqual(unknownHosts(all), []);
});

test('every file that can open a connection belongs to a row of the card, or CALLS says why not', async (t) => {
    const found = files(SRC).map((file) => relative(SRC, file)).filter((file) => opens(readFileSync(join(SRC, file), 'utf8'), file));
    assert.deepEqual(found.filter((file) => !Object.hasOwn(CALLS, file)), [], 'add it to CALLS, and to the manifest of its module or modules/settings/internet-list.ts');
    assert.deepEqual(Object.keys(CALLS).filter((file) => existsSync(join(SRC, file)) && !found.includes(file)), [], 'opens none any more');
    // The rows, and the switch of the map links, which only the browser opens
    const page = await (await settingsApp(t).ask('?tab=general')).text();
    const rows = Object.values(CALLS).flatMap((row) => (typeof row === 'string' ? [] : row));
    for (const row of [...rows, 'Product pictures'])
        assert.ok(page.includes(`>${row.replaceAll('&', '&amp;').replaceAll("'", '&#39;')}</a>`), row);
    assert.ok(page.includes('id="inet-maps"'));
});

test('a call is found however it is written, a check of an address is none', () => {
    for (const source of ["import { connect } from 'node:net';", "import { isIP, connect } from 'node:tls';", "import net from 'node:net';", "import * as dns from 'node:dns/promises';",
        "import { request as ask, type IncomingMessage } from 'node:https';", "import {\n    lookup,\n} from 'node:dns';", "import { createSocket } from 'node:dgram';",
        "import { post } from '../lib/outbound/http.ts';", "const r = await fetch(url);", "new WebSocket(url)", "await import('node:net')",
        "export { post } from '../lib/outbound/http.ts';", "export * from '../lib/outbound/http.ts';", "await import('../lib/outbound/http.ts')",
        "globalThis.fetch(url)", 'export const get = (url: string, f = fetch) => f(url);', 'const parts = { fetch };', 'const { fetch: ask } = globalThis;',
        "import { spawn } from 'node:child_process';", "import { smtpSend } from '../notify/adapters/mail/smtp.ts';", "import { mailReady, sendMail } from '../notify/adapters/mail/index.ts';",
        "import { sendOne } from '../notify/send-one.ts';", "import { send } from '../notify/deliver.ts';"]) assert.ok(opens(source), source);
    assert.ok(opens("import { hop } from './http.ts';", 'lib/outbound/ping.ts') && !opens("import { hop } from './http.ts';"), 'a path counts from its file');
    const guide = `${PROSE}en/network.ts`, sentence = 'html`<p>The app will fetch a free certificate.</p>`';
    assert.ok(!opens(sentence, guide) && opens(sentence), 'only the text of the guide may have the word');
    assert.ok(opens("import { connect } from 'node:net';", guide) && opens("await import('node:net')", guide) && opens("import { send } from '../../../../notify/deliver.ts';", guide), 'an import counts there too');
    for (const source of ["import { isIP, isIPv4 } from 'node:net';", "import type { Server } from 'node:http';", "import { type Post, hostOf, userAgent } from '../lib/outbound/http.ts';",
        "import { mailReady } from '../notify/adapters/mail/index.ts';", "import type { Sent } from '../notify/deliver.ts';", 'serve({ fetch: app.fetch })', 'const a = 1; // fetch(url)',
        "app.fetch(request)", '// fetch(url) goes out', ' * fetch(url)', "import { createServer } from 'node:http';"]) assert.ok(!opens(source), source);
});

test('the hosts of the lookups are connections of a module, and its switches name every redirect domain', () => {
    const hints = MODULES.flatMap((module) => Object.values(module.form ?? {}).map(({ hint }) => hint ?? ''));
    for (const [service, { origin, domain }] of Object.entries(SERVICES)) {
        const host = new URL(origin).hostname;
        assert.ok(CONNECTIONS.includes(host), `${service}: ${host} is not in Connections`);
        assert.ok(host === domain || host.endsWith(`.${domain}`), `${service}: ${host} is outside ${domain}`);
        assert.ok(hints.includes(`${host}, *.${domain}`), `${service}: no switch names ${host} and *.${domain}`);
    }
});

// The pages load nothing from the internet (#65 step 8, pages-lint rule 6): no src or href to an http(s) literal.
test('the pages link no script, style sheet or page on the internet', () => {
    const pages = files(join(SRC, 'pages'));
    assert.ok(pages.some((f) => f.endsWith('/layout/head.ts')), 'the layout is read');
    const found = pages.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\b(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\//gi)]
        .map((m) => `${relative(ROOT, file)}: ${m[0]}`));
    assert.deepEqual(found, []);
});

test('no page of the server and no script, style or page of wwwroot or of a module loads anything from another server', () => {
    const pages = files(SRC).filter((file) => !file.startsWith(join(SRC, 'lib/outbound/')));
    assert.deepEqual([...pages, ...ownWeb()].flatMap((file) => [...readFileSync(file, 'utf8').matchAll(LOADING)].map((m) => `${relative(ROOT, file)}: ${m[0]}`)), []);
});

// As the browser gets it: an address its text puts together shows only there. The sample code for the public page is no load.
test('neither does the user guide, in both languages', () => {
    for (const lang of ['en', 'de']) {
        const page = userGuidePage(context({ user: {}, lang }), { texts, version: '1.2.3' }).toString();
        assert.ok(page.includes(`<article id="guide-text" class="page-content" lang="${lang}">`) && page.includes('id="public-view"'), lang);
        assert.deepEqual([...page.matchAll(LOADING)].map((m) => m[0]), [], lang);
    }
});

test('loading is found', () => {
    for (const source of ['<script src="https://cdn.example.net/a.js">', '<link rel="stylesheet" href="//cdn.example.net/a.css">', "<iframe class=\"a\" src='https://example.net/'>",
        '@import "https://example.net/a.css";', 'background: url(https://example.net/a.png)', "fetch('https://example.net/a')", "new WebSocket('wss://example.net/a')",
        'image.src = `//example.net/a.png`'])
        assert.equal([...source.matchAll(LOADING)].length, 1, source);
    for (const source of ['<link rel="canonical" href="https://example.net/">', '<a href="https://example.net/">', "fetch('/api/x')", 'url(/img/a.png)'])
        assert.equal([...source.matchAll(LOADING)].length, 0, source);
});

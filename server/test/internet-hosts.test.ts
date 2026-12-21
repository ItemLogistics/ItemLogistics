// Every server the Node code names is known to the card "Connections to the internet" (#65 step 7f, brief 14), as
// InternetConnectionTests.cs checks it for src/: that scan skips every lib/ folder and reads no TypeScript, so this one
// reads every .ts file under server/src, lib/ included, with the C# test's own rules (its address pattern, a host needs
// a dot, digits and dots alone are local) against its two lists, Connections and OnlyMentioned. The hosts and redirect
// domains of the online lookups are no literals there (get.ts builds the URLs), so they are checked on their own: each
// host is a connection of the card, and the card names each redirect domain (wwwroot/js/lookup-sources.js).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { SERVICES } from '../src/lib/outbound/get.ts';

const ROOT = new URL('../..', import.meta.url).pathname;
const SRC = join(ROOT, 'server/src');
const CSHARP = readFileSync(join(ROOT, 'tests/InventoryStore.Tests/InternetConnectionTests.cs'), 'utf8');
const CARD = readFileSync(join(ROOT, 'src/InventoryStore.App/wwwroot/js/lookup-sources.js'), 'utf8');
// InternetConnectionTests.Address and IsLocal
const ADDRESS = /\b(?:https?|wss?):\/\/([a-zA-Z0-9.-]+[a-zA-Z0-9])/g;
const isLocal = (host: string): boolean => /^[\d.]+$/.test(host);

/** A string array of the C# test, by its name: the quoted texts between "Name =" and "];" (comments left out). */
function list(name: string): string[] {
    const m = CSHARP.match(new RegExp(`\\b${name}\\s*=\\s*\\[([^\\]]*)\\];`));
    assert.ok(m !== null, `${name} not found in InternetConnectionTests.cs`);
    return [...m[1]!.replace(/\/\/[^\n]*/g, '').matchAll(/"([^"]+)"/g)].map((q) => q[1]!);
}
const CONNECTIONS = list('Connections');
const ONLY_MENTIONED = list('OnlyMentioned');

function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
}

test('the lists of the C# test are read', () => {
    assert.ok(CONNECTIONS.includes('openlibrary.org') && CONNECTIONS.includes('ntfy.sh'), CONNECTIONS.join(','));
    assert.ok(ONLY_MENTIONED.includes('example.com') && ONLY_MENTIONED.includes('sqlite.org'), ONLY_MENTIONED.join(','));
});

test('every host the Node code names is a connection of the card or only mentioned', () => {
    const all = files(SRC);
    assert.ok(all.some((f) => f.includes('/lib/outbound/')), 'lib/ is read too');
    const unknown = all.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(ADDRESS)]
        .map((m) => [relative(ROOT, file), m[1]!.toLowerCase()] as const))
        .filter(([, host]) => host.includes('.') && !CONNECTIONS.includes(host) && !ONLY_MENTIONED.includes(host) && !isLocal(host))
        .map(([file, host]) => `${file}: ${host}`);
    assert.deepEqual([...new Set(unknown)], []);
});

test('the hosts of the lookups are connections of the card, and the card names every redirect domain', () => {
    for (const [service, { origin, domain }] of Object.entries(SERVICES)) {
        const host = new URL(origin).hostname;
        assert.ok(CONNECTIONS.includes(host), `${service}: ${host} is not in Connections`);
        assert.ok(host === domain || host.endsWith(`.${domain}`), `${service}: ${host} is outside ${domain}`);
        assert.ok(CARD.includes(`'${host}'`), `${service}: the card does not name ${host}`);
        assert.ok(CARD.includes(`'*.${domain}'`), `${service}: the card does not name *.${domain}`);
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

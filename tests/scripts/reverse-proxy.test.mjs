// The examples for a reverse proxy (docs/reverse-proxy.md) fit the app: its port, the largest file it takes and what it needs from a proxy.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const read = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const NAMES = readdirSync(new URL('../../docs/reverse-proxy', import.meta.url)).sort();
/** Without the comments, so that what is only explained does not count. */
const example = (name) => read(`docs/reverse-proxy/${name}`).replace(/^\s*#.*$/gm, '');

test('the page links every example, and no other', () => {
    const linked = [...read('docs/reverse-proxy.md').matchAll(/\]\(reverse-proxy\/([^)]+)\)/g)].map(([, name]) => name).sort();
    assert.deepEqual(linked, NAMES);
    assert.deepEqual(NAMES, ['Caddyfile', 'apache.conf', 'nginx.conf', 'traefik-itemlogistics.yml', 'traefik.yml']);
});

test('they pass on to the port of hosted.conf.sample, for one name and with one certificate', () => {
    const port = /^Environment=ITEMLOGISTICS_PROXY_PORT=(\d+)$/m.exec(read('linux/system/hosted.conf.sample'))[1];
    for (const name of NAMES.filter((n) => n !== 'traefik.yml')) {
        const text = example(name);
        assert.deepEqual([...text.matchAll(/127\.0\.0\.1:(\d+)/g)].map(([, p]) => p), [port], name);
        const names = [...text.matchAll(/(?:server_name|ServerName) (\S+?);?$|Host\(`([^`]+)`\)|^(\S+) \{$/gm)].map((m) => m[1] ?? m[2] ?? m[3]).filter((n) => n !== 'server');
        assert.deepEqual(new Set(names), new Set(['inventory.example.com']), name);
        for (const file of ['server.crt', 'server.key']) assert.equal(text.split(`/etc/ssl/itemlogistics/${file}`).length, 2, `${name}: ${file}`);
    }
});

test('port 443 speaks HTTPS, and all of it goes to the app', () => {
    const nginx = example('nginx.conf'), apache = example('apache.conf'), traefik = example('traefik-itemlogistics.yml');
    assert.match(nginx, /listen 443 ssl;\s+listen \[::\]:443 ssl;/);
    assert.match(nginx, /location \/ \{\s+proxy_pass http:\/\/127\.0\.0\.1:\d+;/);
    assert.match(apache, /<VirtualHost \*:443>[^<]*SSLEngine on$/m);
    assert.match(apache, /AllowEncodedSlashes NoDecode\s+ProxyPass \/ http:\/\/127\.0\.0\.1:\d+\/ nocanon/);
    assert.match(example('Caddyfile'), /^\treverse_proxy 127\.0\.0\.1:\d+$/m);
    assert.match(traefik, /entryPoints: \[websecure\]\s+service: itemlogistics\s+tls: \{\}/);
    assert.match(example('traefik.yml'), /websecure:\s+address: ":443"/);
    assert.match(example('traefik.yml'), /filename: \/etc\/traefik\/itemlogistics\.yml/);
});

test('plain HTTP only leads to HTTPS; Caddy does that by itself', () => {
    assert.match(example('nginx.conf'), /listen 80;[^}]*return 301 https:\/\/\$host\$request_uri;\s*\}/);
    assert.match(example('apache.conf'), /<VirtualHost \*:80>[^<]*Redirect permanent \/ https:\/\/inventory\.example\.com\/\s*<\/VirtualHost>/);
    assert.match(example('traefik.yml'), /address: ":80"\s+http:\s+redirections:\s+entryPoint:\s+to: websecure\s+scheme: https/);
    assert.doesNotMatch(example('Caddyfile'), /http:\/\/|auto_https/);
});

test('a backup of the largest size fits through, and what the app reads is sent', () => {
    const megabytes = Number(/MAX_BACKUP_BYTES = (\d+) \* MB/.exec(read('server/src/modules/settings/database.ts'))[1]);
    const nginx = example('nginx.conf'), apache = example('apache.conf');
    assert.ok(Number(/client_max_body_size (\d+)m;/.exec(nginx)[1]) >= megabytes);
    assert.ok(Number(/LimitRequestBody (\d+)$/m.exec(apache)[1]) >= megabytes * 1024 ** 2);
    for (const header of ['Host              $http_host', 'X-Forwarded-Host  $http_host', 'X-Forwarded-Proto $scheme', 'X-Forwarded-For   $remote_addr']) assert.ok(nginx.includes(`proxy_set_header ${header};`), header);
    assert.match(apache, /RequestHeader set X-Forwarded-Proto "https"/);
    assert.match(apache, /ProxyPreserveHost On/);
    // The restore may take 40 minutes before it answers (restore/run.ts)
    assert.match(nginx, /proxy_read_timeout 1h;/);
    assert.match(apache, /nocanon timeout=3600$/m);
    assert.match(example('traefik.yml'), /readTimeout: 4h/);
});

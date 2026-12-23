// The intended changes of the front door (#65 step 12): where the Node front answers otherwise than the .NET server,
// from which expected/hosting.json and the header records were made. Used only with APP_FRONT=node. The form of an entry
// is described in lib/hosting-changes.mjs, the rules in hosting.md. A pull request that brings a
// change adds its entry at the end.
import { ANY, GONE } from './lib/hosting-changes.mjs';

export default [
    {
        id: 'no-server-header', issue: 65, step: 12,
        summary: 'The front sends no Server header',
        drops: ['server'],
    },
    {
        id: 'close-said', issue: 65, step: 12,
        summary: 'A refusal after which the server closes the connection says so with Connection: close; .NET only closed it',
        keys: ['*|{setup-methods,methods}/page-made-up|*', 'plain|limits/{slow-login,slow-api,slow-logout-header,chunk-broken}|*', 'plain|limits/slow-v1|apikey'],
        expect: { headers: { connection: 'close' } },
    },
    {
        id: 'unread-body-closes', issue: 65, step: 12,
        summary: 'A request refused before its body is read keeps its connection only when the rest of the body comes within half a second',
        keys: ['plain|limits/{slow-api-not-signed-in,slow-api-no-token,slow-logout-field,slow-unknown}|*'],
        expect: { closed: ANY },
    },
    {
        id: 'v1-key-before-body', issue: 65, step: 12,
        summary: 'The public API refuses a request without a key at once, not only when its slow body ran out of time',
        keys: ['plain|limits/slow-v1|anonymous'],
        expect: { status: 401, headers: { 'content-type': 'application/json; charset=utf-8' }, body: ANY, closed: ANY, after: 'at once' },
    },
    {
        id: 'strict-parser', issue: 65, step: 12,
        summary: 'A request that is no HTTP/1.1 gets 400: a method in small letters, a target without a slash, lines that end with a line feed only, a length together with chunks',
        keys: ['*|{setup-methods,methods}/page-lower-case|*', 'plain|paths/no-slash|*', 'plain|limits/{line-feeds-only,length-and-coding}|*'],
        expect: { status: 400, headers: { allow: GONE, 'content-type': GONE, connection: 'close' }, body: '' },
    },
    {
        id: 'other-versions', issue: 65, step: 12,
        summary: 'An unknown version in the request line gets 400 instead of 505',
        keys: ['plain|limits/{version-1-2,version-lower-case}|*'],
        expect: { status: 400, headers: { connection: 'close' }, body: '' },
    },
    {
        id: 'version-2-0', issue: 65, step: 12,
        summary: '2.0 in the request line is answered as 1.1, and the connection is closed',
        keys: ['plain|limits/version-2-0|*'],
        expect: { status: 404, headers: { connection: 'close' }, body: '' },
    },
    {
        id: 'connect-closed', issue: 65, step: 12,
        summary: 'CONNECT, which only a proxy answers, ends the connection without an answer instead of 400',
        keys: ['*|{setup-methods,methods}/connect|*'],
        expect: { status: null, headers: GONE, body: GONE },
    },
    {
        id: 'scheme-http-or-https', issue: 65, step: 12,
        summary: 'The scheme a proxy names is http or https in small letters: HTTPS is https, any other is http',
        keys: ['*|forwarded/scheme-upper-case|*'],
        expect: { challenge: 'https://<host>/Auth/Login?ReturnUrl=%2FAccount%3Fa%3D1' },
    },
    {
        id: 'scheme-other', issue: 65, step: 12,
        summary: 'A proxy that names another scheme, such as wss, counts as http',
        keys: ['proxy-listed|forwarded/scheme-other|*'],
        expect: { challenge: 'http://<host>/Auth/Login?ReturnUrl=%2FAccount%3Fa%3D1' },
    },
    {
        id: 'head-404-length', issue: 65, step: 12,
        summary: 'The empty 404 of an unknown path names its length for HEAD too',
        keys: ['plain|static/kind-none-head|*'],
        expect: { headers: { 'content-length': '0' } },
    },
    {
        id: 'https-http-1-1', issue: 65, step: 12,
        summary: 'HTTPS speaks HTTP/1.1 only: a client that offers HTTP/2 as well gets HTTP/1.1',
        keys: ['https-443|https/tls-alpn-both|*'],
        expect: { status: 200, headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' }, body: 'Healthy', alpn: 'http/1.1' },
    },
];

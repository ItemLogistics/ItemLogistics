// The cases of the front door records (hosting.mjs) about headers a proxy sends, the redirect to TLS behind a proxy, and
// the app's own HTTPS with its redirect from port 80.
const FOR = 'X-Forwarded-For', PROTO = 'X-Forwarded-Proto', HOST = 'X-Forwarded-Host';
const seen = (name, headers, more = {}) => ({ name, headers, seen: true, ...more });

const ONE_EACH = seen('one-entry-each', [[FOR, '203.0.113.7'], [PROTO, 'https'], [HOST, 'inventar.example.test']]);
const NOTHING = seen('no-header', []);
const COUNTS = [
    seen('two-entries-each', [[FOR, '203.0.113.1, 203.0.113.7'], [PROTO, 'http, https'], [HOST, 'first.example.test, second.example.test']]),
    seen('two-addresses-one-scheme', [[FOR, '203.0.113.1, 203.0.113.7'], [PROTO, 'https']]),
    seen('one-address-two-schemes', [[FOR, '203.0.113.7'], [PROTO, 'http, https']]),
    seen('two-addresses-one-host', [[FOR, '203.0.113.1, 203.0.113.7'], [HOST, 'inventar.example.test']]),
    seen('one-address-two-hosts', [[FOR, '203.0.113.7'], [HOST, 'first.example.test, second.example.test']]),
];
const ALL = [
    NOTHING, ONE_EACH, ...COUNTS,
    seen('address-only', [[FOR, '203.0.113.7']]),
    seen('three-addresses', [[FOR, '203.0.113.1,203.0.113.2,203.0.113.7']]),
    seen('two-address-lines', [[FOR, '203.0.113.1'], [FOR, '203.0.113.7']]),
    seen('address-with-port', [[FOR, '203.0.113.7:4711'], [PROTO, 'https']]),
    seen('address-in-quotes', [[FOR, '"203.0.113.7"'], [PROTO, 'https']]),
    seen('ipv6', [[FOR, '2001:db8:1:2::9'], [PROTO, 'https']]),
    seen('ipv6-brackets', [[FOR, '[2001:db8:1:2::9]'], [PROTO, 'https']]),
    seen('ipv6-with-port', [[FOR, '[2001:db8:1:2::9]:4711'], [PROTO, 'https']]),
    seen('ipv6-mapped', [[FOR, '::ffff:203.0.113.7'], [PROTO, 'https']]),
    seen('ipv6-zone', [[FOR, 'fe80::1%2'], [PROTO, 'https']]),
    seen('address-rubbish', [[FOR, 'unknown'], [PROTO, 'https'], [HOST, 'inventar.example.test']]),
    seen('address-out-of-range', [[FOR, '300.1.1.1'], [PROTO, 'https']]),
    seen('address-short', [[FOR, '10.1'], [PROTO, 'https']]),
    seen('address-number', [[FOR, '42'], [PROTO, 'https']]),
    seen('address-empty', [[FOR, ''], [PROTO, 'https']]),
    seen('address-comma-end', [[FOR, '203.0.113.7,'], [PROTO, 'https']]),
    seen('last-address-rubbish', [[FOR, '203.0.113.1, unknown'], [PROTO, 'https']]),
    seen('first-address-rubbish', [[FOR, 'unknown, 203.0.113.7'], [PROTO, 'https']]),
    seen('scheme-only', [[PROTO, 'https']]),
    seen('scheme-http', [[PROTO, 'http']]),
    seen('scheme-upper-case', [[PROTO, 'HTTPS']]),
    seen('scheme-two', [[PROTO, 'https, http']]),
    seen('scheme-rubbish', [[FOR, '203.0.113.7'], [PROTO, 'a b']]),
    seen('scheme-other', [[PROTO, 'wss']]),
    seen('scheme-empty', [[PROTO, '']]),
    seen('host-only', [[HOST, 'inventar.example.test']]),
    seen('host-with-port', [[HOST, 'inventar.example.test:8443'], [PROTO, 'https']]),
    seen('host-ipv6', [[HOST, '[2001:db8::9]:8443'], [PROTO, 'https']]),
    seen('host-two', [[HOST, 'first.example.test, second.example.test']]),
    seen('host-rubbish', [[HOST, 'a b'], [PROTO, 'https']]),
    seen('host-with-path', [[HOST, 'inventar.example.test/x'], [PROTO, 'https']]),
    seen('host-umlaut', [[HOST, 'inventär.example.test'], [PROTO, 'https']]),
    seen('host-empty', [[HOST, ''], [PROTO, 'https']]),
    seen('header-names-lower-case', [['x-forwarded-for', '203.0.113.7'], ['x-forwarded-proto', 'https']]),
    seen('other-headers', [['Forwarded', 'for=203.0.113.7;proto=https;host=inventar.example.test'], ['X-Real-IP', '203.0.113.7'], ['X-Original-Host', 'inventar.example.test'],
        ['X-Original-For', '203.0.113.7'], ['X-Forwarded-Port', '8443'], ['X-Forwarded-Prefix', '/shop']]),
    seen('own-host', [[FOR, '203.0.113.7']], { host: 'inventar.example.test:81' }),
];
export const FORWARDED = {
    plain: [NOTHING, ONE_EACH],
    few: [NOTHING, ONE_EACH, ...COUNTS, ALL.find(c => c.name === 'address-with-port')],
    all: ALL,
    // With the redirect to TLS only what comes as https reaches the pages
    secure: [NOTHING, ONE_EACH, ...COUNTS, ...ALL.filter(c => /^(address-only|scheme-|address-rubbish)/.test(c.name))],
};

const SECURE = [[PROTO, 'https']];
const NAMED = [[HOST, 'inventar.example.test:8443']];
// Behind a proxy, by the scheme it names
export const REDIRECT = [
    ...Object.entries({
        'root': '/', 'page': '/Reports?a=b%20c&x=%C3%A4', 'escaped': '/x%20y/%C3%A4%2Fz?', 'other-case': '/rePORTS/', 'dots': '/x/../Reports', 'api': '/api/vendors',
        'v1': '/api/v1/consumables', 'file': '/css/site.css', 'unknown': '/nope',
        'internal': '/internal/health', 'health': '/health', 'health-node': '/health?node=1', 'health-other-case': '/HEALTH', 'health-slash': '/health/',
        'health-below': '/health/x', 'acme': '/.well-known/acme-challenge/x', 'broken-escape': '/a%ZZ?b=%',
    }).flatMap(([name, target]) => [{ name, target }, { name: `${name}-secure`, target, headers: SECURE, ...(name === 'file' ? { file: 'css/site.css' } : {}) }]),
    { name: 'forwarded-host', target: '/Reports?a=1', headers: NAMED }, { name: 'own-host', target: '/Reports', host: 'inventar.example.test:81' },
    { name: 'no-host', target: '/Reports', host: null, version: 'HTTP/1.0' },
    { name: 'empty-host', target: '/Reports', host: '' }, { name: 'head', target: '/Reports', method: 'HEAD' },
    { name: 'post', target: '/Auth/Login', method: 'POST', form: { username: 'x' } }, { name: 'options', target: '/Reports', method: 'OPTIONS' },
    { name: 'health-post', target: '/health', method: 'POST' }, { name: 'large-body', target: '/api/vendors', method: 'POST', length: 30_000_001 },
];

// The app's own HTTPS: port 80 leads to it, the plain port stays
const ON_80 = { on: '80', host: 'inventar.example.test' };
const ON_TLS = { on: 'tls', host: 'inventar.example.test' };
const PORT = [
    { ...ON_80, name: 'port-80', target: '/Reports?a=b%20c&x=%C3%A4' }, { ...ON_80, name: 'port-80-host-with-port', target: '/', host: 'inventar.example.test:80' },
    { ...ON_80, name: 'port-80-host-ipv6', target: '/', host: '[::1]:80' },
    { ...ON_80, name: 'port-80-health', target: '/health' }, { ...ON_80, name: 'port-80-acme', target: '/.well-known/acme-challenge/x' },
    { ...ON_TLS, name: 'tls-health', target: '/health' }, { ...ON_TLS, name: 'tls-page', target: '/Reports?a=1', host: 'inventar.example.test:8443' },
    { ...ON_TLS, name: 'tls-login', target: '/Auth/Login' },
];
export const SSL = {
    port: PORT,
    all: [
        ...PORT,
        ...Object.entries({
            'root': '/', 'escaped': '/x%20y/%C3%A4%2Fz?', 'dots': '/x/../Reports', 'api': '/api/vendors', 'file': '/css/site.css', 'unknown': '/nope',
            'health-node': '/health?node=1', 'broken-escape': '/a%ZZ?b=%',
            'acme-other-case': '/.WELL-KNOWN/ACME-challenge/x', 'acme-alone': '/.well-known/acme-challenge', 'acme-slash': '/.well-known/acme-challenge/',
            'acme-longer-name': '/.well-known/acme-challengex', 'acme-below': '/.well-known/acme-challenge/x/y',
        }).map(([name, target]) => ({ ...ON_80, name: `port-80-${name}`, target })),
        { ...ON_80, name: 'port-80-no-host', target: '/', host: null, version: 'HTTP/1.0' }, { ...ON_80, name: 'port-80-empty-host', target: '/', host: '' },
        { ...ON_80, name: 'port-80-post', target: '/Auth/Login', method: 'POST', form: { username: 'x' } },
        { ...ON_80, name: 'port-80-head', target: '/', method: 'HEAD' }, { ...ON_80, name: 'port-80-acme-post', target: '/.well-known/acme-challenge/x', method: 'POST' },
        { ...ON_80, name: 'port-80-forwarded-scheme', target: '/', headers: SECURE },
        { name: 'plain-port-health', target: '/health' }, { name: 'plain-port-page', target: '/Reports' },
        { ...ON_TLS, name: 'tls-alpn-http1', target: '/health', alpn: ['http/1.1'] },
        // The client offers both and speaks HTTP/1.1 whatever the server picks: no answer when it picks h2
        { ...ON_TLS, name: 'tls-alpn-both', target: '/health', alpn: ['h2', 'http/1.1'], waitMs: 15_000 },
        { ...ON_TLS, name: 'tls-other-name', target: '/Reports', host: 'other.example.test' },
        { name: 'tls-port-without-tls', on: 'plain-on-tls', target: '/health', waitMs: 15_000 },
    ],
};

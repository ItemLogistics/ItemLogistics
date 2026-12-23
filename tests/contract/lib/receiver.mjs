// A receiver on 127.0.0.1 for phase B: the webhook cases point an endpoint at its path /hook, and the push cases point
// the ntfy server at its address (lib/modules.mjs, ntfyOn), so what the server sends for webhooks and ntfy pushes can be
// recorded without leaving the machine. app.sh routes HTTP to a dead proxy but leaves 127.0.0.1 out of it, so the
// server reaches the receiver. Every request is answered 200 with an empty body. A request to /hook is a webhook
// delivery, a request to any other path an ntfy push (to <server>/<topic>).
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { maskJson, maskText } from './mask.mjs';

// How long a wait for something that comes may last (a delivery, an empty queue, a line of the log): longer than any time
// the computer of the CI stood still so far. It passes only when a test fails.
export const WAIT_MS = 60_000;
const HOOK = '/hook';
const isDelivery = request => request.path === HOOK;

// startReceiver(): { url, base, take(), mark(), settle(), close() }. url is the receiver's address with the path /hook,
// base the address without a path.
export async function startReceiver() {
    const got = [];
    let last = Date.now();
    const server = createServer((req, res) => {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => {
            got.push({ method: req.method, path: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
            last = Date.now();
            res.writeHead(200).end();
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    return {
        url: `${base}${HOOK}`,
        base,
        // The requests received since the last take, as { deliveries, pushes }, and forgets them.
        take: () => {
            const all = got.splice(0);
            return { deliveries: all.filter(isDelivery), pushes: all.filter(r => !isDelivery(r)) };
        },
        // Starts the quiet time of settle now: call it when the request that may cause deliveries has been answered.
        mark: () => {
            last = Date.now();
        },
        // Waits until at least `webhook` deliveries and `push` pushes are in and no request came for `quiet` ms
        // (counted from the last request or mark), or `timeout` ms have passed.
        async settle({ webhook = 0, push = 0, quiet = 500, timeout = WAIT_MS } = {}) {
            const end = Date.now() + timeout;
            const short = () => got.filter(isDelivery).length < webhook || got.filter(r => !isDelivery(r)).length < push;
            while (Date.now() < end && (short() || Date.now() - last < quiet))
                await new Promise(r => setTimeout(r, 50));
        },
        close: () => new Promise(resolve => server.close(resolve)),
    };
}

// The form .NET's System.Text.Json gives a UTC DateTime: seconds, up to 7 digits of fraction, "Z".
const TIMESTAMP_FORM = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,7})?Z$/;

// recordDelivery(delivery, secret): what the contract keeps of a webhook delivery: the method, path, content type, user
// agent, event header, whether the signature header is the HMAC-SHA256 of the body with the endpoint's secret, whether
// the body's timestamp has the form .NET writes (timestampForm; null without a JSON body with a timestamp), and the
// body, masked (its timestamp changes with every run). Deliveries arrive in any order, so callers sort them.
export function recordDelivery({ method, path, headers, body }, secret) {
    const signature = headers['x-inventorystore-signature'];
    const valid = signature === undefined ? null
        : signature === `sha256=${createHmac('sha256', secret ?? '').update(body).digest('hex')}`;
    let json = null;
    try {
        json = JSON.parse(body);
    } catch {
        // kept as masked text below
    }
    const timestamp = json?.timestamp;
    return {
        method, path, contentType: (headers['content-type'] ?? '').split(';')[0], userAgent: headers['user-agent'] ?? null,
        event: headers['x-inventorystore-event'] ?? null, signatureValid: valid,
        timestampForm: typeof timestamp === 'string' ? TIMESTAMP_FORM.test(timestamp) : null,
        body: json === null ? maskText(body) : maskJson(json),
    };
}

// recordPush(push, token): what the contract keeps of an ntfy push: the method, path (/<topic>), content type, the
// headers Title, Priority and Tags (null when missing), whether Authorization is "Bearer <token>" (the token the case
// set), and the body as sent. The user agent is left out: the .NET client sends none. Pushes arrive in any order, so
// callers sort them.
export function recordPush({ method, path, headers, body }, token) {
    return {
        method, path, contentType: (headers['content-type'] ?? '').split(';')[0], title: headers.title ?? null,
        priority: headers.priority ?? null, tags: headers.tags ?? null,
        bearerToken: headers.authorization === `Bearer ${token}`, body,
    };
}

// A webhook receiver on 127.0.0.1 for phase B: the webhook cases point an endpoint at it, so the deliveries of the
// server (WebhookService) can be recorded without leaving the machine. app.sh routes HTTP to a dead proxy but leaves
// 127.0.0.1 out of it, so the server reaches the receiver. Every request is answered 200 with an empty body.
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { maskJson, maskText } from './mask.mjs';

// startReceiver(): { url, take(), mark(), settle(), close() }. url is the receiver's address with the path /hook.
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
    return {
        url: `http://127.0.0.1:${port}/hook`,
        // The deliveries received since the last take, and forgets them.
        take: () => got.splice(0),
        // Starts the quiet time of settle now: call it when the request that may cause deliveries has been answered.
        mark: () => {
            last = Date.now();
        },
        // Waits until at least `min` deliveries are in and none came for `quiet` ms (counted from the last delivery or
        // mark), or `timeout` ms have passed.
        async settle({ min = 1, quiet = 500, timeout = 8000 } = {}) {
            const end = Date.now() + timeout;
            while (Date.now() < end && (got.length < min || Date.now() - last < quiet))
                await new Promise(r => setTimeout(r, 50));
        },
        close: () => new Promise(resolve => server.close(resolve)),
    };
}

// recordDelivery(delivery, secret): what the contract keeps of a delivery: the method, path, content type, user agent,
// event header, whether the signature header is the HMAC-SHA256 of the body with the endpoint's secret, and the body,
// masked (its timestamp changes with every run). Deliveries arrive in any order, so callers sort them.
export function recordDelivery({ method, path, headers, body }, secret) {
    const signature = headers['x-inventorystore-signature'];
    const valid = signature === undefined ? null
        : signature === `sha256=${createHmac('sha256', secret ?? '').update(body).digest('hex')}`;
    let parsed;
    try {
        parsed = maskJson(JSON.parse(body));
    } catch {
        parsed = maskText(body);
    }
    return {
        method, path, contentType: (headers['content-type'] ?? '').split(';')[0], userAgent: headers['user-agent'] ?? null,
        event: headers['x-inventorystore-event'] ?? null, signatureValid: valid, body: parsed,
    };
}

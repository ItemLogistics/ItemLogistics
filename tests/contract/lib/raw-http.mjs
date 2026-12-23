// One HTTP request as raw bytes over a socket (node:net, node:tls), for the front door records (hosting.mjs): fetch and
// node:http tidy a path, refuse a broken header and follow their own rules for a body, and what is recorded there is what
// a server answers to exactly these bytes.
//
// rawRequest({ port, tls, target, method, version, host, headers, body, chunked, length, fill, pace, head, waitMs, closeWaitMs, steady }):
//   target   the request target as it goes on the wire (default "/"), nothing escaped or tidied
//   headers  [[name, value], ...] in this order, after Host; host: the value of Host (default 127.0.0.1:<port>), null: none
//   body     a text or bytes, sent with Content-Length, or chunked: true in chunks without a length; length: another
//            Content-Length than the body has (null: none); fill: instead of a body, this many zero bytes
//   pace     { bytes, everyMs }: the body goes out that many bytes at a time, from the start; it stops when the answer is
//            there. What a busy machine sends late is caught up with, so the speed over the whole time stays
//   head     instead of all of the above but port and tls: the whole head as a text, sent as it is, then the body
//   closeWaitMs  how long an answered connection is watched for the server's own close (default: not at all)
//   steady   a clock of steady-clock.mjs, for steadyMs
//   tls      { servername, alpn }: over TLS, without checking the certificate
// Returns { status, headers ([[name, value], ...] as sent), body (a Buffer), closed, ms, steadyMs, alpn }: closed says that the
// server closed the connection by itself, within closeWaitMs after its answer, ms how long the answer took, steadyMs (with
// steady) the same without the time the computer stood still. status is null when the connection closed, or
// waitMs went by, without an answer.
import { connect } from 'node:net';
import { connect as connectTls } from 'node:tls';

const CHUNK = 64 * 1024;

export function rawRequest({ port, tls, target = '/', method = 'GET', version = 'HTTP/1.1', host = `127.0.0.1:${port}`, headers = [], body,
    fill, chunked = false, length, pace, head, waitMs = 60_000, closeWaitMs = 0, steady }) {
    const payload = body === undefined ? Buffer.alloc(fill ?? 0) : Buffer.from(body);
    const hasBody = body !== undefined || fill !== undefined;
    const lines = [`${method} ${target} ${version}`, ...(host === null ? [] : [`Host: ${host}`]), ...headers.map(([k, v]) => `${k}: ${v}`)];
    if (chunked) lines.push('Transfer-Encoding: chunked');
    else if (length !== null && (hasBody || length !== undefined)) lines.push(`Content-Length: ${length ?? payload.length}`);
    // latin1: one byte per character, so a target can carry any byte
    const start = Buffer.from(head ?? `${lines.join('\r\n')}\r\n\r\n`, 'latin1');

    return new Promise(resolve => {
        const started = performance.now(), watch = steady?.watch();
        const took = () => ({ ms: performance.now() - started, ...(watch ? { steadyMs: watch().steady } : {}) });
        const parser = new AnswerParser(method);
        let done = null, timer = null, stopped = false, pacer = null, alpn = null;
        const socket = tls ? connectTls({ port, host: '127.0.0.1', rejectUnauthorized: false, servername: tls.servername, ALPNProtocols: tls.alpn })
            : connect({ port, host: '127.0.0.1' });
        socket.setNoDelay(true);
        const finish = closed => {
            if (stopped) return;
            stopped = true;
            clearTimeout(timer);
            clearTimeout(limit);
            clearInterval(pacer);
            socket.destroy();
            const answer = done ?? parser.atEnd();
            resolve({ status: null, headers: [], body: Buffer.alloc(0), ...took(), ...answer, closed, ...(tls ? { alpn } : {}) });
        };
        const limit = setTimeout(() => finish(false), waitMs);
        // A server that refuses a body may close while it is still sent: what came before counts
        socket.on('error', () => {});
        socket.on('close', () => finish(true));
        socket.on('end', () => finish(true));
        socket.on('data', bytes => {
            if (done) return;
            const answer = parser.push(bytes);
            if (!answer) return;
            done = { ...answer, ...took() };
            clearInterval(pacer);
            if (closeWaitMs === 0) return finish(false);
            timer = setTimeout(() => finish(false), closeWaitMs);
        });
        socket.on(tls ? 'secureConnect' : 'connect', () => {
            alpn = tls ? socket.alpnProtocol || null : null;
            socket.write(start);
            if (!hasBody) return;
            if (pace) {
                let at = 0;
                const began = performance.now();
                pacer = setInterval(() => {
                    if (at >= payload.length) return clearInterval(pacer);
                    const due = Math.round((performance.now() - began) / pace.everyMs) * pace.bytes;
                    if (due > at) socket.write(payload.subarray(at, at = due));
                }, pace.everyMs);
                return;
            }
            let at = 0;
            const more = () => {
                while (!stopped && !done && at < payload.length) {
                    const part = payload.subarray(at, at += CHUNK);
                    if (chunked) socket.write(`${part.length.toString(16)}\r\n`);
                    if (!socket.write(part) && !chunked) return socket.once('drain', more);
                    if (chunked && !socket.write('\r\n')) return socket.once('drain', more);
                }
                if (chunked && !done && at >= payload.length) socket.write('0\r\n\r\n');
            };
            more();
        });
    });
}

// The first final answer (not 1xx) in the bytes of a connection.
class AnswerParser {
    bytes = Buffer.alloc(0);
    head = null;

    constructor(method) {
        this.method = method;
    }

    push(more) {
        this.bytes = Buffer.concat([this.bytes, more]);
        while (!this.head) {
            const end = this.bytes.indexOf('\r\n\r\n');
            if (end < 0) return null;
            const [first, ...rest] = this.bytes.subarray(0, end).toString('latin1').split('\r\n');
            this.bytes = this.bytes.subarray(end + 4);
            const status = Number(first.split(' ')[1]);
            if (status >= 200 || !Number.isInteger(status)) this.head = { status, headers: rest.map(line => {
                const at = line.indexOf(':');
                return [line.slice(0, at), line.slice(at + 1).trim()];
            }) };
        }
        const { status } = this.head;
        if (this.method === 'HEAD' || status === 204 || status === 304) return { ...this.head, body: Buffer.alloc(0) };
        if (/chunked/i.test(headerOf(this.head, 'transfer-encoding') ?? '')) {
            const body = dechunk(this.bytes);
            return body && { ...this.head, body };
        }
        const length = headerOf(this.head, 'content-length');
        if (length === null) return null; // up to the end of the connection
        return this.bytes.length >= Number(length) ? { ...this.head, body: this.bytes.subarray(0, Number(length)) } : null;
    }

    atEnd() {
        return this.head ? { ...this.head, body: this.bytes } : {};
    }
}

function dechunk(bytes) {
    const parts = [];
    for (let at = 0; ;) {
        const end = bytes.indexOf('\r\n', at);
        if (end < 0) return null;
        const size = parseInt(bytes.subarray(at, end).toString('latin1'), 16);
        if (size === 0) return bytes.length >= end + 4 ? Buffer.concat(parts) : null;
        if (bytes.length < end + 2 + size + 2) return null;
        parts.push(bytes.subarray(end + 2, end + 2 + size));
        at = end + 2 + size + 2;
    }
}

// headerOf(answer, name): the value of a header (its values joined with ", "), or null.
export function headerOf(answer, name) {
    const values = answer.headers.filter(([k]) => k.toLowerCase() === name).map(([, v]) => v);
    return values.length ? values.join(', ') : null;
}

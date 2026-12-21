// Loaded into Node by mail-node.sh: the body of every POST /internal/mail/send (one mail the .NET app hands to Node:
// to, subject, html, text) is appended as one line to the file MAIL_CAPTURE names, and the request goes on to Node as
// usual. The body is copied while Node reads it (the chunks the request takes in), so nothing of it is consumed here.
// The name has no NODE_ prefix, which the app removes from Node's environment.
import { appendFileSync } from 'node:fs';
import http from 'node:http';

const file = process.env.MAIL_CAPTURE;
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, ...rest) {
    if (event === 'request' && file && request.method === 'POST' && request.url === '/internal/mail/send') {
        const chunks = [];
        const push = request.push;
        request.push = function (chunk, encoding) {
            if (chunk === null) appendFileSync(file, `${Buffer.concat(chunks).toString('utf8').replace(/\n/g, ' ')}\n`);
            else chunks.push(Buffer.from(chunk, encoding));
            return push.call(this, chunk, encoding);
        };
    }
    return emit.call(this, event, request, ...rest);
};

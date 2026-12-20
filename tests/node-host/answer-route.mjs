// Loaded into Node by answer-node.sh: while the file APIKEY_ANSWER names exists, POST /internal/apikey/check is answered
// as it says, {"status", "type" (null: no Content-Type), "retry" (null: no Retry-After), "body"}, read on every request,
// so a test can give the app any answer, malformed ones too; each answer sent adds a line to <file>.sent. Every other
// request is answered as usual. The name has no NODE_ prefix, which the app removes from Node's environment.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import http from 'node:http';

const file = process.env.APIKEY_ANSWER;
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, response, ...rest) {
    if (event !== 'request' || request.url !== '/internal/apikey/check' || !file || !existsSync(file))
        return emit.call(this, event, request, response, ...rest);
    const answer = JSON.parse(readFileSync(file, 'utf8'));
    request.resume().on('end', () => {
        const headers = { ...(answer.type === null ? {} : { 'Content-Type': answer.type }),
            ...(answer.retry === null ? {} : { 'Retry-After': answer.retry }) };
        response.on('finish', () => appendFileSync(`${file}.sent`, `${answer.status}\n`));
        response.writeHead(answer.status, headers).end(answer.body);
    });
    return true;
};

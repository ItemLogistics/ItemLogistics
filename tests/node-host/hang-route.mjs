// Loaded into Node by hang-node.sh: requests to the test route are taken and never answered (the connection stays
// open), as by a Node that hangs. While the file HANG_CHECK names exists, so is the sign-in check (#65 step 5c,
// POST /internal/session/check); while the file HANG_NOTIFY names exists, so are the Test buttons of ntfy and webhooks
// and the mail routes (#65 step 6c) and the webhook endpoints (step 6d); while the file HANG_LAYOUT names exists, so is
// the frame of the Razor pages (step 8d, POST /internal/layout), unless the file names another failure: "500" answers
// status 500, "shape" a JSON answer without "end", "break" closes the connection in the middle of the answer's body.
// The names have no NODE_ prefix, which the app removes from Node's environment.
// Every other request, /internal/health and the sign-in itself too, is answered as usual.
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';

const flag = process.env.HANG_CHECK, notify = process.env.HANG_NOTIFY, layout = process.env.HANG_LAYOUT;
const notifyRoute = url => url === '/api/ntfy/test' || /^\/api\/webhooks(\/\d+\/(test|delete))?$/.test(url) || url.startsWith('/internal/mail/');
const hangs = url => url.startsWith('/test/node-echo') || (!!flag && url === '/internal/session/check' && existsSync(flag))
    || (!!notify && notifyRoute(url) && existsSync(notify)) || (!!layout && url === '/internal/layout' && existsSync(layout));
const fails = {
    500: res => res.writeHead(500).end(),
    shape: res => res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"head":"<main>","tail":"</main>"}'),
    break: res => {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '1000' });
        res.write('{"head":"<main>', () => setTimeout(() => res.socket?.destroy(), 100));
    },
};
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, ...rest) {
    const fail = event === 'request' && request.url === '/internal/layout' && !!layout && existsSync(layout) && fails[readFileSync(layout, 'utf8')];
    if (fail) return fail(rest[0]), true;
    if (event === 'request' && hangs(request.url)) return true;
    return emit.call(this, event, request, ...rest);
};

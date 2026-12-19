// Loaded into Node by hang-node.sh: requests to the test route are taken and never answered (the connection stays
// open), as by a Node that hangs. While the file HANG_CHECK names exists, so is the sign-in check (#65 step 5c,
// POST /internal/session/check); while the file HANG_NOTIFY names exists, so are the Test buttons of ntfy and webhooks
// and the mail routes (#65 step 6c) and the webhook endpoints (step 6d). The names have no NODE_ prefix, which the app
// removes from Node's environment.
// Every other request, /internal/health and the sign-in itself too, is answered as usual.
import { existsSync } from 'node:fs';
import http from 'node:http';

const flag = process.env.HANG_CHECK, notify = process.env.HANG_NOTIFY;
const notifyRoute = url => url === '/api/ntfy/test' || /^\/api\/webhooks(\/\d+\/(test|delete))?$/.test(url) || url.startsWith('/internal/mail/');
const hangs = url => url.startsWith('/test/node-echo') || (!!flag && url === '/internal/session/check' && existsSync(flag))
    || (!!notify && notifyRoute(url) && existsSync(notify));
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, ...rest) {
    if (event === 'request' && hangs(request.url)) return true;
    return emit.call(this, event, request, ...rest);
};

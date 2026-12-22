// Loaded into Node by upload-node.sh: the throw-away routes of upload.test.mjs, answered before Node's own. POST
// /test/node-upload reads the whole body and answers its length; with ?wait= it first says nothing for that many ms. With
// ?reload= the answer carries that value in X-Internal-Reload, the header the .NET app acts on and never passes on.
import http from 'node:http';

async function answer(req, res) {
    const query = new URL(req.url, 'http://node').searchParams;
    let bytes = 0;
    try { for await (const chunk of req) bytes += chunk.length; } catch { return res.destroy(); }    // the app cut a body that is too large
    await new Promise(done => setTimeout(done, Number(query.get('wait') ?? 0)));
    if (query.has('reload')) res.setHeader('X-Internal-Reload', query.get('reload'));
    res.setHeader('X-Upload-Test', 'node');
    res.end(String(bytes));
}
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, ...rest) {
    if (event === 'request' && request.method === 'POST' && request.url.split('?')[0] === '/test/node-upload') return answer(request, rest[0]), true;
    return emit.call(this, event, request, ...rest);
};

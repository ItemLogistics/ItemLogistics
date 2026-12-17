// Loaded into Node by hang-node.sh: requests to the test route are taken and never answered (the connection stays
// open), as by a Node that hangs. Every other request, /internal/health too, is answered as usual.
import http from 'node:http';

const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, ...rest) {
    if (event === 'request' && request.url.startsWith('/test/node-echo')) return true;
    return emit.call(this, event, request, ...rest);
};

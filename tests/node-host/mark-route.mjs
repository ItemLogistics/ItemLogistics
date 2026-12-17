// Loaded into Node by mark-node.sh: every answer gets the header X-Node-Host-Served: node, and the path Node received
// goes into X-Node-Host-Path (encoded as it arrived). Neither is an internal header, so both pass the .NET app; the
// .NET handlers never send them.
import http from 'node:http';

const writeHead = http.ServerResponse.prototype.writeHead;
http.ServerResponse.prototype.writeHead = function (...args) {
    this.setHeader('X-Node-Host-Served', 'node');
    this.setHeader('X-Node-Host-Path', this.req.url.split('?')[0]);
    return writeHead.apply(this, args);
};

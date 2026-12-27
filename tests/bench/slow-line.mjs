// A line to a PostgreSQL on another computer, for database.mjs: a thread that takes connections on 127.0.0.1 and hands every part on to the
// socket workerData.path, workerData.ms later in each direction. It says its port once it listens.
//
// The timers of Node are no finer than 1 ms. So while something is on its way this thread looks at the clock again and again, and it takes one
// processor for itself then. What it adds to a statement: twice ms, and about 0.1 ms of its own.
import { connect, createServer } from 'node:net';
import { parentPort, workerData } from 'node:worker_threads';

const { path, ms } = workerData, onItsWay = [];
let looking = false;
function look() {
    while (onItsWay.length > 0 && onItsWay[0].at <= performance.now()) onItsWay.shift().go();
    looking = onItsWay.length > 0;
    if (looking) setImmediate(look);
}
function later(go) {
    onItsWay.push({ at: performance.now() + ms, go });
    if (!looking) { looking = true; setImmediate(look); }
}
const server = createServer({ noDelay: true }, socket => {
    const on = connect(path);
    for (const [from, to] of [[socket, on], [on, socket]]) {
        from.on('data', part => later(() => to.write(part)));
        from.on('error', () => to.destroy()).on('close', () => later(() => to.destroy()));
    }
});
server.listen(0, '127.0.0.1', () => parentPort.postMessage(server.address().port));

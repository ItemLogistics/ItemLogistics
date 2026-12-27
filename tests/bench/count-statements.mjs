// Loaded into the server by database.mjs (--import): how many statements it runs. To every message from its parent it answers with the number
// since the one before. With PostgreSQL each is a way there and back, as is what the thread sends before a statement, such as its time limits.
import { StatementSync } from 'node:sqlite';
import { isMainThread, MessagePort } from 'node:worker_threads';

if (process.send !== undefined && isMainThread) {
    let count = 0;
    for (const name of ['all', 'get', 'run', 'iterate']) {
        const real = StatementSync.prototype[name];
        StatementSync.prototype[name] = function (...values) { count++; return real.apply(this, values); };
    }
    // Every message to the thread of server/src/postgres/worker.ts that runs a statement
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (message, ...rest) {
        if (message?.do === 'run') count += message.settings === null ? 1 : 2;
        return post.call(this, message, ...rest);
    };
    process.on('message', () => { process.send(count); count = 0; });
    process.channel.unref();
}

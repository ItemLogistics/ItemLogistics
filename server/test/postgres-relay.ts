// A line between the server and PostgreSQL that breaks where a test says (postgres-lost.test.ts). It is a thread, as the server sleeps while
// it waits. What to do comes over the line itself: SELECT 'relay:<word>:<how>:<ms>' is kept for its connection until <word> passes there.
//   before  cut, and PostgreSQL never sees it          after  cut once PostgreSQL has answered, which the server never sees
//   half    as before, but PostgreSQL's end stays open for <ms>
//   mute    it goes through, and no answer ever comes, with the line open
//   down    as after, and for <ms> nobody gets a new line; without a time for good
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { parentPort, workerData } from 'node:worker_threads';

const path = workerData as string;
let closedUntil = 0;
const server = createServer((socket) => {
    if (Date.now() < closedUntil) { socket.destroy(); return; }
    const on = connect(path);
    let plan: { word: string; how: string; ms: number } | undefined, swallow: (() => void) | undefined, held = false;
    const cut = (): void => { socket.destroy(); on.destroy(); };
    const end = (one: Socket, other: () => void): void => void one.on('error', other).on('close', other);
    end(on, cut);
    end(socket, () => { if (!held) cut(); });
    socket.on('data', (part: Buffer) => {
        const text = part.toString('latin1'), told = /relay:([\w ]+):(\w+):(\d*)/.exec(text);
        if (told !== null) plan = { word: told[1]!, how: told[2]!, ms: Number(told[3]) };
        else if (plan !== undefined && text.includes(plan.word)) {
            const { how, ms } = plan;
            plan = undefined;
            if (how === 'before') { cut(); return; }
            if (how === 'half') { held = true; socket.destroy(); setTimeout(cut, ms); return; }
            swallow = how === 'mute' ? () => {} : cut;
            if (how === 'down') closedUntil = ms === 0 ? Infinity : Date.now() + ms;
        }
        on.write(part);
    });
    on.on('data', (part: Buffer) => { if (swallow === undefined) socket.write(part); else swallow(); });
});
server.listen(0, '127.0.0.1', () => parentPort!.postMessage((server.address() as AddressInfo).port));

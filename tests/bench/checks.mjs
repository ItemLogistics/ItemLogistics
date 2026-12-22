// checks.mjs: signed-in requests every 250 ms, in a process of their own (reports.mjs starts it with fork). There they
// are timed beside answers of 160 MB each, and reading those holds a process up for 100 ms and more, which would count
// as the server's. The message { url, cookie } starts them, any other one ends them; the answer is [{ status, ms }].
process.once('message', async ({ url, cookie }) => {
    const get = async () => {
        const started = performance.now();
        const res = await fetch(url, { redirect: 'manual', headers: { Cookie: cookie, 'Accept-Language': 'en' } });
        await res.arrayBuffer();
        return { status: res.status, ms: performance.now() - started };
    };
    let done = false;
    process.once('message', () => { done = true; });
    await get(); // the connection
    process.send('ready');
    const checks = [];
    for (; !done; await new Promise(resolve => setTimeout(resolve, 250))) checks.push(get());
    process.send(await Promise.all(checks), () => process.disconnect());
});
// Never left behind when reports.mjs ends early
process.once('disconnect', () => process.exit());

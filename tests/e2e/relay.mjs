// relay(port): a mail server on that port of 127.0.0.1 (default: a free one) without encryption or login that takes every mail, for the tests of
// the mail pages (t-mail-page.mjs, t-mail-notify.mjs): { port, mails, close() }; a mail is { to, text } with the raw text.
import { createServer } from 'node:net';

export async function relay(port = 0) {
  const mails = [];
  const server = createServer(socket => {
    let buffer = '', body = null, to = '';
    const say = line => socket.write(`${line}\r\n`);
    socket.on('error', () => {});
    socket.on('data', chunk => {
      buffer += chunk;
      for (let i = buffer.indexOf('\r\n'); i >= 0; i = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (body !== null) {
          if (line !== '.') body.push(line);
          else { mails.push({ to, text: body.join('\n') }); body = null; say('250 taken'); }
        } else if (/^DATA/i.test(line)) { body = []; say('354 go'); }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else { if (/^RCPT/i.test(line)) to = line.match(/<(.*?)>/)[1]; say('250 ok'); }
      }
    });
    say('220 e2e ESMTP');
  });
  await new Promise(done => server.listen(port, '127.0.0.1', done));
  return { port: String(server.address().port), mails, close: () => server.close() };
}

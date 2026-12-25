# The loopback receiver of the notification scenarios (notify.sh, docs/linux-tests.md): ntfy pushes and webhooks of
# the app go to it on 127.0.0.1 only, never to a real service. Each POST is one JSON line in <folder>/log.jsonl: the
# path, the status it answered, the X-ItemLogistics-Delivery key, the X-ItemLogistics-Event name (the scenarios start
# from releases before #344, which send it as X-InventoryStore-Event), the ntfy Title and, for a webhook,
# data.checkedOutBy of its body. It answers the status in <folder>/status (default 200), after the delay in
# <folder>/delay (milliseconds, default 0); both are read at each request, so a scenario changes them while it runs.
#
#   python3 receiver.py serve <port> <folder>
#   python3 receiver.py <report> <folder> [<argument>]     the reports below, read from log.jsonl
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def number(path, default):
    try:
        with open(path, encoding='utf-8') as f:
            return int(f.read().strip())
    except (OSError, ValueError):
        return default


def serve(port, folder):
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def do_POST(self):
            size = int(self.headers.get('Content-Length') or 0)
            body = self.rfile.read(size) if size else b''
            status = number(os.path.join(folder, 'status'), 200)
            record = {'t': round(time.time(), 3), 'path': self.path, 'status': status,
                      'key': self.headers.get('X-ItemLogistics-Delivery'),
                      'event': self.headers.get('X-ItemLogistics-Event') or self.headers.get('X-InventoryStore-Event'),
                      'title': self.headers.get('Title'), 'by': None}
            if record['event']:
                try:
                    record['by'] = json.loads(body)['data'].get('checkedOutBy')
                except (ValueError, KeyError, AttributeError, TypeError):
                    record['by'] = '<unreadable>'
            with lock:
                with open(os.path.join(folder, 'log.jsonl'), 'a', encoding='utf-8') as f:
                    f.write(json.dumps(record) + '\n')
            delay = number(os.path.join(folder, 'delay'), 0)
            if delay > 0:
                time.sleep(delay / 1000)
            self.send_response(status)
            self.send_header('Content-Length', '0')
            self.end_headers()

        def log_message(self, *args):
            pass

    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()


def records(folder):
    try:
        with open(os.path.join(folder, 'log.jsonl'), encoding='utf-8') as f:
            return [json.loads(line) for line in f if line.strip()]
    except OSError:
        return []


def hooks(folder):
    return [r for r in records(folder) if r['event']]


def ok(r):
    return 200 <= r['status'] < 300


def report(name, folder, arg):
    hs = hooks(folder)
    if name == 'hooks':  # webhooks answered with status <arg> (default 2xx)
        return sum(1 for r in hs if (ok(r) if arg is None else r['status'] == int(arg)))
    if name == 'pushes':  # ntfy pushes (no event header) answered 2xx
        return sum(1 for r in records(folder) if not r['event'] and ok(r))
    if name == 'keys':  # distinct keys of the webhooks answered with status <arg> (default 2xx)
        return len({r['key'] for r in hs if r['key'] and (ok(r) if arg is None else r['status'] == int(arg))})
    if name == 'twice':  # keys answered 2xx more than once
        seen = {}
        for r in hs:
            if ok(r) and r['key']:
                seen[r['key']] = seen.get(r['key'], 0) + 1
        return sum(1 for n in seen.values() if n > 1)
    if name == 'by':  # the keys (- for none) of the webhooks of booking <arg> answered 2xx, one a line; none if none
        return '\n'.join(f"{r['key'] or '-'}" for r in hs if ok(r) and r['by'] == arg) or 'none'
    if name == 'keys-of':  # the distinct keys (- for none) of every webhook of booking <arg>, any status, first try first
        return ' '.join(dict.fromkeys(r['key'] or '-' for r in hs if r['by'] == arg)) or 'none'
    if name == 'retried':  # keys answered with status <arg> first and 2xx at a later try
        failed, later = set(), set()
        for r in hs:  # the log is in the order of arrival
            if r['key'] and r['status'] == int(arg):
                failed.add(r['key'])
            elif r['key'] in failed and ok(r):
                later.add(r['key'])
        return len(later)
    if name == 'unkeyed':  # webhooks answered 2xx without a delivery key (sent by the C# of the release before)
        return sum(1 for r in hs if ok(r) and not r['key'])
    if name == 'power-cut':  # against the bookings in file <arg> (one checkedOutBy a line): see below
        return power_cut(hs, arg)
    raise SystemExit(f'unknown report {name}')


# missing: bookings in the database without a 2xx webhook; extra: 2xx webhooks of a booking not in the database;
# unequal: bookings whose webhooks carry more than one key; repeated: deliveries received more than once (equal keys).
def power_cut(hs, path):
    with open(path, encoding='utf-8') as f:
        booked = {line.strip() for line in f if line.strip()}
    got = {}
    for r in hs:
        if ok(r):
            got.setdefault(r['by'], []).append(r['key'])
    missing = sum(1 for b in booked if b not in got)
    extra = sum(1 for b in got if b not in booked)
    unequal = sum(1 for ks in got.values() if len(set(ks)) > 1 or None in ks)
    repeated = sum(len(ks) - 1 for ks in got.values())
    return f'missing={missing} extra={extra} unequal={unequal} repeated={repeated} received={sum(len(k) for k in got.values())}'


if __name__ == '__main__':
    if sys.argv[1] == 'serve':
        serve(int(sys.argv[2]), sys.argv[3])
    else:
        print(report(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None))

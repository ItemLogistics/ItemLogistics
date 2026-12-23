# The front door

Part of the [contract test](README.md).

`expected/hosting.json` holds what the server answers before a route's own code runs, or without one (#65 step 12):
paths, methods, static files, sign-in, token, limits, the headers of a proxy, redirects, HTTPS, the first run, and the
routes only the hosting answers. It was recorded from the .NET server; the Node front is held to it. `hosting.mjs` has
the cases (with `lib/hosting-proxy-cases.mjs` and `lib/hosting-limit-cases.mjs`), `hosting.sh` starts the app,
`live/hosting.test.mjs` sends the cases as raw bytes (`lib/raw-http.mjs`) and compares, `hosting.test.mjs` is the part
without a server.

```bash
tests/contract/hosting.sh                                    # all starts, about 100 s
HOSTING_STARTS=plain HOSTING_SKIP=static,tunnel tests/contract/hosting.sh   # one start (or more), without two groups;
                                                             # "static": also what a file or the API page answers elsewhere;
                                                             # "local": the local API and the restart
APP_FRONT=dotnet tests/contract/hosting.sh                   # the .NET app in front, without changes-hosting.mjs
tests/contract/hosting.sh record                             # rewrites the records (of HOSTING_STARTS)
```

The app runs once per start, each time on port 5051: `setup` (no account yet), `plain` (no proxy mode), `proxy-listed`
(the sender is in the list of trusted proxies), `proxy-not-listed`, `proxy-list-of-rubbish` (no entry is an address),
`proxy-no-list-redirect` (no list, redirect to TLS), `https-443` and `https-8443` (own certificate, port 80 open).
`hosting-seed.mjs` adds the accounts and items of `lib/hosting-fixtures.mjs` to the base seed and switches Tunnels off.
Everything runs in a network of its own (`unshare`), where the ports are free; a CI container already is one.

One record per line, `"<start>|<group>/<case>|<identity>": {...}`, in the order of the cases:

| Field | Value |
| --- | --- |
| `status` | the status; `null` when the connection closed without an answer. With 500 and above it stands alone |
| `headers` | every header, names in lower case and sorted, except Date, Transfer-Encoding, Keep-Alive, Content-Length and `Connection: keep-alive` (`close` is kept); the length comes last, only where a static file is asked for. Masked: `<host>` (127.0.0.1 and the port), `<tls-host>`, `<etag>`, `<date>`, `<ver>`, `?v=<v>`, `<size>` and `<size-5>` (counted from the end of the file); `set-cookie` is a sorted list as in the header records |
| `body` | `""`, `<the file>` or `<the part>` (byte for byte that of `wwwroot`), `<page de: Title>`, `<long>` (over 2,000 characters), JSON or a short text, masked as elsewhere |
| `closed`, `after` | slow senders: whether the server closed the connection within 2 s after its answer; when that came: `at once`, `about 5 s`, `about 30 s`, `later` |
| `alpn` | over TLS: the protocol the server picked, or `null` |
| `user` | the frame: `menu` (the name in the user menu), `name` and `account` (`data-name` and `data-account` of the scan list) |
| `challenge`, `secure`, `client` | the group `forwarded`, instead of all of the above: where `/Account?a=1` sends a visitor, whether the token cookie is `secure`, and the client's address as the sign-in brake logs it. `page` stands for the last two when the sign-in page is not answered |

**Intended changes** of the front are in `changes-hosting.mjs`, not in `changes.mjs`, and count only with
`APP_FRONT=node`, the default. An entry (its form is in `lib/hosting-changes.mjs`) either patches the records its `keys` name, or
names headers the front never sends (`drops`): those are left out of every header list of `expected/`, also in the
other phases. A record without an entry must stay as it is; `hosting.test.mjs` fails when an entry covers no record.

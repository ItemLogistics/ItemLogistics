# Behind a reverse proxy: nginx, Apache, Caddy, Traefik

With a web server in front of the app, that one holds the certificate, and every `http://` address is sent on to `https://`. This page has
an example for each of the four. What else there is for HTTPS is in [operation.md](operation.md#https-and-reverse-proxy).

| Proxy | Example | Goes to |
|---|---|---|
| nginx | [nginx.conf](reverse-proxy/nginx.conf) | `/etc/nginx/conf.d/itemlogistics.conf` |
| Apache 2.4 | [apache.conf](reverse-proxy/apache.conf) | `/etc/apache2/sites-available/itemlogistics.conf` |
| Caddy 2 | [Caddyfile](reverse-proxy/Caddyfile) | `/etc/caddy/Caddyfile` |
| Traefik 3 | [traefik.yml](reverse-proxy/traefik.yml) and [traefik-itemlogistics.yml](reverse-proxy/traefik-itemlogistics.yml) | `/etc/traefik/traefik.yml` and `/etc/traefik/itemlogistics.yml` |

The examples are for a proxy on the same server as the app. In each one, change the name `inventory.example.com` and the two certificate
files. The app needs a name of its own, such as `inventory.example.com`. A folder below another site, such as `example.com/inventory`, does
not work. The name has to lead to the proxy: by an entry in the DNS of your network or router, or in the hosts file of each device.

## 1. The app

```bash
sudo mkdir -p /etc/systemd/system/itemlogistics.service.d
sudo cp /opt/itemlogistics/current/system/hosted.conf.sample /etc/systemd/system/itemlogistics.service.d/hosted.conf
```

In this copy, set the address of the proxy, as the app sees it. For a proxy on the same server:

```ini
Environment=ITEMLOGISTICS_PROXY_TRUSTED_PROXIES=127.0.0.1
```

Then `sudo systemctl daemon-reload && sudo systemctl restart itemlogistics`. The app now answers on port 8080 only and no longer on 5050,
80 and 443. If the app had HTTPS of its own before, do this before the proxy is started: both want ports 80 and 443.
If that was a certificate from the server's own certificate authority, also switch off its nightly renewal, which works for HTTPS in the
app only: `sudo systemctl disable --now itemlogistics-cert-renew.timer`.

## 2. The certificate

The examples read `/etc/ssl/itemlogistics/server.crt` and `server.key`, both PEM. If the certificate came with intermediate ones, put them
into `server.crt` behind it.

```bash
sudo mkdir -p /etc/ssl/itemlogistics
sudo cp server.crt server.key /etc/ssl/itemlogistics/
sudo chmod 600 /etc/ssl/itemlogistics/server.key
```

nginx and Apache read the key as root. Caddy reads it as the user `caddy`, so there it also takes
`sudo chgrp caddy /etc/ssl/itemlogistics/server.key && sudo chmod 640 /etc/ssl/itemlogistics/server.key`. `sudo caddy validate` does not
notice when this is missing. It is the same for Traefik when it runs as a user of its own.

**After a new certificate**, reload the proxy. Traefik does not see a new certificate in a file it knows already: restart it.

On a site without internet, the server's own certificate authority can make the certificate, also behind a proxy
([https-local-ca.md](https-local-ca.md)):

```bash
sudo itemlogistics-cert init --domain example.com           # only when there is no CA yet
sudo itemlogistics-cert issue --dns inventory.example.com   # prints the folder with server.crt and server.key
sudo itemlogistics-cert export-ca /media/usb                # ca.crt for the devices
```

Copy both files as above, and leave out `itemlogistics-cert use`, which is for HTTPS in the app. A CA that is there already issues only
for its own domains, which are in `/var/lib/itemlogistics-update/ca/ca.json`. For another domain it needs a `rollover`, and that has to
be done before the app runs behind the proxy.

**Such a certificate is not renewed by itself behind a proxy.** It is valid for 397 days: `issue` a new one before that and copy it.

## 3. The firewall

The app listens on port 8080 on all addresses, without HTTPS. HTTPS is only a must once nobody but the proxy reaches that port. With ufw:

```bash
sudo ufw allow OpenSSH         # or the port of your SSH, or you lock yourself out
sudo ufw allow 80,443/tcp
sudo ufw deny 8080/tcp
sudo ufw enable
sudo ufw status                # has to say "active", else no rule counts
```

The proxy on the same server still reaches the port.

## 4. Check it

- `http://inventory.example.com` leads to `https://`.
- Signing in works, and the browser marks the cookie `inv_session` as Secure.
- From another computer, `http://<server>:8080` does not answer.

## What the examples set, and why

Whoever has a configuration already, or uses another proxy, needs the same:

| What | Why | By itself |
|---|---|---|
| `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host` | Links, the Secure cookie, updates in the browser, and the limit of failed sign-ins of each visitor. Of several entries the app takes the last one | Caddy, Traefik; Apache all but `-Proto` |
| Bodies up to 4096 MB | A backup to restore; an update has about 55 MB | Caddy, Traefik; nginx allows 1 MB, Apache 1 GB in newer versions |
| An hour for an answer | A large backup is checked before the restore answers | Caddy, Traefik; nginx gives up after one minute, Apache after one to five |
| No short limit for a whole upload | An update or a backup on a slow line | nginx, Apache, Caddy; Traefik ends it after 60 seconds |
| Addresses passed on unchanged | An SKU with a slash comes as `%2F` in an address of the [API](api.md) | nginx, Caddy, Traefik (3.6.4 to 3.6.6 refuse such an address: take a newer one); Apache needs `nocanon` and `AllowEncodedSlashes NoDecode` |

## A proxy elsewhere

**On another computer:** name the server instead of `127.0.0.1` in the proxy, and the address of the proxy in
`ITEMLOGISTICS_PROXY_TRUSTED_PROXIES`. In the firewall, port 8080 is then open for the proxy alone. This rule has to stand before the
one that closes the port: `sudo ufw insert 1 allow from <address of the proxy> to any port 8080 proto tcp`. Between the two there is no HTTPS, so this
network has to be one that you trust. When the server blocks the internet, the proxy must be in one of the allowed networks
([install.md](install.md)).

**In a container:** there, `127.0.0.1` is the container itself. The simplest way is to give it the network of the server
(`network_mode: host`); then the examples fit as they are.

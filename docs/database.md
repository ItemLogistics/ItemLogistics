# The database: SQLite or PostgreSQL

ItemLogistics keeps its data in SQLite. That is one file on the server, and nothing has to be set up for it. PostgreSQL is an option.
This page is for somebody who has never set up PostgreSQL. Who stays with SQLite does not need it: the data and its backup are in
[operation.md](operation.md#data-backup-and-restore).

- [Which one?](#which-one)
- [Set up PostgreSQL](#set-up-postgresql)
- [PostgreSQL on another computer](#postgresql-on-another-computer)
- [Move from SQLite to PostgreSQL](#move-from-sqlite-to-postgresql)
- [Back to SQLite](#back-to-sqlite)
- [Backup and restore](#backup-and-restore)
- [Updates and the copy before them](#updates-and-the-copy-before-them)
- [Begin anew with an empty database](#begin-anew-with-an-empty-database)
- [When the database is away](#when-the-database-is-away)
- [Commands and settings](#commands-and-settings)
- [Messages](#messages)

## Which one?

**Take SQLite** unless you have a reason not to. It is the standard, and it needs no second program that somebody must look after.

**PostgreSQL pays off** when your site already runs a PostgreSQL that somebody looks after and backs up, or when a rule says that all data
must be on the database server.

| | SQLite | PostgreSQL |
|---|---|---|
| Set-up | none | an account, a database and one file with the address |
| Backup | in the browser, or every night with one command | on the database server with `pg_dump`, and the data folder besides |
| Restore in the browser | yes | no |
| Going back after an update | program and data | the program only; the data stays as it is |
| When the database server is down | there is none | nobody can work |
| Servers for one database | one | one as well |

PostgreSQL does not make the app faster. Every question to the database is a trip to another program, or over the network. A check-out took about
5 ms with SQLite, 8 ms with PostgreSQL on the same computer and 56 ms with one on another computer, 0.5 ms away in each direction; the dashboard
0.11, 0.14 and 0.17 seconds, the largest report 1.6, 2.1 and 2.4, an import of 5,000 items 1.5, 1.7 and 2.1. This was a site with 5,000 items and
50,000 checkouts on a PC with a Ryzen 7 5700X3D, all data in memory. So nobody notices which database it is, as long as the database server is
near: a check-out asks 44 times, so with one 10 ms away it takes about a second.

All pages and reports are the same with both. You can start with SQLite and [move later](#move-from-sqlite-to-postgresql).

## Set up PostgreSQL

This is for a PostgreSQL on the same computer as ItemLogistics. For another computer, read
[the next part](#postgresql-on-another-computer) as well.

ItemLogistics was tried with PostgreSQL 15 to 18. An older version is refused. Debian 12 has version 15, Ubuntu 24.04 has 16,
Debian 13 has 17 and Ubuntu 26.04 has 18, so the package of the distribution is enough.

On a new server the [installer can do steps 4 to 6](install.md#install-with-postgresql).

**1. Install PostgreSQL** while the server still has internet. After that, neither PostgreSQL nor ItemLogistics needs it.

```bash
sudo apt update && sudo apt install postgresql
```

**2. Install ItemLogistics** as in [install.md](install.md#install-on-debian-or-ubuntu), with two differences:

- When the installer asks about HTTPS, answer `N`. This setting is kept in the database, and the right one comes only now.
  Set up HTTPS [afterwards](operation.md#https-and-reverse-proxy).
- Do not create the admin yet. If there is an admin already, [move the data](#move-from-sqlite-to-postgresql) instead of steps 4 to 6.

Then stop the app:

```bash
sudo systemctl stop itemlogistics
```

**3. Make the account and the database.** `sudo runuser -u postgres -- psql` opens the prompt of PostgreSQL. A line `could not change
directory` before it does no harm. Enter these two lines, then `\q` to leave:

```sql
CREATE ROLE itemlogistics LOGIN;
CREATE DATABASE itemlogistics OWNER itemlogistics ENCODING 'UTF8' TEMPLATE template0;
```

No password is needed. On this computer, PostgreSQL lets the Linux account `itemlogistics` in as the database account of the same
name. The app runs under that account, which the installer has made.

**4. Write down the address.** ItemLogistics reads it from the file `/etc/itemlogistics/database.env`:

```bash
sudo mkdir -p /etc/itemlogistics
sudo sh -c 'umask 077; echo "ITEMLOGISTICS_DATABASE=postgres:///itemlogistics?host=/run/postgresql" > /etc/itemlogistics/database.env'
```

Only root can read the file, as a password can be in it. `itemlogistics` in the address is the name of the database, and
`/run/postgresql` is the folder in which PostgreSQL listens on Debian and Ubuntu.

**5. Check it:**

```bash
sudo itemlogistics-server database check
```

This makes the tables once and takes them back, so nothing is changed. All is well when the last line has `"event":"database-ready"`.
It also names the version, and `"tables":"none yet"` for an empty database. Otherwise the last line gives the
[reason](#messages).

**6. Start the app** and create the admin right away, at `http://<server>:5050`:

```bash
sudo systemctl start itemlogistics
```

The first start makes the tables. Settings > Database must now say "PostgreSQL: itemlogistics on /run/postgresql:5432."
The `inventory.db` in the data folder is from step 2. It is empty and not used. A warning `audit-note` in the log of this first start does
no harm: it belongs to that file.

## PostgreSQL on another computer

The connection then needs a password, and it should be encrypted. In the examples, the database server is `db.example` with the address
`192.168.20.7`, and ItemLogistics runs on `192.168.10.5`.

**On the database server:**

1. Make the account and the database with the two lines of [step 3](#set-up-postgresql).
2. Give the account a password. Letters and digits are enough when it is long; `openssl rand -hex 24` makes one. This command asks for it,
   so that it is in no command line:

   ```bash
   sudo runuser -u postgres -- psql -c '\password itemlogistics'
   ```

3. Let PostgreSQL listen in the network and show its certificate. Put this into a new file,
   `/etc/postgresql/<version>/main/conf.d/itemlogistics.conf`. The certificate comes from the certificate authority of your site
   and must have the name `db.example`. The key must belong to `postgres` and have the mode 0600.

   ```ini
   listen_addresses = 'localhost, 192.168.20.7'
   ssl_cert_file = '/etc/postgresql/<version>/main/server.crt'
   ssl_key_file = '/etc/postgresql/<version>/main/server.key'
   ```

4. Let ItemLogistics in, only with TLS and only from its address. Add this line to `/etc/postgresql/<version>/main/pg_hba.conf`:

   ```
   hostssl itemlogistics itemlogistics 192.168.10.5/32 scram-sha-256
   ```

5. Restart it with `sudo systemctl restart postgresql`. If it has a firewall, open port 5432 for `192.168.10.5`.

**On the server of ItemLogistics,** make `/etc/itemlogistics/database.env` and open it in an editor:

```bash
sudo mkdir -p /etc/itemlogistics
sudo sh -c 'umask 077; touch /etc/itemlogistics/database.env'
sudo nano /etc/itemlogistics/database.env
```

```ini
ITEMLOGISTICS_DATABASE=postgres://itemlogistics@db.example:5432/itemlogistics
ITEMLOGISTICS_DATABASE_PASSWORD=<password>
```

Each line is `NAME=value`. The password never goes into the address; such an address is refused. A password with other signs than letters and
digits is written in double quotes, with a `\` before each `\`, `"`, `$` and `` ` ``: for `"a$b\` the line is
`ITEMLOGISTICS_DATABASE_PASSWORD="\"a\$b\\"`. Then go on with [step 5](#set-up-postgresql).

### TLS

At the end of the address, `?tls=` says how the connection is protected:

| Value | Meaning |
|---|---|
| `?tls=verify` | Encrypted, and the certificate must be trusted and have the name of the address. This counts by itself for another computer. |
| `?tls=require` | Encrypted, but whoever answers is believed. It fits the certificate that PostgreSQL makes for itself on Debian and Ubuntu. Only for a network you trust. |
| `?tls=off` | Not encrypted. This counts by itself on the same computer. |

For `verify`, the server of ItemLogistics must know the certificate authority. Copy its certificate, a PEM file with the ending
`.crt`, there:

```bash
sudo cp site-ca.crt /usr/local/share/ca-certificates/
sudo update-ca-certificates
```

### Without internet

ItemLogistics and PostgreSQL work in a closed network. When you answered `n` to the installer's question about the internet, the app
reaches only its own computer and the networks of the clients. A database server in another network must be allowed. An own file does it, which
no update changes:

```bash
sudo mkdir -p /etc/systemd/system/itemlogistics.service.d
printf '[Service]\nIPAddressAllow=192.168.20.7\n' | sudo tee /etc/systemd/system/itemlogistics.service.d/database.conf
sudo systemctl daemon-reload
```

- The installer knows these rules: with `--postgres`, and when you change the networks later, it stops before it changes anything if the
  database is outside them, and shows the commands above.
- `database check` is not bound by these rules. It can say that all is well while the app does not reach the database.
- A name in the address needs a name server the app can reach. A line in `/etc/hosts` does as well, for example `192.168.20.7 db.example`.

## Move from SQLite to PostgreSQL

Everything moves: items, bookings, open checkouts, accounts, settings and the audit history. Certificates and keys are files and stay in the
data folder. The file of SQLite stays as well, so there is a [way back](#back-to-sqlite).

Nobody can work during the move, so choose a quiet time. Before you begin, download a backup under Settings > Database.

1. Prepare PostgreSQL: steps 1 and 3 [above](#set-up-postgresql), on another computer also [its part](#postgresql-on-another-computer).
   The database must be new and empty.
2. Stop the app:

   ```bash
   sudo systemctl stop itemlogistics
   ```

3. Write the address into `/etc/itemlogistics/database.env`, as in [step 4](#set-up-postgresql).
4. Check the database:

   ```bash
   sudo itemlogistics-server database check
   ```

5. Move the data:

   ```bash
   sudo itemlogistics-server database move --from /var/lib/itemlogistics/inventory.db
   ```

   The command copies everything, compares every value and checks the audit history on both sides. Only then does it count. The last
   line must have `"event":"moved"`. On the PC [above](#which-one) a file of 237 MB, with 350,000 entries in the history, took 33 seconds,
   and 47 with the database on the other computer. A larger file takes longer in proportion, and so does a slower computer.
6. Start the app, and look at a few items and open checkouts:

   ```bash
   sudo systemctl start itemlogistics
   ```

If the command is refused or stopped, the line with `"note"` says what to do. Usually nothing was moved: take the address out of
`database.env` again, and the app starts with its file as before. If nobody knows whether everything was saved, run the
same command again. It finds out and does what is left.

- **The index of the search** is made anew after the start. Until that is done, a simpler search answers.
- **Sign-ins stay.** Nobody has to sign in again.
- **Lines with `"event":"converted"`** come only when somebody changed the file with another program. PostgreSQL keeps whole numbers where
  SQLite also took a fraction or a text. The line names the table, the column and the first rows. Look at amounts that were cut:
  the forecast and the next number of a number template can then be other ones than before.
- **`"event":"left-out"`** names sign-ins and messages with such values. They are not needed any more.

Once all is well, set up the [backup](#backup-and-restore). `inventory.db` is not used any more: as long as it carries the mark of the
move, no start works with it. It still holds all data of that day. Keep it until you are sure, then delete it, together with
`inventory.db-wal` and `inventory.db-shm`.

## Back to SQLite

The way back leads to the data of the day of the move. **Everything entered in PostgreSQL since then is missing.** There is no command that
moves data from PostgreSQL to SQLite. So go back soon, or not at all.

```bash
sudo systemctl stop itemlogistics
sudo itemlogistics-server database use --db /var/lib/itemlogistics/inventory.db &&
sudo itemlogistics-server migrate --for-restore --db /var/lib/itemlogistics/inventory.db
```

The first command takes the mark of the move off the file. The second one ends the sign-ins of that day and drops the messages that were waiting,
as PostgreSQL has sent them since. The last line must have `"event":"restore-ready"`; a warning that this is not the database of the app
does no harm here. Then take the address out and start:

```bash
sudo mv /etc/itemlogistics/database.env /etc/itemlogistics/database.env.off
sudo systemctl start itemlogistics
```

Everybody signs in again, with the password of the day of the move. Accounts that were suspended or deleted since are active again:
look at Settings > Users first.

A certificate that was changed since the move is a file and stays, but its password was a setting in PostgreSQL. If HTTPS does not start,
upload the certificate again under Settings > Network. Another move later needs a new, empty database.

## Backup and restore

With PostgreSQL there are **two** things to back up. One without the other is not enough.

| What | Where |
|---|---|
| the database: items, bookings, accounts, settings, history | on the database server, with `pg_dump` |
| the data folder `/var/lib/itemlogistics`: certificates, keys and notes of the app, also `licence.key`, without which [no licence key](operation.md#the-key-for-the-licence-keys) can be read | on the server of ItemLogistics, with the [nightly backup](operation.md#nightly-backup-on-the-server) |

The nightly backup of ItemLogistics does not save the PostgreSQL database. Save it on the database server, every day and before each update.
Make a folder there, and open a new file:

```bash
sudo mkdir -p -m 0700 /var/backups/itemlogistics
sudo nano /etc/cron.daily/itemlogistics-dump
```

```sh
#!/bin/sh
set -e
umask 077
cd /var/backups/itemlogistics
file=itemlogistics-$(date +%Y%m%d-%H%M%S).dump
runuser -u postgres -- pg_dump --format=custom itemlogistics > "$file.part"
mv "$file.part" "$file"
find . -name 'itemlogistics-*.dump*' -mtime +14 -delete
```

Only a complete backup gets the ending `.dump`. When `pg_dump` fails, the script ends there, and the older backups stay. After a good one,
those of more than two weeks go. Let it run every day, and once right now:

```bash
sudo apt install cron   # Debian and Ubuntu usually have it already
sudo chmod 755 /etc/cron.daily/itemlogistics-dump
sudo /etc/cron.daily/itemlogistics-dump
sudo ls -l /var/backups/itemlogistics
```

The third line is also the backup before an update. Look now and then whether the newest file is of today.

The app keeps running meanwhile. The files hold all data. Copy them to another computer, to a place that only administrators can open.
Also keep a note of what is in `database.env`; neither backup has it.

### Restore the database

Everything entered since the backup is missing afterwards. The old database stays under another name until you delete it.

1. Stop the app: `sudo systemctl stop itemlogistics`
2. On the database server, put the old database aside, make a new one and read the backup:

   ```bash
   sudo runuser -u postgres -- psql -c 'ALTER DATABASE itemlogistics RENAME TO itemlogistics_old'
   sudo runuser -u postgres -- psql -c "CREATE DATABASE itemlogistics OWNER itemlogistics ENCODING 'UTF8' TEMPLATE template0"
   sudo sh -c 'runuser -u postgres -- pg_restore --exit-on-error --single-transaction --dbname=itemlogistics < /var/backups/itemlogistics/itemlogistics-<date>.dump'
   ```

   If it says that `itemlogistics_old` already exists, that one is from an earlier time. Delete it first, if nobody needs it any more, with the
   line of step 6.

3. The backup also brings back the sign-ins and the waiting messages of that time. End these sign-ins, and drop the messages, so that none is
   sent a second time. The last line makes summary and software messages wait for the next 07:00, and gives a new key for known browsers:

   ```bash
   sudo runuser -u postgres -- psql -d itemlogistics -c 'DELETE FROM "Sessions"' \
     -c 'UPDATE "NotificationDeliveries" SET "State" = $$dropped$$, "LastResult" = $$restore$$, "DoneAt" = extract(epoch FROM now()) * 1000, "Body" = NULL WHERE "State" IN ($$pending$$, $$sending$$)' \
     -c 'UPDATE "NodeState" SET "Value" = (SELECT coalesce(max("Id"), 0) FROM "Notifications") WHERE "Key" IN ($$notify.expanded-to$$, $$mail.planned-to$$)' \
     -c 'DELETE FROM "NodeState" WHERE "Key" IN ($$mail.summary-day$$, $$software.day$$, $$signin.known.secret$$)'
   ```

4. Check it with `sudo itemlogistics-server database check`. It must say `"tables":"those of the app"`.
5. Start the app: `sudo systemctl start itemlogistics`. Everybody signs in again, with the password of that time.
6. Once all is well: `sudo runuser -u postgres -- psql -c 'DROP DATABASE itemlogistics_old'`

Leave `audit-head.json` in the data folder. With it, the audit history gets the entry `HistoryGap`, which says that newer entries
are missing. That is right after a restore.

### Restore the data folder

Only needed when the files are lost or damaged. Leave out the note of the history, and an old `inventory.db` if one was there. If a `licence.key` is still there, add `--exclude=itemlogistics/licence.key`, too: the database may need its newer lines.

```bash
sudo systemctl stop itemlogistics
sudo tar -xzf ~/backups/autobackups/itemlogistics-autobackup-<date>.tar.gz -C /var/lib \
  --exclude=itemlogistics/audit-head.json --exclude='itemlogistics/inventory.db*'
sudo systemctl start itemlogistics
```

The move to another server is in [install.md](install.md#with-postgresql).

## Updates and the copy before them

An update works as with SQLite ([updating.md](updating.md)), with one difference: **the updater never touches the database.** If a new version
does not start, the program goes back, and the data stays as the new version left it. The version before works with it. The same holds for
`sudo itemlogistics-update rollback --yes`.

So make a backup with `pg_dump` before each update. Besides, the app makes a copy of its own before a new version changes the tables:

- It is a SQLite file, `/var/lib/itemlogistics/backups/<time>-migrate-to-<name>.db`. The newest three are kept.
- It needs free space in the data folder: twice the size of the database plus 16 MB. Without it, the new version does not start, and the update goes
  back.
- Copy and change together may take 10 minutes. With the 237 MB of [the move](#move-from-sqlite-to-postgresql) they took 12 seconds, 23 with the
  other computer. So from about 2 GB on a slow server may need too long: make a backup with `pg_dump`, and switch the copy off in `/etc/itemlogistics/database.env`:

  ```ini
  ITEMLOGISTICS_DATABASE_COPY=off
  ```

### Put a copy back

You need this only when the data from before an update must come back. Everything entered since is missing afterwards.

1. The version that made these tables must run, so the one from before the update. After a failed update it is back already. Otherwise:
   `sudo itemlogistics-update rollback --keep-data --yes`
2. Stop the app, and make a new, empty database:

   ```bash
   sudo systemctl stop itemlogistics
   sudo runuser -u postgres -- psql -c 'ALTER DATABASE itemlogistics RENAME TO itemlogistics_old'
   sudo runuser -u postgres -- psql -c "CREATE DATABASE itemlogistics OWNER itemlogistics ENCODING 'UTF8' TEMPLATE template0"
   ```

   If it says that `itemlogistics_old` already exists, that one is from an earlier time. Delete it first, if nobody needs it any more, with the
   line of step 4.

3. Find the copy, read it and start:

   ```bash
   sudo ls -l /var/lib/itemlogistics/backups
   sudo itemlogistics-server database put-back --from /var/lib/itemlogistics/backups/<time>-migrate-to-<name>.db
   sudo systemctl start itemlogistics
   ```

4. Once all is well: `sudo runuser -u postgres -- psql -c 'DROP DATABASE itemlogistics_old'`

The command compares every value and changes nothing when something does not fit. With a large database it takes minutes. All
sign-ins end, and waiting messages are not sent any more. The check of the audit history can then report that newer entries are missing
(`HistoryGap`), which is right.

## Begin anew with an empty database

The app remembers where its data is. A lost `database.env` or a wrong address must not open an empty stock that somebody then books into.
Two files in `/var/lib/itemlogistics` are for that:

| File | Content |
|---|---|
| `database-place.json` | the database in which the data was at the last start; written once there is an account |
| `audit-head.json` | the last entry of the audit history ([Check the audit history](operation.md#check-the-audit-history)) |

So the app refuses to start with an empty database where there was data before. If you really want to begin anew, stop the app and make a new,
empty database, as in step 2 of [Put a copy back](#put-a-copy-back). Then delete the two notes, put an old `inventory.db` aside, and start:

```bash
sudo rm -f /var/lib/itemlogistics/database-place.json /var/lib/itemlogistics/audit-head.json
sudo mkdir -m 0700 /root/inventory-old
sudo sh -c 'for f in /var/lib/itemlogistics/inventory.db*; do [ ! -e "$f" ] || mv "$f" /root/inventory-old/; done'
sudo systemctl start itemlogistics
```

The setup page is open to everybody then, so create the admin right away. Once nobody needs the old database any more, delete it as in step 4
of [Put a copy back](#put-a-copy-back).

## When the database is away

- **At the start** the app waits until the database answers, for example after a power cut. `sudo systemctl start` waits as well.
  Meanwhile every page at `http://<server>:5050`, and behind a reverse proxy, says: "The database cannot be reached just now. Try again in a minute."
- **With HTTPS set up in the app** the browser finds no server at the `https://` address during that time, as the settings of HTTPS are in the
  database. So look at the database first, not at the certificate: `sudo journalctl -u itemlogistics -n 50` says what the app waits for.
- **While people work** the app ends as soon as the connection breaks. systemd starts it again, and it waits as above. Then it goes
  on by itself. What had been saved is there.
- **"The connection to the database broke while saving."** Look whether the change was saved before you enter it again.
- **A message can arrive twice.** When the database goes away while a push, a webhook or a mail is being sent, the app tries for two
  seconds to note that it went out. After a longer outage that note is missing, and the message is sent again. A webhook has the same header
  `X-ItemLogistics-Delivery` both times.

## Commands and settings

`itemlogistics-server` runs a command with the address and the password from `database.env`. It never needs the password in a command line.

| Command | What it does |
|---|---|
| `sudo itemlogistics-server database check` | says whether the app can work with the database; changes nothing |
| `sudo itemlogistics-server database move --from <file>` | moves the data of a SQLite file into an empty database |
| `sudo itemlogistics-server database use --db <file>` | lets the app work again with a file whose data was moved |
| `sudo itemlogistics-server database put-back --from <file>` | reads a copy from `backups/` into an empty database |
| `sudo itemlogistics-server audit check` | checks the audit history, also while the app runs; no `--db` is needed |
| `sudo itemlogistics-server notify status` | shows the waiting messages; `notify pause` and `notify resume` stop and start the sending |

| Setting in `database.env` | Meaning |
|---|---|
| `ITEMLOGISTICS_DATABASE` | the address; without it the data is in SQLite |
| `ITEMLOGISTICS_DATABASE_PASSWORD` | the password, when one is needed |
| `ITEMLOGISTICS_DATABASE_COPY` | `off`: no copy before a change of the tables |

A change of the file counts after `sudo systemctl restart itemlogistics`. An address on this computer can also name another port or account:
`postgres:///itemlogistics?host=/run/postgresql&port=5433&user=stock`.

**Settings > Database** shows which database is in use: its name and where it is, never the account or the password. With PostgreSQL there is no
"Download Backup" and no "Restore from Backup". The page says instead that the backup is made on the database server, and that
certificates and keys need one of their own.

## Messages

The commands print them. For the app itself, `sudo journalctl -u itemlogistics -n 50` shows them.

| Message | What to do |
|---|---|
| `nothing answers there` | PostgreSQL does not run, or the address or port is wrong. |
| `it does not answer` | A firewall drops the packets, or the [rules without internet](#without-internet) do. |
| `it has no such database` | The name in the address is wrong, or step 3 is missing. |
| `it wants a password, and ITEMLOGISTICS_DATABASE_PASSWORD is not set` | Add the password to `database.env`. |
| `it does not take this account with this password` | The password or the account is wrong. |
| `it does not let this account in from here (pg_hba.conf)` | The line in `pg_hba.conf` is missing or has another address. On the same computer: step 3 is missing, or the account has another name than `itemlogistics`. |
| `its certificate is not trusted` | The [certificate authority](#tls) is not known on this server. |
| `its certificate is for another name` | The certificate must have the name that is in the address. |
| `the name of the computer cannot be looked up` | Use the address of the computer, or a line in `/etc/hosts`. |
| `the encoding of the database is` | Make the database again with the line of step 3. |
| `make it the owner of the database` | Another account made the database: `ALTER DATABASE itemlogistics OWNER TO itemlogistics;` |
| `the database is not empty` | `move` and `put-back` never overwrite anything. Make a new one. |
| `a server or another program has the file open` | Stop the app first. |
| `the file has values that PostgreSQL cannot keep as they are` | Somebody changed the file with another program. The message names table, row and column. Correct them, or stay with SQLite. |
| `the data is still in` | An address is set, but the data was not moved. [Move it](#move-from-sqlite-to-postgresql), or take the address out. |
| `the data was moved to` | `database.env` is missing or names another database. |
| `the data of this server was in` | The database is empty or another one. Correct the address, or put the data back. |
| `the rules for a server without internet keep the app from its database` | The installer says it. Add the [rule for the database](#without-internet). |
| `another ItemLogistics server uses` | Two servers have the same address. Only one may run. |

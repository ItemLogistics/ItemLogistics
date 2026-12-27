# HTTPS mit der eigenen lokalen CA des Servers

Ein Server ohne Internet bekommt kein Zertifikat von Let's Encrypt. Deshalb bringt ItemLogistics eine kleine eigene
Zertifizierungsstelle (CA) mit: `itemlogistics-cert` legt die CA einmal an, stellt das Serverzertifikat aus, schaltet
es in die App, erneuert es nachts, wenn es fällig ist, und exportiert das CA-Zertifikat für die Geräte. Stattdessen
lässt sich auch ein Firmenzertifikat importieren. Jeder Befehl läuft als root. Die englische Fassung
[https-local-ca.md](https-local-ca.md) beschreibt zusätzlich die Zertifikatsprofile Byte für Byte, das `.pfx`-Format
und die Tests; der Aufbau steht in [offline-updates.md](offline-updates.md), Abschnitt 7.

Die Befehle, der Wechsel und die Erneuerung sind mit echtem systemd in Containern getestet
([linux-tests.md](linux-tests.md)). Die Schritte für Telefone und Computer am Ende folgen den Beschreibungen der Hersteller und
wurden nicht auf jedem Gerät ausprobiert; je nach Version heißen die Menüs anders.

## Schnellstart

Bei einer Erstinstallation am Terminal fragt `install.sh` nach dem ersten Start der App: „Set up HTTPS with a local CA
now? [y/N]“. Ohne Terminal geschieht das nur mit `--https-local` (und `--domain <Suffix>` für die Namen der CA, siehe
`init`). In beiden Fällen laufen `init` (falls noch keine CA besteht), `issue` und `use`, aber nie, wenn schon eine
`https.pfx` besteht: Eine Aktualisierung oder ein zweiter Lauf mit `--https-local` behält das ausgelieferte (womöglich
importierte) Zertifikat. Von Hand dasselbe:

```bash
sudo itemlogistics-cert init --domain lager.example     # die CA, einmal; schaltet die nächtliche Erneuerung ein
sudo itemlogistics-cert issue                           # Serverzertifikat für die Namen und Adressen dieses Servers
sudo itemlogistics-cert use                             # in die App: HTTPS auf 443 (80 leitet um, HTTP auf 5050)
sudo itemlogistics-cert export-ca /media/usb            # ca.crt für die Geräte (Ende dieser Seite)
```

Danach die CA auf jedes Gerät bringen, am einfachsten mit dem QR-Code unter Einstellungen > Zertifikate, und `https://<Servername>` öffnen. `use` startet die App neu (einige Sekunden
nicht erreichbar).

## Befehle

```bash
sudo itemlogistics-cert init [--site <Name>] [--domain <Suffix oder Kurzname>]... [--constraints-not-critical]
sudo itemlogistics-cert init --from <ca.p12>
sudo itemlogistics-cert issue [--dns <Name>]... [--ip <Adresse>]... [--days <30-825>]
sudo itemlogistics-cert use [<Seriennummer>] [--port <HTTPS-Port>]
sudo itemlogistics-cert import <Datei.pfx | cert.pem key.pem [chain.pem]> [--ca] [--port <HTTPS-Port>]
sudo itemlogistics-cert renew-if-due
sudo itemlogistics-cert rollover [--site <Name>] [--domain <Suffix>]... [--constraints-not-critical]
sudo itemlogistics-cert rollover --activate [--dns <Name>]... [--ip <Adresse>]... [--port <HTTPS-Port>]
sudo itemlogistics-cert names [--remove <Name>]
sudo itemlogistics-cert status
sudo itemlogistics-cert export-ca <Ordner>
sudo itemlogistics-cert export --with-key <Ordner>
```

Exit-Codes: 0 erledigt, 1 abgelehnt oder fehlgeschlagen (eine Zeile auf stderr nennt den Grund), 2 falscher Aufruf.
Eine Ablehnung ändert nichts; ein fehlgeschlagener Wechsel meldet, wie der Rückweg verlief. Die Meldungen des Werkzeugs
sind englisch.

- **`init`** legt die CA einmal an und schaltet `itemlogistics-cert-renew.timer` ein. `--site` (Vorgabe: der kurze
  Hostname) kommt in den Namen der CA. `--domain` (mehrfach oder mit Komma) nennt die DNS-Suffixe, für die die CA
  ausstellen darf, etwa `lager.example`; ein einzelnes Label wie `inventar` erlaubt diesen Kurznamen und Namen darunter.
  Der kurze Hostname kommt immer dazu. Ohne `--domain` gilt die Domain des vollen Hostnamens. Die eigene Domain des
  Standorts verwenden, nie ein öffentliches Suffix wie `com`: diese Namen begrenzen, was ein gestohlener CA-Schlüssel
  anrichten kann. Ein zweites `init` wird abgelehnt; eine neue CA entsteht mit `rollover`.
- **`init --from <ca.p12>`** stellt eine CA wieder her, die `export --with-key` geschrieben hat (Serverumzug, unten).
  Die Passphrase wird am Terminal abgefragt. Abgelehnt, wenn schon eine CA besteht.
- **`issue`** erzeugt einen neuen Schlüssel und ein Serverzertifikat. Ohne `--dns` und `--ip` nimmt es den kurzen und
  den vollen Hostnamen und jede private Adresse des Servers (ohne Loopback und Container- oder VM-Brücken). Namen
  außerhalb der CA, öffentliche Adressen, Platzhalter (`*`) und `--days` außerhalb 30 bis 825 werden abgelehnt. Die
  Dateien liegen danach in `ca/issued/<Seriennummer>/`; die App nutzt sie erst nach `use`.
  Alle DNS-Namen des Zertifikats sind damit freigegeben (siehe [unten](#die-freigegebenen-namen)).
- **`use [<Seriennummer>]`** schaltet ein ausgestelltes Zertifikat (Vorgabe: das letzte) in die App, siehe „Der
  Wechsel“. `--port` setzt den HTTPS-Port (nicht 80 oder 5050); ohne ihn bleibt die Einstellung der App, sonst 443.
  Mit Seriennummer werden die Namen dieses Zertifikats freigegeben, auch ein inzwischen entfernter.
- **`import`** schaltet ein Firmenzertifikat auf dieselbe Weise ein: eine `.pfx` (ihr Passwort wird am Terminal
  abgefragt; `.pfx`-Dateien alter Werkzeuge mit RC2 oder RC4 vorher mit `openssl pkcs12 -legacy` nach PEM wandeln)
  oder PEM-Dateien (ein verschlüsselter Schlüssel fragt nach seiner Passphrase). Vorher wird geprüft: Schlüssel passt
  zum Zertifikat, kein CA-Zertifikat, subjectAltName vorhanden, erweiterte Schlüsselverwendung serverAuth, jetzt
  gültig. Mit `--ca` wird die Wurzel-CA aus den Dateien zur `ca.crt` der App, die die App den Geräten anbietet. Ein
  importiertes Zertifikat wird nie erneuert oder überschrieben; `status` warnt 30 Tage vor dem Ende.
- **`renew-if-due`** läuft jede Nacht über den Timer (unten); von Hand einmal dasselbe.
- **`rollover`** legt die nächste CA neben der aktuellen an, **`rollover --activate`** lässt sie ausstellen (unten).
- **`names`** zeigt die freigegebenen Namen und die eigenen des Servers, **`names --remove <Name>`** nimmt einen heraus
  ([unten](#die-freigegebenen-namen)).
- **`status`** zeigt die CA (und eine wartende neue), das zuletzt ausgestellte und das von der App ausgelieferte
  Zertifikat. Warnungen auf stderr: weniger als zwei Jahre Laufzeit der CA („plan the CA change“) oder weniger als
  90 Tage; weniger als 30 Tage für das ausgelieferte Zertifikat (nicht, solange es nach den Einstellungen unbenutzt
  ist, siehe unten); eine fehlgeschlagene Erneuerung; eine Serveruhr vor dem Start der CA oder mehr als eine Stunde hinter dem letzten Lauf. Dieselben Zeilen zeigt
  `itemlogistics-update status` (`https:` und `WARNING:`), und `status.json` enthält sie unter `certificates`. Beide
  Statusbefehle geben nur aus; `status.json` schreiben unter der Aktualisierungssperre jeder Aktualisierungslauf sowie
  `init`, `issue`, `use`, `import`, `renew-if-due`, `rollover` und `names --remove` (`init` nur, wenn die Sperre frei ist), damit kein Zertifikatsbefehl das Ergebnis einer Aktualisierung
  überschreibt.
- **`export-ca <Ordner>`** schreibt `ca.crt`, `ca.pem` und `ca-fingerprint.txt` (SHA-256-Fingerabdruck) in den Ordner,
  etwa einen USB-Stick; wartet eine neue CA, auch `ca-new.crt` und `ca-new.pem`. Nie ein Schlüssel, nie überschreiben.
- **`export --with-key <Ordner>`** schreibt `itemlogistics-ca-<n>.p12`: die ausstellende CA mit ihrem privaten
  Schlüssel, für einen Umzug oder einen Tresor. Die Passphrase wird zweimal am Terminal abgefragt (nie aus Argumenten
  oder Umgebung) und braucht mindestens 12 Zeichen; ohne Terminal wird der Befehl abgelehnt.

## Der Wechsel (`use`, `import`, Erneuerung, `rollover --activate`)

1. Zuerst die Prüfungen, noch ohne Änderung: keine Aktualisierung läuft oder ist offen; die Datenbank der App besteht
   (die App lief einmal; PostgreSQL wird nach den Einstellungen gefragt); die App läuft nicht hinter einem Reverse-Proxy (`ITEMLOGISTICS_PROXY_PORT` in der
   Unit: dort ist HTTPS Sache des Proxys); `https.pfx` und `ca.crt` im Datenordner sind keine symbolischen Links (sie werden nie verfolgt, sondern abgelehnt).
2. Die App hält an. Die bisherige `https.pfx` bleibt als `https.pfx.prev`; die neue `https.pfx` und `ca.crt` werden
   unter einem temporären Namen geschrieben, dem Dienstbenutzer übergeben, gesichert und umbenannt.
3. `server.mjs https use-local` setzt als Dienstbenutzer `itemlogistics` (nie als root) die Einstellungen der App:
   HTTPS an, Modus manuell, kein Zertifikatspasswort, der Port. Vor dem Speichern nennt der Befehl für den Rückweg die bisherigen.
   Steht in `/etc/itemlogistics/database.env` die Adresse einer PostgreSQL-Datenbank, startet `systemd-run` denselben Befehl in einer
   eigenen Unit: systemd gibt ihm Adresse und Passwort aus dieser Datei, beides steht also in keiner Befehlszeile, und die Grenzen der
   Unit der nächtlichen Erneuerung, die nur diesen Computer erreicht, gelten für ihn nicht. Eine `inventory.db` im Datenordner bleibt
   unbeachtet. Ist die Datenbank nicht erreichbar, bleibt das alte Zertifikat, und die nächste Nacht versucht es wieder.
4. Die App startet; eine TLS-Verbindung zu `127.0.0.1:<Port>` muss das neue Zertifikat bekommen (SHA-256 verglichen).

Scheitert Schritt 2, 3 oder 4, folgt der Rückweg für das, was sich geändert hat, Schritt für Schritt, sodass ein
gescheiterter Schritt (eine volle Platte) die übrigen nicht verhindert: anhalten, alte `https.pfx` und `ca.crt` zurück,
alte Einstellungen zurück, starten, auf `/health` warten. Die Einstellungen kommen auch dann zurück, wenn `use-local` mittendrin
beendet wurde und niemand weiß, ob es schon gespeichert hatte. Ist PostgreSQL dann nicht erreichbar, wird es bis zu 2 Minuten lang
wieder versucht; danach sagt die Meldung, dass das Passwort des alten Zertifikats fehlen kann. Die Meldung nennt den Fehler, ob der Rückweg gelang, und
`https.pfx.prev`, wenn es geschrieben wurde. Ist die Antwort von `use-local` nicht lesbar, sind die alten Einstellungen
unbekannt: Die Dateien kommen zurück, die App bleibt angehalten, und die Meldung sagt das.

Nicht abgedeckt: ein Stromausfall mitten im Wechsel. Beim nächsten Start findet die App womöglich die neue
`https.pfx` mit den alten Einstellungen; ist dort HTTPS mit Passwort an (eine `.pfx` von der Einstellungsseite), lädt
sie die neue nicht und startet nicht. Dann `use` erneut ausführen oder `https.pfx.prev` als `https.pfx` zurücklegen.
Für eine Anfrage aus dem Browser (unten) gilt das nicht: Das Zertifikat davor und das danach stammen beide von der lokalen
CA und haben kein Passwort, die Einstellungen bleiben gleich, und die App startet mit jeder der beiden Dateien.

## Die freigegebenen Namen

`ca/names.json` ist die eigene Liste von root mit den DNS-Namen, die jemand am Terminal freigegeben hat, höchstens 200. Nur
am Terminal kommen Namen dazu: mit `issue` alle Namen des neuen Zertifikats, mit `use <Seriennummer>` die jenes Zertifikats,
mit `rollover --activate` die mit `--dns` genannten. Namen, die ein Befehl dem ausgelieferten Zertifikat entnimmt, kommen
nie dazu: `https.pfx` liegt im Datenordner, der der App gehört. Die eigenen Namen des Servers (kurz und voll) brauchen
keine Freigabe. Adressen stehen nicht in der Liste: Sie werden mit denen des Servers verglichen.

- Die Erneuerung und `rollover --activate` ohne `--dns` und `--ip` übernehmen die Namen des ausgelieferten Zertifikats,
  lassen aber einen DNS-Namen weg, der weder freigegeben noch ein eigener des Servers ist, und eine Adresse, die weder der
  Server jetzt hat noch das Zertifikat, das dieses Werkzeug zuletzt in Betrieb genommen hat (die eines Routers vor dem
  Server, mit `issue --ip` angegeben, bleibt so erhalten). Die Ausgabe nennt, was wegfällt, höchstens zehn in eigenen
  Zeilen. Bleibt kein Name und keine Adresse, wird nichts ausgestellt: eine gescheiterte Erneuerung, vor der `status` warnt.
- `sudo itemlogistics-cert names --remove <Name>` nimmt einen Namen zurück. Das ausgelieferte Zertifikat behält ihn, bis
  ein neues ausgestellt ist (`issue`, dann `use`, oder die nächste Erneuerung).
- Eine beschädigte Liste hält `issue`, `use <Seriennummer>` und eine Erneuerung an, bevor sie etwas ändern. Dann
  `names.json` aus einem Sicherungssatz zurücklegen oder löschen: Sie entsteht neu aus den Zertifikaten in `issued/`, die
  eine CA dieses Servers ausgestellt hat und die nicht abgelaufen sind, und aus dem zuletzt ausgestellten. Herausgenommene Namen kommen so zurück, solange ein solches Zertifikat nicht abgelaufen ist; mit `names` nachsehen
  und sie erneut herausnehmen.

## Namen aus dem Browser

Die App kann root um ein Zertifikat mit anderen Namen bitten: über den Eingang, wie bei einer Aktualisierung
([updating.md](updating.md#from-the-browser)). Eine solche Anfrage enthält DNS-Namen und Adressen, zusammen 1 bis 20, und
sonst nichts. Root prüft sie mit gehaltener Sperre; die erste Prüfung, die scheitert, ist der Grund in der Antwort
(`web.json`):

| Grund | Was gelten muss |
|---|---|
| `request` | die Form, DNS-Namen ohne Platzhalter, Adressen ohne Präfix und Zone |
| `no-ca` | es gibt eine lokale CA, und das ausgelieferte Zertifikat stammt von ihr |
| `settings` | HTTPS ist mit eigenem Zertifikat eingeschaltet (nicht Let's Encrypt), und kein Proxy übernimmt es |
| `address` | der Server hat jede Adresse jetzt, in einem privaten Bereich |
| `name` | jeder DNS-Name ist ein eigener des Servers oder [freigegeben](#die-freigegebenen-namen), und alle liegen in den Grenzen der CA |
| `same` | die Namen sind andere als im ausgelieferten Zertifikat, oder die letzte Erneuerung ist gescheitert, oder es bleiben weniger als 60 Tage |
| `ca-end` | die CA gilt noch mehr als 30 Tage |

Dann stellt root ein Zertifikat für 397 Tage aus und schaltet es sofort ein; die App startet neu. Liefert sie das neue
Zertifikat nicht aus, geht root von selbst zurück. Läuft nach dem Anhalten noch ein Programm des Dienstbenutzers, fasst
root keine Datei an (`process`). Ein neuer DNS-Name wird einmal am Terminal ausgestellt (`issue --dns <Name>`); danach lässt
er sich anfragen, bis zu `names --remove`. Eine Adresse, die der Server nicht selbst hat, etwa die eines Routers davor,
lässt sich nicht anfragen: Dieses Zertifikat am Terminal ausstellen.

- Nie auf diesem Weg: eine CA oder ein Zertifikat erzeugen, wechseln, importieren oder exportieren, `use` mit Seriennummer,
  die Tage, der Port und die Freigaben.
- Nach jedem solchen Lauf wartet die nächste Anfrage, zuerst eine Minute, nach Fehlschlägen bis zu einer Stunde; dann kommen
  die Erneuerung und die Befehle am Terminal an die Reihe. Die nächtliche Erneuerung wartet auf das Ende eines Laufs.
  `sudo itemlogistics-update web off` schaltet Anfragen aus, auch die für Zertifikate.
- Der Ordner eines solchen Zertifikats in `issued/` hat eine leere Datei `web`. `use <Seriennummer>` schaltet es ein, ohne
  seine Namen freizugeben. Die 10 neuesten bleiben, dazu das ausgelieferte, das zuletzt ausgestellte und das zuletzt in
  Betrieb genommene; was am Terminal ausgestellt wurde, bleibt immer.
- Die App wählt aus der Liste in `status.json` ([unten](#was-die-app-erfährt)). Wird eine Anfrage abgelehnt und stimmt diese
  Liste nicht mehr, etwa nach einem Wechsel der Adresse, schreibt root sie neu. Ebenso nach einem abgebrochenen Lauf, mit dem
  Zertifikat, das dann an seinem Platz liegt.
- **In der App:** Ein Admin wählt unter Einstellungen > Zertifikate aus, über HTTPS oder in einem Browser auf dem Server selbst;
  auf einer von einem Anbieter betriebenen Seite nur der erste Admin. Das Formular zeigt die Namen dieser Liste und hat kein
  Textfeld. `POST /api/certificates/names` (`{dns, ips}`) lehnt alles andere ab, bevor root gefragt wird, ebenso während einer
  Aktualisierung, einer Wiederherstellung oder einer anderen Anfrage. Der Stand kommt aus `GET /api/updates/status`. Wer was
  angefragt hat, steht im Änderungsnachweis. Fehlt die Adresse der Seite im neuen Zertifikat, lehnt der Browser den Server nach dem
  Neustart ab: Die Rückfrage weist darauf hin, und die Links zu den neuen Adressen stehen auf der Seite, bevor der Server weg ist.
- Welcher Updater solche Anfragen annimmt, steht in seiner `system/web-requests` (`cert`). Mit einem älteren zeigt die Seite die
  Befehle.

## Was die App erfährt

`certificates` in `/var/lib/itemlogistics-update/status.json` (für alle lesbar) enthält den Zeitpunkt der Prüfung
(`checked`), die Zeilen von `status` (`served`, `warnings`) und `details` für die App: das ausgelieferte Zertifikat
(`issuer` ist `local` oder `other`, ohne Zertifikat null; `fingerprint`, `notAfter` und je höchstens 100 `dns` und `ips`),
die ausstellende CA (`ca`), eine wartende mit ihrem Zertifikat (`next`), die freigegebenen und eigenen Namen und die
Adressen, für die die CA ausstellen darf (`names`), und je Warnung ein Kürzel (`codes`: `clock`, `ca-ended`, `ca-due`,
`ca-soon`, `leaf-ended`, `leaf-soon`, `renew-failed`). Nie ein Schlüssel oder ein Pfad. Die nächtliche Erneuerung bringt
alles auf den neuesten Stand, eine abgelehnte [Anfrage](#namen-aus-dem-browser) auch.

Die App liest das bei jeder Anfrage und sagt in Worten, was die Kürzel bedeuten: auf dem Reiter Zertifikate und für Admins auf der
Übersicht, dort ohne `ca-soon`, das Zeit hat. Dieser Hinweis lässt sich nicht schließen: Er verschwindet mit seiner Ursache. Die Tage des
Zertifikats zählt die App selbst (unter 30), auch ohne Updater und bei einem Firmenzertifikat. Ohne HTTPS, hinter einem Proxy und
mit Let's Encrypt sagt sie nichts.

## Erneuerung

`itemlogistics-cert-renew.timer` startet `itemlogistics-cert-renew.service` jede Nacht um 02:30 plus bis zu 90 Minuten
Zufall; `Persistent=true` holt eine verpasste Nacht nach (dann womöglich am Tag). `init` schaltet den Timer ein;
`install.sh` und die Aktualisierung installieren beide Units, schalten den Timer aber nie ohne CA ein. Der Dienst:

- wartet höchstens 10 Minuten auf das Ende einer Anfrage aus dem Browser; überspringt (Exit 0), solange dann noch
  eine Aktualisierung läuft oder eine offen ist; die nächste Nacht versucht es wieder;
- erneuert nur ein ausgeliefertes Zertifikat, das die lokale CA ausgestellt hat; ein importiertes wird nur beobachtet;
- erneuert, wenn weniger als 60 Tage bleiben: neues Zertifikat mit denselben Namen und Adressen (soweit [erlaubt](#die-freigegebenen-namen)) für 397 Tage, dann der Wechsel. Die
  App startet also etwa alle 11 Monate einmal neu, nachts;
- hält sich an die Einstellungen der App: Ist HTTPS dort aus oder auf Let's Encrypt gestellt, ändert er nichts, Exit 0
  („nothing to renew: HTTPS is off in the settings“). Er fragt nur, wenn eine Erneuerung fällig ist, und bevor er etwas
  ausstellt, mit `server.mjs https status --data <Daten>` (eine JSON-Zeile: an oder aus, Modus, Port, nie das Passwort).
  Weil die App dabei läuft, läuft der Befehl als Dienstbenutzer in einer eigenen Unit (`systemd-run --wait`) mit den
  Regeln der Unit der App, ohne Capabilities, mit leerer Umgebung und ganz ohne Netzwerk; kein Prozess davon ist
  übrig, wenn die Erneuerung weitergeht. Mit PostgreSQL hat er Adresse, Passwort und Netzwerk. `systemd-run` braucht den Systembus (Paket `dbus`, das Debian und Ubuntu mit
  systemd installieren). Einstellungen, die sich nicht lesen lassen (eine gesperrte Datenbank), sind eine gescheiterte Erneuerung;
- solange er HTTPS jede Nacht aus oder auf Let's Encrypt vorfindet, warnt `status` nicht vor dem Ende des unbenutzten
  Zertifikats und schreibt „not in use“ dazu. Nach drei Tagen ohne eine solche Nacht ist die Warnung wieder da. Benutzt
  HTTPS das Zertifikat wieder, erneuert es die nächste Nacht oder sofort `sudo itemlogistics-cert renew-if-due`;
- erneuert nicht, wenn das ausgelieferte Zertifikat schon mit der CA endet (ein Zertifikat gilt nie länger als seine
  CA; ein neues würde die App nur jede Nacht neu starten): vermerkt „the CA ends on <Datum>: renewal cannot extend the
  certificate“, womit `status` warnt, Exit 0. Abhilfe: `rollover`, dann `rollover --activate`;
- vermerkt einen Fehler in `ca/state.json` und versucht es in der nächsten Nacht wieder; `status` warnt damit, bis der
  Fehler vorbei ist: nach einer Erneuerung, einem `use`, `import` oder `rollover --activate`, die gelungen sind, oder
  sobald nachts nichts zu erneuern ist.

Der Dienst darf eine Stunde laufen (bis zu 10 Minuten Warten auf eine Anfrage aus dem Browser; der Start der App
und auf dem Rückweg die Prüfung von `/health` dauern je bis zu 15). Prüfen: `systemctl list-timers itemlogistics-cert-renew.timer` und `journalctl -u itemlogistics-cert-renew`.

## CA-Wechsel (Rollover)

Eine CA gilt 10 Jahre; `status` warnt zwei Jahre vor dem Ende. `rollover` legt CA 2 in `ca/ca-2/` an und ändert sonst
nichts: CA 1 stellt weiter aus, die App behält ihr Zertifikat. Der Reiter Zertifikate zeigt nun CA 2 mit eigenem QR-Code,
`http://<Server>/ca-new.crt`; auch `export-ca` schreibt diese Datei. Sie auf jedes Gerät bringen, neben die aktuelle CA. Danach stellt `rollover --activate` ein Zertifikat von CA 2 aus
(dieselben Namen und Adressen, soweit [erlaubt](#die-freigegebenen-namen), sofern nicht `--dns`/`--ip` angegeben), schaltet es ein und lässt ab dann CA 2 ausstellen. Geräte
ohne CA 2 warnen ab diesem Moment. Das Zertifikat von CA 1 erst von den Geräten entfernen, wenn alles läuft.

## Serverumzug, CA wiederherstellen

1. Auf dem alten Server: `sudo itemlogistics-cert export --with-key /media/usb` (Passphrase zweimal, mindestens
   12 Zeichen; Stick und Passphrase getrennt aufbewahren). Die Daten ziehen wie in
   [operation.md](operation.md#backup-in-the-browser) um („Sicherung herunterladen“, „Aus Sicherung wiederherstellen“).
2. Auf dem neuen Server nach `install.sh` (ohne HTTPS): `sudo itemlogistics-cert init --from
   /media/usb/itemlogistics-ca-1.p12`, dann `issue` (für die Namen des neuen Servers) und `use`. Die Geräte behalten
   ihre CA.
3. Die `.p12` danach löschen oder weggeschlossen aufbewahren: sie enthält den CA-Schlüssel.

Eine falsche Passphrase wird abgelehnt und schreibt nichts. Ohne die `.p12` braucht der neue Server eine neue CA und
jedes Gerät die neue `ca.crt`.

## Sperren und install.sh

Die ändernden Befehle (`init`, `issue`, `use`, `import`, `renew-if-due`, `rollover`, `names --remove`) lehnen ab, solange
`itemlogistics-update` läuft oder eine Aktualisierung offen ist (zuerst `itemlogistics-update resume`). Alle außer
`init` halten dabei die Sperre der Aktualisierung und lehnen auch ab, solange `install.sh` läuft, außer `install.sh`
hat sie selbst aufgerufen: So richtet `install.sh` am Ende HTTPS ein. `names`, `status`, `export-ca` und `export --with-key`
lesen nur.

## Dateien und Sicherungen

`/var/lib/itemlogistics-update/ca/` (root, 0700): `ca.key`, `ca.crt`, `ca.pem`, `ca.json` der CA 1, `state.json`,
`names.json` (die freigegebenen Namen), `ca-<n>/` für CA n eines Rollovers, `issued/<Seriennummer>/` je Zertifikat (mit `web`, wenn es im
Browser angefragt wurde). Im
Datenordner `/var/lib/itemlogistics`: `https.pfx` (was die App ausliefert), `https.pfx.prev` (das vorige) und `ca.crt`
(die CA, die die App den Geräten anbietet).

`ca/` und der Datenordner gehören zu jedem Sicherungssatz einer Aktualisierung; ein Rollback bringt sie mit der
Datenbank zurück, die App liefert dann das Zertifikat jenes Zeitpunkts aus. Danach angelegte Dateien bleiben. Ein
verlorener CA-Schlüssel bedeutet eine neue CA auf jedem Gerät (eine Kopie mit `export --with-key` verhindert das).

## Die CA in der App

Solange die App ein Zertifikat dieser CA ausliefert (oder ein importiertes, dessen Wurzel-CA mit `--ca` kam), gibt sie die CA
jedem ohne Anmeldung: `http://<Server>/ca.crt` (DER, der Typ, den ein Telefon installiert) und `/ca.pem`, auf Port 80, auf 5050
und über HTTPS. Für ein neues Gerät ist Port 80 der richtige: Über HTTPS würde es warnen, und 5050 ist womöglich gesperrt.
Alles andere auf Port 80 führt weiter zu HTTPS. Unter Einstellungen > Zertifikate sieht ein Admin das verwendete Zertifikat
mit Namen und Ablauf, den Fingerabdruck der CA, den QR-Code dieser Adresse und die Schritte für jede Art von Gerät. Solange eine
neue CA wartet, ist `/ca-new.crt` ihr Zertifikat, auf demselben Weg.

Die Datei ist `ca.crt` im Datenordner. Die Antwort ist 404, wenn sie fehlt, eine Verknüpfung, größer als 64 KB oder kein
CA-Zertifikat ist, wenn HTTPS aus ist, Let's Encrypt nutzt oder beim Proxy liegt, und wenn die CA das verwendete Zertifikat
nicht ausgestellt hat. Nur das Zertifikat selbst verlässt die Datei, und die App ändert oder löscht sie nie.

**Der erste Abruf ist unverschlüsselt:** Jemand im Netzwerk könnte dem Gerät eine andere CA geben. Deshalb den Fingerabdruck auf
dem Gerät mit dem auf der Seite vergleichen, geöffnet auf einem Computer, der dem Server schon vertraut, oder mit
`ca-fingerprint.txt`.

## Die CA auf die Geräte bringen

Die CA kommt aus der App (oben) oder auf einem USB-Stick (`export-ca`). Den Fingerabdruck der Seite oder aus
`ca-fingerprint.txt` mit der Anzeige des Geräts vergleichen, oder mit `certutil -hashfile ca.crt SHA256` (Windows),
`shasum -a 256 ca.crt` (macOS) oder `sha256sum ca.crt` (Linux).

- **iPhone, iPad:** Den QR-Code mit der Kamera scannen und die Adresse in Safari öffnen, oder `ca.crt` aufs Gerät bringen
  (Dateien vom USB-Stick, AirDrop oder Mail) und öffnen: „Profil geladen“. Einstellungen > Allgemein > VPN und Geräteverwaltung > das Profil > Installieren. Dann Einstellungen >
  Allgemein > Info > Zertifikatsvertrauenseinstellungen > volles Vertrauen für „ItemLogistics local CA ...“
  einschalten. Ohne diesen zweiten Schritt warnt Safari weiter.
- **Android:** Einstellungen > Sicherheit > Weitere Sicherheitseinstellungen > Verschlüsselung und Anmeldedaten >
  Zertifikat installieren > CA-Zertifikat > `ca.crt` wählen. Eventuell ist eine Displaysperre nötig; danach erscheint
  „Netzwerk wird eventuell überwacht“. Chrome und daraus installierte Apps (PWA) nutzen es; Firefox für Android
  braucht seine Option für Zertifikate von Drittanbietern.
- **Windows:** Doppelklick auf `ca.crt` > Zertifikat installieren > Lokaler Computer > Alle Zertifikate in folgendem
  Speicher speichern > Vertrauenswürdige Stammzertifizierungsstellen. Oder als Administrator:
  `certutil -addstore -f Root ca.crt`. Edge und Chrome nutzen es, Firefox über seine Einstellung für Unternehmens-CAs.
- **macOS:** Doppelklick auf `ca.crt` (Schlüsselbundverwaltung, Schlüsselbund System), öffnen, Vertrauen > Bei
  Verwendung dieses Zertifikats: Immer vertrauen.
- **Linux:** Chrome und Chromium: Einstellungen > Datenschutz und Sicherheit > Sicherheit > Zertifikate verwalten >
  Zertifizierungsstellen > `ca.crt` importieren. Firefox hat einen eigenen Speicher (Einstellungen > Datenschutz &
  Sicherheit > Zertifikate). Für das System unter Debian/Ubuntu: `ca.pem` nach
  `/usr/local/share/ca-certificates/itemlogistics-ca.crt` kopieren und `sudo update-ca-certificates` ausführen.

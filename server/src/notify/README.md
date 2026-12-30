# Mail (`src/notify`, #12 and #13)

The queue that sends the mails, with its ticks, turns, attempts and log lines, is described in
[`server/README.md`](../../README.md) ("Notifications"). This file is about what is special to mail.

## The mail server (#12)

Mail goes over SMTP (`adapters/mail/smtp.ts`: nodemailer's connection and composer). The certificate is always checked
against the typed name, a chosen STARTTLS is required, "none" has no login, and the proxy variables do not apply. A 4xx
answer retries the row, a 5xx fails it; a refused login or sender pauses the target; an error before the login is done
is an outage of the target, one after it uses an attempt (`stalled`). `LastResult` is the code of `smtp.ts`;
`../modules/email/mail-errors.ts` makes the sentence for the Settings page from it.

The routes of the card "Email Delivery", `/api/mail/settings` and `/api/mail/test` (`../modules/email/mail-routes.ts`), are for an Admin
(hosted: the first) and 404 while the module is off; no answer holds the password, and another server name needs it
again. A test mail has 12 s; one that got through, or a save, opens the target.

## The plan: mails about events and the summary (#13)

`mail-plan.ts` turns rows of `Notifications` and the clock into ordinary deliveries of the channel `mail`, on a timer of
5 s of its own (it scales with the sender's second in tests). An idle tick only reads.

- **Events:** once the first notification above the mark is a minute old, everything up to now becomes one mail per
  recipient (`mail-lines.ts` makes the lines, `mail-text.ts` the mail), and the mark moves in the same transaction. 20
  checkouts in a minute are one mail of 20 lines, and a crash sends nothing twice.
- **Summary:** due at 07:00, daily or on Mondays, in the zone of `general.timezone` (`mail-summary.ts`): low stock,
  maintenance due within 14 days, items that expire within 30, and, while their module is on, software and licences with an
  end that is near or past or a check whose day has come (`software-lines.ts`, #459). Nothing to report, no mail. Switching
  it on does not send the slot that has passed.
- **Software and licences** (`due-plan.ts`, #459): the third step of the tick, for ntfy and webhooks too. From 07:00, once a day, the rows of
  `softwareDue` that say something else than when they were last told become one notice `software`, one mail per recipient and one event
  `software.due` for each row. An end is told when it comes near and once it is past, a check once. The first time nothing is sent: what is due
  already counts as told. A row whose messages reached nobody is told again the next morning, and while there is nobody to tell nothing counts as
  told. Whoever has the summary of that morning gets no second mail about the rows in its list; what it only
  counts, or was entered after it, comes in the mail.
- **Recipients** (`mail-options.ts`, `mail-people.ts`): the active users of the ticked roles with an address, without
  those who switched the event off, and the extra addresses. Each address gets one mail.
- **Text:** in the language of whoever saved the card last.

| `NodeState` key | Content |
|---|---|
| `mail.planned-to` | the newest `Notifications.Id` that is planned; without it (the first start) it is set to the newest row, so nothing old is mailed |
| `mail.low-stock` | the items reported as low, so that each is reported once until it is no longer low |
| `mail.summary-day` | the mode and the date of the last slot handled (`daily 2026-12-22`), or `off` |
| `software.day` | the last slot whose software was worked out (`daily 2026-12-22`); without it the next one is the next 07:00. A restore removes it, like the one above |
| `software.told` | what was told of which entry, and the notifications that say it until it is known whether one arrived. A restore keeps it. Both are there only while the module is on |

| Log line | When |
|---|---|
| `mail-plan-failed` (error) | a tick failed; it is tried again at the next one. The same error is logged again after a minute at the earliest |
| `mail-bad-row` (warn) | the `id` of a notification that cannot be read; it is passed over |

## Settings and switches (#13)

The settings are rows of `AppSettings`: `email.roles`, `email.recipients`, `email.notify.<event>`, `email.summary.mode`,
`email.language`, and `email.off.<user id>` with what a person switched off.

- `/api/mail/notify` (GET, POST) and `POST /api/mail/summary` (`mail-notify-routes.ts` and `mail-notify.ts` in
  `../modules/email`) belong to the
  card "Email notifications" on the screen of the module, below the mail server: Admin only, never cached, 404 while the
  module is off. The answers count the people of a role with an address and never name one. A save writes everything or
  nothing, and removes the switches of accounts that are gone. Hosted: every admin has the card, but only the first admin
  can change the extra addresses.
- The line about the last mail leaves out failures older than 7 days: clean-up keeps failed rows for 30 days, but sent
  ones only for 7, so an old failure would look like the newest mail.
- "Send summary now" (`mail-write.ts` `summaryNow`) uses the saved settings, whatever the mode, and does not touch
  `mail.summary-day`. It works once a minute; the time is kept in memory.
- `/Account` (`../pages/account.ts`) is the page of the personal switches, for every role. The account is the one of the
  session, never one of the request.

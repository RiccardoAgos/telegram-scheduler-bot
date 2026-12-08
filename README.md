# Telegram Scheduler Bot

A personal project by **Riccardo Agostini**: a multi-user Telegram agenda with private appointments and scheduled reminders. It uses deterministic parsing, not an AI model.

**Stack:** Node.js, Telegraf, Luxon, node-cron and a local JSON store.

## Features

- Separate appointments, IDs and reminders for each user in a private chat.
- Date/time validation and overlap detection within each user's agenda.
- Today's agenda at 09:00, tomorrow's agenda at 23:00, and cleanup of past dates at 00:05 in the configured timezone.
- Atomic file writes and backup-based migration from the earlier single-user format.

| Command | Action |
| --- | --- |
| `/start`, `/info` | Help and examples. |
| `/oggi` | Today's appointments. |
| `/settimana` | The next seven days. |
| `/prossimi` | Upcoming appointments, up to ten dates. |
| `/cancella ID` | Deletes an appointment from your own agenda. |

Add an appointment with a message, using the Italian date format:

```text
Visita 13:00 14:00 17/01/2027
Allenamento 18:00 19:30 12 aprile 2027
Telefonata 10:00 17/01
```

Put the date last. The end time is optional and defaults to one hour later; appointments must start and end on the same day. Without a year, the next valid occurrence is used. Explicit past dates are rejected.

## Run locally

Requirements: Node.js 20+ and a Telegram bot token from BotFather.

```bash
npm ci
cp .env.example .env
```

Set `BOT_TOKEN` and optionally `TZ` (default: `Europe/Rome`), then run:

```bash
npm run check
npm test
npm start
```

Do not start a local instance with a token already running elsewhere. The 11 automated functional tests use temporary files and a simulated Telegram client; they do not send real messages or read your agenda.

## Storage and deployment

Appointments are stored in `data.json` beside `index.js`, grouped by Telegram user ID. The bot only handles private chats. Run **one process with persistent storage**; this file-based approach is intended for small deployments, not multiple concurrent server instances. The server administrator can access the file; agendas are not individually encrypted. Never publish `.env`, `data.json` or its backups.

The process must be running at reminder times; missed reminders are not replayed after downtime. Reminders are only sent when that day has appointments. One unreachable recipient does not block the others.

For an existing installation, preserve `.env` and `data.json`. `MY_USER_ID` is only used to identify the owner when migrating old data, not to restrict access. A valid legacy store is backed up before conversion; an ambiguous owner, corrupt JSON or unknown format stops migration rather than clearing data. Check it before an update:

```bash
npm run check:data
```

This read-only check reports counts without displaying appointment details. `data_example.json` contains synthetic sample data.

## Related projects

[ExpenseMate - mobile app showcase](https://github.com/RiccardoAgos/expensemate) · [Telegram Event Assistant](https://github.com/RiccardoAgos/telegram-event-assistant) · [Personal website](https://riccardoagos.github.io/)

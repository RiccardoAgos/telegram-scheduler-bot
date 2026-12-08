const path = require("node:path");
const { Telegraf } = require("telegraf");
const cron = require("node-cron");
const { DateTime } = require("luxon");
const { createStore, ensureUser, allocateId } = require("./store");
const { parseEventText, minutes } = require("./parse");

function esc(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function splitHTMLLines(text) {
  const chunks = [];
  let chunk = "";
  for (const line of text.split("\n")) {
    if (line.length > 3500) throw new Error("Riga di risposta troppo lunga.");
    if (chunk && chunk.length + line.length + 1 > 3500) { chunks.push(chunk); chunk = ""; }
    chunk += (chunk ? "\n" : "") + line;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

function createSchedulerBot({ token, zone = "Europe/Rome", legacyOwnerId,
  storage = createStore(path.join(__dirname, "data.json"), { legacyOwnerId }),
  scheduler = cron, now = () => DateTime.now(), logger = console } = {}) {
  if (!token) throw new Error("Configura BOT_TOKEN nel file .env.");
  if (!DateTime.now().setZone(zone).isValid) throw new Error("Fuso orario TZ non valido.");
  storage.load();
  const bot = new Telegraf(token);
  let stopping = false;
  const today = () => now().setZone(zone).startOf("day");
  const label = date => DateTime.fromISO(date, { zone }).setLocale("it").toFormat("cccc dd/LL/yyyy");
  const dayEvents = (user, date) => user.events.filter(event => event.date === date)
    .sort((a, b) => a.start.localeCompare(b.start));
  const eventLine = event => `#${event.id}  <code>${esc(event.start)}–${esc(event.end)}</code>  <b>${esc(Array.from(event.title).slice(0, 200).join(""))}</b>`;
  const dayBlock = (date, events) => `📅 <b>${esc(label(date))}</b>\n` +
    (events.length ? events.map(eventLine).join("\n") : "<i>(nessun impegno)</i>");
  const replyHTML = async (ctx, text) => {
    for (const chunk of splitHTMLLines(text)) await ctx.reply(chunk, { parse_mode: "HTML" });
  };

  bot.use(async (ctx, next) => {
    if (!ctx.from || ctx.from.is_bot) return;
    if (ctx.chat?.type !== "private") {
      if (ctx.message?.text?.trimStart().startsWith("/")) {
        await ctx.reply("Usami nella chat privata con il bot: la tua agenda resta personale.");
      }
      return;
    }
    storage.update(data => { ensureUser(data, ctx.from.id, ctx.chat.id); });
    return next();
  });

  const help = async ctx => replyHTML(ctx,
    "📅 <b>La tua agenda personale</b>\n\n" +
    "Scrivi: <code>Visita 13:00 14:00 17/01</code>\n" +
    "Senza orario di fine, l'impegno dura un'ora.\n\n" +
    "/oggi — Agenda di oggi\n/settimana — Prossimi 7 giorni\n/prossimi — Impegni futuri\n" +
    "/cancella ID — Elimina un tuo impegno\n/info — Mostra i comandi\n\n" +
    `Promemoria alle 09:00 e alle 23:00 (${esc(zone)}).\n` +
    "Gli appuntamenti sono conservati sul server del gestore del bot.");
  bot.start(help);
  bot.command("info", help);
  bot.command("oggi", async ctx => {
    const user = storage.load().users[String(ctx.from.id)];
    const date = today().toISODate();
    await replyHTML(ctx, dayBlock(date, dayEvents(user, date)));
  });
  bot.command("settimana", async ctx => {
    const user = storage.load().users[String(ctx.from.id)];
    const start = today();
    const blocks = Array.from({ length: 7 }, (_, offset) => {
      const date = start.plus({ days: offset }).toISODate();
      return dayBlock(date, dayEvents(user, date));
    });
    await replyHTML(ctx, "🗓️ <b>Settimana</b>\n\n" + blocks.join("\n\n"));
  });
  bot.command("prossimi", async ctx => {
    const user = storage.load().users[String(ctx.from.id)];
    const future = user.events.filter(event => event.date >= today().toISODate())
      .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
    if (!future.length) return replyHTML(ctx, "⏳ <b>Nessun impegno futuro.</b>");
    const dates = [...new Set(future.map(event => event.date))].slice(0, 10);
    await replyHTML(ctx, "⏳ <b>Prossimi impegni</b>\n\n" +
      dates.map(date => dayBlock(date, dayEvents(user, date))).join("\n\n"));
  });
  bot.command("cancella", async ctx => {
    const argument = ctx.message.text.trim().split(/\s+/);
    const id = Number(argument[1]);
    if (argument.length !== 2 || !Number.isSafeInteger(id) || id <= 0) {
      return replyHTML(ctx, "Uso: <code>/cancella ID</code>\nEsempio: <code>/cancella 12</code>");
    }
    const removed = storage.update(data => {
      const user = ensureUser(data, ctx.from.id, ctx.chat.id);
      const index = user.events.findIndex(event => event.id === id);
      return index < 0 ? null : user.events.splice(index, 1)[0];
    });
    await replyHTML(ctx, removed
      ? `✅ <b>Cancellato</b>\n${eventLine(removed)}\n<i>${esc(label(removed.date))}</i>`
      : "ID non trovato nella tua agenda.");
  });
  bot.on("text", async ctx => {
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return;
    const parsed = parseEventText(text, zone, now());
    if (!parsed.ok) {
      return replyHTML(ctx, parsed.missing
        ? `Manca: <b>${esc(parsed.missing)}</b>\nEsempio: <code>${esc(parsed.hint || "Visita 13:00 14:00 17/01")}</code>`
        : `❌ ${esc(parsed.error)}`);
    }
    const { title, dateISO, start, end } = parsed.event;
    const result = storage.update(data => {
      const user = ensureUser(data, ctx.from.id, ctx.chat.id);
      const sameDay = dayEvents(user, dateISO);
      const conflicts = sameDay.filter(event => minutes(start) < minutes(event.end) && minutes(end) > minutes(event.start));
      if (conflicts.length) return { conflicts };
      const event = { id: allocateId(user), title, date: dateISO, start, end };
      user.events.push(event);
      return { event, sameDay };
    });
    if (result.conflicts) {
      return replyHTML(ctx, "❌ <b>Orario occupato</b>\n" + result.conflicts.map(eventLine).join("\n"));
    }
    const saved = `✅ <b>Impegno salvato</b>\n${eventLine(result.event)}\n<i>${esc(label(dateISO))}</i>`;
    await replyHTML(ctx, saved + (result.sameDay.length
      ? "\n\n<b>Altri impegni nello stesso giorno:</b>\n" + result.sameDay.map(eventLine).join("\n") : ""));
  });

  bot.catch(async (_error, ctx) => {
    logger.error("Operazione Telegram non completata. Nessun dettaglio personale registrato.");
    try { await ctx.reply("Non sono riuscito a completare l'operazione. Controlla /prossimi prima di riprovare."); }
    catch { logger.error("Invio del messaggio di errore non riuscito."); }
  });

  async function sendReminders(dayOffset) {
    const data = storage.load();
    const date = today().plus({ days: dayOffset }).toISODate();
    for (const user of Object.values(data.users)) {
      if (stopping) break;
      const events = dayEvents(user, date);
      if (!user.chat_id || !events.length) continue;
      try {
        const heading = dayOffset === 0 ? "🔔 <b>Impegni di oggi</b>" : "🌙 <b>Impegni di domani</b>";
        for (const chunk of splitHTMLLines(heading + "\n" + dayBlock(date, events))) {
          if (stopping) break;
          await bot.telegram.sendMessage(user.chat_id, chunk, { parse_mode: "HTML" });
        }
      } catch { logger.error("Promemoria non consegnato a un destinatario; proseguo con gli altri."); }
    }
  }

  function cleanupPastEvents() {
    const cutoff = today().toISODate();
    let removed = 0;
    storage.update(data => {
      for (const user of Object.values(data.users)) {
        const before = user.events.length;
        user.events = user.events.filter(event => event.date >= cutoff);
        removed += before - user.events.length;
      }
    });
    if (removed) logger.log(`Pulizia completata: ${removed} impegni passati eliminati.`);
    return removed;
  }

  const guarded = action => async () => {
    if (stopping) return;
    try { await action(); } catch { logger.error("Attività programmata non completata; archivio conservato."); }
  };
  const options = { timezone: zone, noOverlap: true };
  const tasks = [
    scheduler.createTask("0 9 * * *", guarded(() => sendReminders(0)), options),
    scheduler.createTask("0 23 * * *", guarded(() => sendReminders(1)), options),
    scheduler.createTask("5 0 * * *", guarded(cleanupPastEvents), options),
  ];
  async function stop(reason = "arresto") {
    stopping = true;
    await Promise.allSettled(tasks.map(task => Promise.resolve().then(() => task.destroy())));
    try { bot.stop(reason); } catch { /* Il collegamento può essere ancora in avvio. */ }
  }
  return { bot, storage, tasks, sendReminders, cleanupPastEvents, stop,
    async start() {
      return bot.launch({ allowedUpdates: ["message"] }, () => {
        if (stopping) throw new Error("Avvio annullato.");
        for (const task of tasks) task.start();
        logger.log(`Scheduler @${bot.botInfo.username} collegato. Modalità multiutente, fuso ${zone}.`);
      });
    },
  };
}

async function main() {
  require("dotenv").config({ quiet: true });
  const app = createSchedulerBot({ token: process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN,
    zone: process.env.TZ || "Europe/Rome", legacyOwnerId: process.env.MY_USER_ID });
  process.once("SIGINT", () => { void app.stop("SIGINT"); });
  process.once("SIGTERM", () => { void app.stop("SIGTERM"); });
  try { await app.start(); }
  catch { await app.stop("errore"); throw new Error("Collegamento Telegram non riuscito."); }
}
if (require.main === module) {
  main().catch(() => {
    console.error("Avvio scheduler fallito: controlla configurazione, archivio e collegamento Telegram.");
    process.exitCode = 1;
  });
}

module.exports = { createSchedulerBot, splitHTMLLines };

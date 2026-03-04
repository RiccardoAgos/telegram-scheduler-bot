require("dotenv").config();
const { Telegraf } = require("telegraf");
const cron = require("node-cron");
const { DateTime } = require("luxon");

const { load, save, allocateId } = require("./store");
const { parseEventText, minutes } = require("./parse");

const BOT_TOKEN = process.env.BOT_TOKEN;
const MY_USER_ID = Number(process.env.MY_USER_ID);
const ZONE = process.env.TZ || "Europe/Rome";
const LOCALE = "it";

if (!BOT_TOKEN) throw new Error("Missing BOT_TOKEN in .env");
if (!MY_USER_ID) throw new Error("Missing MY_USER_ID in .env");

const bot = new Telegraf(BOT_TOKEN);

// ---------- HTML helpers ----------
function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function dtFromISO(dateISO) {
  return DateTime.fromISO(dateISO, { zone: ZONE }).setLocale(LOCALE);
}

function weekdayDateLabel(dateISO) {
  const dt = dtFromISO(dateISO);
  // "lunedì 03/03/2026"
  return `${dt.toFormat("cccc")} ${dt.toFormat("dd/LL/yyyy")}`;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return minutes(aStart) < minutes(bEnd) && minutes(aEnd) > minutes(bStart);
}

function listEventsForDate(data, dateISO) {
  return data.events
    .filter((e) => e.date === dateISO)
    .sort((a, b) => a.start.localeCompare(b.start));
}

function formatEventLine(e) {
  return `#${e.id}  <code>${esc(e.start)}–${esc(e.end)}</code>  <b>${esc(e.title)}</b>`;
}

function formatDayBlock(dateISO, events) {
  const header = `📅 <b>${esc(weekdayDateLabel(dateISO))}</b>`;
  if (!events.length) return `${header}\n<i>(nessun impegno)</i>`;
  return `${header}\n` + events.map(formatEventLine).join("\n");
}

function formatUsage(missing, hint) {
  const ex = hint || "Fisioterapista 13:00 14:00 17 gennaio";
  return (
    `❌ <b>Manca:</b> ${esc(missing)}\n` +
    `Riscrivi tutto così:\n` +
    `<code>${esc(ex)}</code>`
  );
}

// ---------- Access control (single-user) ----------
bot.use(async (ctx, next) => {
  const fromId = ctx.from?.id;
  if (!fromId) return;

  if (fromId !== MY_USER_ID) {
    try {
      await ctx.reply("⛔ Accesso negato");
    } catch {}
    return;
  }
  return next();
});

// ---------- Commands ----------
bot.start(async (ctx) => {
  const data = load();
  data.meta.chat_id = ctx.chat.id;
  save(data);

  const msg =
    `✅ <b>Bot attivo</b>\n\n` +
    `Formato:\n` +
    `<code>&lt;impegno&gt; &lt;ora_inizio&gt; &lt;ora_fine?&gt; &lt;data&gt;</code>\n\n` +
    `Esempi:\n` +
    `<code>Fisioterapista 13:00 17 gennaio</code>\n` +
    `<code>Allenamento 18:00 19:30 12/04</code>\n\n` +
    `Comandi:\n` +
    `<code>/oggi</code>  <code>/prossimi</code>  <code>/settimana</code>\n` +
    `<code>/cancella &lt;ID&gt;</code>\n\n` +
    `Reminder: <b>09:00</b> (oggi) + <b>23:00</b> (domani)`;

  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("oggi", async (ctx) => {
  const data = load();
  const todayISO = DateTime.now().setZone(ZONE).toISODate();
  const rows = listEventsForDate(data, todayISO);

  await ctx.reply(formatDayBlock(todayISO, rows), { parse_mode: "HTML" });
});

bot.command("settimana", async (ctx) => {
  const data = load();
  const start = DateTime.now().setZone(ZONE).startOf("day");

  const days = [];
  for (let i = 0; i < 7; i++) {
    days.push(start.plus({ days: i }).toISODate());
  }

  const blocks = days.map((dateISO) => formatDayBlock(dateISO, listEventsForDate(data, dateISO)));
  const msg = `🗓️ <b>Settimana</b>\n\n` + blocks.join("\n\n");

  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("prossimi", async (ctx) => {
  const data = load();
  const todayISO = DateTime.now().setZone(ZONE).toISODate();

  const future = data.events
    .filter((e) => e.date >= todayISO)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));

  if (!future.length) {
    await ctx.reply("⏳ <b>Nessun impegno futuro.</b>", { parse_mode: "HTML" });
    return;
  }

  // Group by date, show up to 10 days to avoid huge messages
  const groups = new Map();
  for (const e of future) {
    if (!groups.has(e.date)) groups.set(e.date, []);
    groups.get(e.date).push(e);
  }

  const dates = Array.from(groups.keys()).sort().slice(0, 10);
  const blocks = dates.map((d) => formatDayBlock(d, groups.get(d)));

  const msg = `⏳ <b>Prossimi impegni</b>\n\n` + blocks.join("\n\n");
  await ctx.reply(msg, { parse_mode: "HTML" });
});

bot.command("cancella", async (ctx) => {
  const parts = ctx.message.text.trim().split(/\s+/);
  const id = Number(parts[1]);

  if (!id) {
    await ctx.reply("❌ Uso: <code>/cancella &lt;ID&gt;</code>\nEsempio: <code>/cancella 12</code>", {
      parse_mode: "HTML",
    });
    return;
  }

  const data = load();
  const idx = data.events.findIndex((e) => e.id === id);

  if (idx === -1) {
    await ctx.reply("❌ <b>ID non trovato.</b>", { parse_mode: "HTML" });
    return;
  }

  const e = data.events[idx];
  data.events.splice(idx, 1);
  save(data);

  const label = weekdayDateLabel(e.date);
  const msg =
    `✅ <b>Cancellato</b>\n` +
    `#${e.id}  <code>${esc(e.start)}–${esc(e.end)}</code>  <b>${esc(e.title)}</b>\n` +
    `<i>${esc(label)}</i>`;

  await ctx.reply(msg, { parse_mode: "HTML" });
});

// ---------- Text handler: add event ----------
bot.on("text", async (ctx) => {
  const text = ctx.message.text.trim();
  if (text.startsWith("/")) return;

  const parsed = parseEventText(text, ZONE);
  if (!parsed.ok) {
    if (parsed.missing) {
      await ctx.reply(formatUsage(parsed.missing, parsed.hint), { parse_mode: "HTML" });
      return;
    }
    await ctx.reply(`❌ <b>${esc(parsed.error || "Messaggio non valido.")}</b>`, { parse_mode: "HTML" });
    return;
  }

  const { title, dateISO, start, end } = parsed.event;

  const data = load();
  const sameDay = listEventsForDate(data, dateISO);

  const conflicts = sameDay.filter((e) => overlaps(start, end, e.start, e.end));
  if (conflicts.length) {
    const conflictLines = conflicts.map((e) => `• ${formatEventLine(e)}`).join("\n");
    const msg =
      `❌ <b>Orario occupato</b>\n` +
      `Hai già:\n${conflictLines}`;
    await ctx.reply(msg, { parse_mode: "HTML" });
    return;
  }

  const id = allocateId(data);
  data.events.push({ id, title, date: dateISO, start, end });
  save(data);

  const savedLine = `✅ <b>Impegno salvato</b>\n${formatEventLine({ id, title, start, end })}\n<i>${esc(weekdayDateLabel(dateISO))}</i>`;

  // If there are other events that day, list them too
  if (sameDay.length) {
    const otherLines = sameDay.map((e) => `• ${formatEventLine(e)}`).join("\n");
    const msg =
      `${savedLine}\n\n` +
      `ℹ️ <b>Altri impegni nello stesso giorno:</b>\n` +
      `${otherLines}`;
    await ctx.reply(msg, { parse_mode: "HTML" });
  } else {
    await ctx.reply(savedLine, { parse_mode: "HTML" });
  }
});

// ---------- Reminders ----------

// 09:00 -> today
cron.schedule(
  "0 9 * * *",
  async () => {
    const data = load();
    const chatId = data.meta.chat_id;
    if (!chatId) return;

    const todayISO = DateTime.now().setZone(ZONE).toISODate();
    const rows = listEventsForDate(data, todayISO);
    if (!rows.length) return;

    const msg = `🔔 <b>Buongiorno!</b>\n` + formatDayBlock(todayISO, rows);
    try {
      await bot.telegram.sendMessage(Number(chatId), msg, { parse_mode: "HTML" });
    } catch {}
  },
  { timezone: ZONE }
);

// 23:00 -> tomorrow
cron.schedule(
  "0 23 * * *",
  async () => {
    const data = load();
    const chatId = data.meta.chat_id;
    if (!chatId) return;

    const tomorrowISO = DateTime.now().setZone(ZONE).plus({ days: 1 }).toISODate();
    const rows = listEventsForDate(data, tomorrowISO);
    if (!rows.length) return;

    const msg = `🌙 <b>Promemoria di domani</b>\n` + formatDayBlock(tomorrowISO, rows);
    try {
      await bot.telegram.sendMessage(Number(chatId), msg, { parse_mode: "HTML" });
    } catch {}
  },
  { timezone: ZONE }
);

cron.schedule(
  "5 0 * * *",
  async () => {
    const data = load();
    const todayISO = DateTime.now().setZone(ZONE).toISODate();

    const before = data.events.length;
    data.events = data.events.filter((e) => e.date >= todayISO);

    if (data.events.length !== before) {
      save(data);
      console.log(`Pulizia eventi: rimossi ${before - data.events.length} eventi passati`);
    }
  },
  { timezone: ZONE }
);

bot.launch();
console.log("Bot avviato 🚀");

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
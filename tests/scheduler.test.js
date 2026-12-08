const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DateTime } = require("luxon");
const { createStore, ensureUser, allocateId } = require("../store");
const { parseEventText } = require("../parse");
const { createSchedulerBot } = require("../index");

const fixedNow = DateTime.fromISO("2026-12-01T08:00:00", { zone: "Europe/Rome" });
const event = (id = 1, title = "Visita personale", date = "2026-12-01") =>
  ({ id, title, date, start: "13:00", end: "14:00" });

function fixture(t, initial, legacyOwnerId) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "scheduler-check-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "data.json");
  if (initial !== undefined) fs.writeFileSync(file, typeof initial === "string" ? initial : JSON.stringify(initial));
  const storage = createStore(file, { legacyOwnerId });
  return { directory, file, storage };
}

function application(t, storage) {
  const tasks = [];
  const replies = [];
  const sent = [];
  const logs = [];
  const app = createSchedulerBot({ token: "123:offline-test", storage, now: () => fixedNow,
    logger: { log: message => logs.push(message), error: message => logs.push(message) },
    scheduler: { createTask(expression, action, options) {
      const task = { expression, action, options, started: false, destroyed: false,
        start() { this.started = true; }, destroy() { this.destroyed = true; } };
      tasks.push(task); return task;
    } },
  });
  app.bot.botInfo = { id: 999, is_bot: true, first_name: "Scheduler", username: "scheduler_offline_bot" };
  app.bot.context.reply = async function (text, options) { replies.push({ user: this.from.id, text, options }); };
  app.bot.telegram.sendMessage = async (chatId, text, options) => { sent.push({ chatId, text, options }); };
  t.after(() => app.stop("fine prova"));
  let id = 0;
  async function send(user, text, type = "private") {
    const start = replies.length;
    await app.bot.handleUpdate({ update_id: ++id, message: { message_id: id, date: 1,
      chat: { id: type === "private" ? user : -100, type, first_name: "Prova" },
      from: { id: user, is_bot: false, first_name: "Prova" }, text,
      ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] } : {}),
    } });
    return replies.slice(start).map(item => item.text).join("\n");
  }
  return { app, tasks, replies, sent, logs, send };
}

test("date esplicite, senza anno e 29 febbraio: nessun anno passato riscritto", () => {
  const parse = text => parseEventText(text, "Europe/Rome", fixedNow);
  assert.equal(parse("Visita 13:00 17/01").event.dateISO, "2027-01-17");
  assert.equal(parse("Visita 13:00 17 gennaio 2027").event.dateISO, "2027-01-17");
  assert.equal(parse("Visita 13:00 29 febbraio").event.dateISO, "2028-02-29");
  assert.equal(parse("Visita 13:00 14:00 17/01/2020").ok, false);
  assert.equal(parse("Visita 13:00 31/02/2027").ok, false);
  assert.equal(parse("Visita 13:00 14:00 15:00 12/12/2026").ok, false);
  assert.equal(parse("Visita 14:00 13:00 12/12/2026").ok, false);
  assert.equal(parse("Visita 23:30 12/12/2026").ok, false);
  assert.equal(parse("Visita 23:00 23:30 12/12/2026").ok, true);
  assert.equal(parse("Visita 13:00 12/12/2026").event.end, "14:00");
});

test("migrazione: backup, proprietario esplicito, ID progressivi e nessuna chat di gruppo", t => {
  const original = { meta: { chat_id: -100, next_id: 1 }, events: [event(7)] };
  const { directory, file, storage } = fixture(t, original, "101");
  assert.equal(storage.inspect().migrationNeeded, true);
  assert.equal(JSON.parse(fs.readFileSync(file)).version, undefined);
  assert.equal(fs.readdirSync(directory).length, 1);
  const migrated = storage.load();
  assert.deepEqual(migrated.users["101"].events, original.events);
  assert.equal(migrated.users["101"].chat_id, "101");
  assert.equal(migrated.users["101"].next_id, 8);
  const backups = fs.readdirSync(directory).filter(name => name.startsWith("data.json.backup-"));
  assert.equal(backups.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, backups[0]))), original);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  storage.load();
  assert.equal(fs.readdirSync(directory).filter(name => name.startsWith("data.json.backup-")).length, 1);
});

test("migrazione rifiutata se il proprietario è ambiguo: file invariato", t => {
  const original = JSON.stringify({ meta: { chat_id: -100, next_id: 2 }, events: [event()] });
  const { file, storage } = fixture(t, original);
  assert.throws(() => storage.load(), /utente non valido/);
  assert.equal(fs.readFileSync(file, "utf8"), original);
});

test("JSON corrotto o schema sconosciuto non vengono sostituiti con un archivio vuoto", t => {
  for (const raw of ["{broken", JSON.stringify({ users: {} }),
    JSON.stringify({ version: 2, users: { "101": { chat_id: "202", next_id: 1, events: [] } } }),
    JSON.stringify({ version: 2, users: { "101": { chat_id: "101", next_id: 2, events: [{...event(), start:["13:00"]}] } } })]) {
    const { file, storage } = fixture(t, raw);
    assert.throws(() => storage.load());
    assert.equal(fs.readFileSync(file, "utf8"), raw);
  }
});

test("due utenti: stessi orari ammessi, conflitti personali, cancellazioni e letture isolate", async t => {
  const { storage, file } = fixture(t);
  const { send } = application(t, storage);
  await send(101, "/start"); await send(202, "/start");
  assert.match(await send(101, "AgendaAlpha 13:00 14:00 01/12/2026"), /salvato/);
  assert.match(await send(202, "AgendaBeta 13:00 14:00 01/12/2026"), /salvato/);
  assert.match(await send(101, "Sovrapposto 13:30 14:30 01/12/2026"), /occupato/);
  assert.match(await send(101, "Adiacente 14:00 15:00 01/12/2026"), /salvato/);
  const alpha = await send(101, "/prossimi"); const beta = await send(202, "/oggi");
  assert.ok(alpha.includes("AgendaAlpha") && !alpha.includes("AgendaBeta"));
  assert.ok(beta.includes("AgendaBeta") && !beta.includes("AgendaAlpha"));
  await send(202, "/cancella 1");
  const reloaded = createStore(file).load();
  assert.equal(reloaded.users["101"].events.length, 2);
  assert.equal(reloaded.users["202"].events.length, 0);
  assert.equal(reloaded.users["101"].next_id, 3);
  assert.equal(reloaded.users["202"].next_id, 2);
});

test("un gruppo non registra utenti e non riceve appuntamenti personali", async t => {
  const { storage } = fixture(t);
  const { send } = application(t, storage);
  assert.match(await send(101, "/prossimi", "group"), /chat privata/);
  assert.deepEqual(storage.load().users, {});
});

test("aggiornamenti contemporanei non sovrascrivono gli eventi di altri utenti", async t => {
  const { storage } = fixture(t);
  const { send } = application(t, storage);
  await Promise.all(Array.from({ length: 20 }, (_, i) => send(1000 + i, `Evento${i} 13:00 14:00 12/12/2026`)));
  const users = storage.load().users;
  assert.equal(Object.keys(users).length, 20);
  for (let i = 0; i < 20; i++) assert.equal(users[String(1000 + i)].events[0].title, `Evento${i}`);
});

test("promemoria personali oggi e domani; un destinatario bloccato non ferma gli altri", async t => {
  const { storage } = fixture(t);
  storage.update(data => {
    ensureUser(data, 101).events.push(event(1, "AgendaAlpha"), event(2, "AlphaDomani", "2026-12-02"));
    ensureUser(data, 202).events.push(event(1, "AgendaBeta"));
  });
  const { app, sent, logs } = application(t, storage);
  await app.sendReminders(0);
  assert.equal(sent.length, 2);
  assert.ok(sent.find(item => item.chatId === "101").text.includes("AgendaAlpha"));
  assert.ok(!sent.find(item => item.chatId === "101").text.includes("AgendaBeta"));
  assert.ok(!sent.find(item => item.chatId === "202").text.includes("AgendaAlpha"));
  sent.length = 0;
  await app.sendReminders(1);
  assert.equal(sent.length, 1); assert.equal(sent[0].chatId, "101");
  const delivered = [];
  app.bot.telegram.sendMessage = async (id, text) => {
    if (id === "101") throw new Error("private-token-must-not-be-logged");
    delivered.push({ id, text });
  };
  await app.sendReminders(0);
  assert.equal(delivered.length, 1); assert.equal(delivered[0].id, "202");
  assert.ok(!logs.join(" ").includes("private-token-must-not-be-logged"));
});

test("pulizia di tutte le agende: restano oggi, futuro e contatori degli ID", t => {
  const { storage } = fixture(t);
  storage.update(data => {
    ensureUser(data, 101).events.push(event(1, "Passato", "2026-11-30"), event(2, "Oggi"));
    ensureUser(data, 202).events.push(event(1, "Altro passato", "2026-11-29"), event(2, "Futuro", "2026-12-02"));
  });
  const { app } = application(t, storage);
  assert.equal(app.cleanupPastEvents(), 2);
  const users = storage.load().users;
  assert.equal(users["101"].events[0].title, "Oggi");
  assert.equal(users["202"].events[0].title, "Futuro");
  assert.equal(users["101"].next_id, 3);
  assert.equal(users["202"].next_id, 3);
});

test("risposte lunghe divise in messaggi HTML completi, senza esporre tag dei titoli", async t => {
  const { storage } = fixture(t);
  storage.update(data => {
    const user = ensureUser(data, 101);
    for (let id = 1; id <= 24; id++) user.events.push(event(id, "<>&".repeat(60)));
  });
  const { send, replies } = application(t, storage);
  await send(101, "/prossimi");
  assert.ok(replies.length > 1);
  for (const { text } of replies) {
    assert.ok(text.length <= 3500);
    assert.equal((text.match(/<b>/g) ?? []).length, (text.match(/<\/b>/g) ?? []).length);
    assert.equal((text.match(/<code>/g) ?? []).length, (text.match(/<\/code>/g) ?? []).length);
    assert.ok(!text.includes("<>&"));
  }
});

test("cron avviati al collegamento e distrutti allo stop", async t => {
  const { storage } = fixture(t);
  const { app, tasks } = application(t, storage);
  assert.deepEqual(tasks.map(task => task.expression), ["0 9 * * *", "0 23 * * *", "5 0 * * *"]);
  assert.ok(tasks.every(task => !task.started && task.options.noOverlap));
  app.bot.launch = async (_options, ready) => ready();
  await app.start();
  assert.ok(tasks.every(task => task.started));
  await app.stop();
  assert.ok(tasks.every(task => task.destroyed));
});

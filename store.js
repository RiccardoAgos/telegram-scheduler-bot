const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { DateTime } = require("luxon");

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function userId(value) {
  const text = String(value ?? "").trim();
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw new Error("Identificativo utente non valido.");
  }
  return text;
}

function validateUser(value, id) {
  if (!value || typeof value !== "object" || !Array.isArray(value.events)) {
    throw new Error("Archivio utenti non valido.");
  }
  if (value.chat_id !== null && String(value.chat_id) !== id) {
    throw new Error("La chat salvata non corrisponde al proprietario dell'agenda.");
  }
  const ids = new Set();
  let maxId = 0;
  for (const event of value.events) {
    if (!event || !Number.isSafeInteger(event.id) || event.id <= 0 || ids.has(event.id) ||
      typeof event.title !== "string" || !event.title.trim() ||
      typeof event.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(event.date) ||
      !DateTime.fromISO(event.date).isValid || typeof event.start !== "string" || typeof event.end !== "string" ||
      !TIME.test(event.start) || !TIME.test(event.end) ||
      event.end <= event.start) {
      throw new Error("Archivio eventi non valido: i dati non sono stati sovrascritti.");
    }
    ids.add(event.id);
    maxId = Math.max(maxId, event.id);
  }
  value.next_id = Math.max(
    Number.isSafeInteger(value.next_id) && value.next_id > 0 ? value.next_id : 1,
    maxId + 1
  );
  if (!Number.isSafeInteger(value.next_id)) throw new Error("Limite degli identificativi raggiunto.");
}

function validate(data) {
  if (!data || data.version !== 2 || !data.users || typeof data.users !== "object" || Array.isArray(data.users)) {
    throw new Error("Formato dell'archivio non riconosciuto.");
  }
  for (const [id, value] of Object.entries(data.users)) {
    userId(id);
    validateUser(value, id);
  }
  return data;
}

function createStore(file = path.join(__dirname, "data.json"), { legacyOwnerId } = {}) {
  function decode() {
    if (!fs.existsSync(file)) return { data: { version: 2, users: {} }, migrationNeeded: false, format: "nuovo" };
    let data;
    try { data = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch { throw new Error("Archivio JSON non leggibile: i dati non sono stati sovrascritti."); }
    if (data?.version === 2) return { data: validate(data), migrationNeeded: false, format: "multiutente" };
    if (!data?.meta || !Array.isArray(data.events) || data.users !== undefined || data.version !== undefined) {
      throw new Error("Formato dell'archivio non riconosciuto: nessuna migrazione eseguita.");
    }
    const migrated = { version: 2, users: {} };
    if (data.events.length > 0 || legacyOwnerId || data.meta.chat_id) {
      const owner = userId(legacyOwnerId || data.meta.chat_id);
      migrated.users[owner] = { chat_id: owner, next_id: data.meta.next_id, events: data.events };
    }
    return { data: validate(migrated), migrationNeeded: true, format: "precedente" };
  }

  function write(data) {
    validate(data);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp-${randomUUID()}`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(data, null, 2), { encoding: "utf8", flag: "wx", mode: 0o600 });
      fs.renameSync(temporary, file);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }

  function load() {
    const result = decode();
    if (result.migrationNeeded) {
      const backup = `${file}.backup-${Date.now()}-${randomUUID()}`;
      fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(backup, 0o600);
      write(result.data);
    }
    return result.data;
  }

  return {
    load,
    inspect() {
      const { data, format, migrationNeeded } = decode();
      return { format, migrationNeeded, users: Object.keys(data.users).length,
        events: Object.values(data.users).reduce((sum, item) => sum + item.events.length, 0) };
    },
    // Nessun await tra lettura e scrittura: gli aggiornamenti di due utenti
    // nello stesso processo non possono sovrascrivere una copia obsoleta.
    update(change) {
      const data = load();
      const before = JSON.stringify(data);
      const result = change(data);
      if (result && typeof result.then === "function") throw new Error("La modifica dell'archivio deve essere sincrona.");
      if (JSON.stringify(data) !== before) write(data);
      return result;
    },
  };
}

function ensureUser(data, id, chatId = id) {
  id = userId(id);
  if (userId(chatId) !== id) throw new Error("Usa la chat privata del bot.");
  if (!Object.hasOwn(data.users, id)) data.users[id] = { chat_id: id, next_id: 1, events: [] };
  data.users[id].chat_id = id;
  return data.users[id];
}

function allocateId(user) {
  if (!Number.isSafeInteger(user.next_id) || user.next_id >= Number.MAX_SAFE_INTEGER) {
    throw new Error("Limite degli identificativi raggiunto.");
  }
  return user.next_id++;
}

module.exports = { createStore, ensureUser, allocateId };

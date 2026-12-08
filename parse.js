const { DateTime } = require("luxon");

const MONTHS_IT = { gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6,
  luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12 };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function minutes(hhmm) {
  const [hours, mins] = hhmm.split(":").map(Number);
  return hours * 60 + mins;
}

function parseDate(tokens, zone, now) {
  let day, month, year, consumed;
  const numeric = tokens.at(-1)?.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  if (numeric) {
    day = Number(numeric[1]); month = Number(numeric[2]);
    year = numeric[3] ? Number(numeric[3]) : undefined; consumed = 1;
  } else {
    const explicitYear = /^\d{4}$/.test(tokens.at(-1) ?? "");
    const offset = explicitYear ? 1 : 0;
    const dayToken = tokens.at(-2 - offset);
    month = MONTHS_IT[tokens.at(-1 - offset)?.toLowerCase()];
    if (!/^\d{1,2}$/.test(dayToken ?? "") || !month) return null;
    day = Number(dayToken); year = explicitYear ? Number(tokens.at(-1)) : undefined;
    consumed = explicitYear ? 3 : 2;
  }
  const today = now.setZone(zone).startOf("day");
  if (year !== undefined) {
    const date = DateTime.fromObject({ year, month, day }, { zone });
    if (!date.isValid) return null;
    return { date, consumed, past: date < today };
  }
  for (let offset = 0; offset <= 8; offset++) {
    const date = DateTime.fromObject({ year: today.year + offset, month, day }, { zone });
    if (date.isValid && date >= today) return { date, consumed, past: false };
  }
  return null;
}

function parseEventText(text, zone = "Europe/Rome", now = DateTime.now()) {
  const raw = String(text).trim().replace(/\s+/g, " ");
  if (!raw) return { ok: false, missing: "testo" };
  const tokens = raw.split(" ");
  const startIndex = tokens.findIndex(token => TIME.test(token));
  if (startIndex < 0) return { ok: false, missing: "orario di inizio", hint: "Visita 13:00 14:00 17/01" };
  const date = parseDate(tokens, zone, now);
  if (!date) return { ok: false, missing: "data valida alla fine", hint: "Visita 13:00 14:00 17/01/2027" };
  if (date.past) return { ok: false, error: "La data indicata è già passata. Controlla l'anno." };
  const title = tokens.slice(0, startIndex).join(" ");
  if (!title) return { ok: false, missing: "titolo impegno", hint: "Allenamento 18:00 19:30 12/04" };
  if (Array.from(title).length > 200) return { ok: false, error: "Usa un titolo di massimo 200 caratteri." };
  const times = tokens.slice(startIndex, tokens.length - date.consumed);
  if (times.length < 1 || times.length > 2 || !times.every(token => TIME.test(token))) {
    return { ok: false, error: "Indica uno o due orari, seguiti dalla data, senza altri elementi." };
  }
  const start = times[0];
  const endMinutes = minutes(start) + 60;
  const end = times[1] ?? (endMinutes < 1440
    ? `${String(Math.floor(endMinutes / 60)).padStart(2, "0")}:${String(endMinutes % 60).padStart(2, "0")}`
    : null);
  if (!end || minutes(end) <= minutes(start)) {
    return { ok: false, error: "La fine deve essere dopo l'inizio, nello stesso giorno. Specifica l'orario di fine." };
  }
  return { ok: true, event: { title, dateISO: date.date.toISODate(), start, end,
    prettyDate: date.date.toFormat("dd/LL/yyyy") } };
}

module.exports = { parseEventText, minutes };

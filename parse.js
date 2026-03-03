const { DateTime } = require("luxon");

const MONTHS_IT = {
  gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6,
  luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12,
};

function isTimeToken(t) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
}

function minutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function addOneHour(hhmm) {
  const mins = minutes(hhmm) + 60;
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
}

function parseDateFromTail(tokens, zone) {
  // Last token: DD/MM or DD/MM/YYYY
  const last = tokens[tokens.length - 1];
  const m1 = last?.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  if (m1) {
    const day = Number(m1[1]);
    const month = Number(m1[2]);
    const year = m1[3] ? Number(m1[3]) : DateTime.now().setZone(zone).year;
    const dt = DateTime.fromObject({ year, month, day }, { zone });
    if (!dt.isValid) return { ok: false };
    return { ok: true, dt, consumed: 1 };
  }

  // Last 2 tokens: DD + monthName (italian)
  const t2 = tokens[tokens.length - 2];
  const t3 = tokens[tokens.length - 1];
  if (t2 && t3) {
    const day = Number(t2);
    const monthName = t3.toLowerCase();
    const month = MONTHS_IT[monthName];
    if (!Number.isNaN(day) && month) {
      const year = DateTime.now().setZone(zone).year;
      const dt = DateTime.fromObject({ year, month, day }, { zone });
      if (!dt.isValid) return { ok: false };
      return { ok: true, dt, consumed: 2 };
    }
  }

  return { ok: false };
}

/**
 * Expected:
 * <title> <start> <end?> <date>
 * Examples:
 * Fisioterapista 13:00 17 gennaio
 * Allenamento 18:00 19:30 12/04
 */
function parseEventText(text, zone) {
  const raw = text.trim().replace(/\s+/g, " ");
  if (!raw) return { ok: false, missing: "testo" };

  const tokens = raw.split(" ");
  const timeIdx = tokens
    .map((t, i) => (isTimeToken(t) ? i : -1))
    .filter((i) => i >= 0);

  if (timeIdx.length === 0) {
    return { ok: false, missing: "orario di inizio", hint: "Impegno 13:00 14:00 17 gennaio" };
  }

  const startIndex = timeIdx[0];
  const start = tokens[startIndex];

  let end = null;
  let endIndex = null;
  if (timeIdx.length >= 2) {
    endIndex = timeIdx[1];
    end = tokens[endIndex];
  }

  const dateParse = parseDateFromTail(tokens, zone);
  if (!dateParse.ok) {
    return { ok: false, missing: "data", hint: "Impegno 13:00 14:00 17 gennaio (o 17/01)" };
  }

  const title = tokens.slice(0, startIndex).join(" ").trim();
  if (!title) {
    return { ok: false, missing: "titolo impegno", hint: "Allenamento 18:00 19:30 12/04" };
  }

  // If end exists but is placed after date tokens -> malformed ordering
  const dateStartIdx = tokens.length - dateParse.consumed;
  if (end && endIndex >= dateStartIdx) {
    return { ok: false, missing: "data (mettila alla fine)", hint: "Impegno 13:00 14:00 17 gennaio" };
  }

  if (!end) end = addOneHour(start);

  if (minutes(end) <= minutes(start)) {
    return { ok: false, error: "Orario di fine deve essere dopo l'inizio" };
  }

  // Avoid creating past events accidentally: if date is before today, assume next year
  const today = DateTime.now().setZone(zone).startOf("day");
  let dt = dateParse.dt.startOf("day");
  if (dt < today) dt = dt.plus({ years: 1 });

  return {
    ok: true,
    event: {
      title,
      dateISO: dt.toISODate(), // YYYY-MM-DD
      start,
      end,
      prettyDate: dt.toFormat("dd/LL/yyyy"),
    },
  };
}

module.exports = { parseEventText, minutes };
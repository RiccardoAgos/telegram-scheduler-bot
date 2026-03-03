const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "data.json");
const TMP = path.join(__dirname, "data.json.tmp");

function defaultData() {
  return {
    meta: {
      chat_id: null,
      next_id: 1,
    },
    events: [], // { id, title, date: YYYY-MM-DD, start: HH:mm, end: HH:mm }
  };
}

function load() {
  if (!fs.existsSync(FILE)) {
    const d = defaultData();
    fs.writeFileSync(FILE, JSON.stringify(d, null, 2), "utf8");
    return d;
  }

  const raw = fs.readFileSync(FILE, "utf8");
  const data = JSON.parse(raw);

  if (!data.meta) data.meta = defaultData().meta;
  if (!Array.isArray(data.events)) data.events = [];
  if (typeof data.meta.next_id !== "number") data.meta.next_id = 1;

  return data;
}

function save(data) {
  const json = JSON.stringify(data, null, 2);
  fs.writeFileSync(TMP, json, "utf8");
  fs.renameSync(TMP, FILE);
}

function allocateId(data) {
  const id = data.meta.next_id++;
  return id;
}

module.exports = { load, save, allocateId };
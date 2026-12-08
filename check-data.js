const path = require("node:path");
require("dotenv").config({ quiet: true });
const { createStore } = require("./store");
try {
  if (process.argv.includes("--runtime")) {
    if (!(process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN)) throw new Error("Token del bot non configurato.");
    const { DateTime } = require("luxon");
    if (!DateTime.now().setZone(process.env.TZ || "Europe/Rome").isValid) throw new Error("Fuso orario TZ non valido.");
  }
  const file = process.argv.slice(2).find(argument => argument !== "--runtime") || path.join(__dirname, "data.json");
  const storage = createStore(file, { legacyOwnerId: process.env.MY_USER_ID });
  console.log(JSON.stringify(storage.inspect()));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Archivio non valido.");
  process.exitCode = 1;
}

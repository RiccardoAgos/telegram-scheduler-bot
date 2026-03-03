# 📅 Telegram Scheduler Bot

A personal Telegram bot for managing events directly via chat.

The bot allows users to create, validate and manage scheduled events using natural text messages, with automatic conflict detection and scheduled daily reminders.

---

## 🚀 Features

- 📌 Create events via text message
- ✅ Input validation (date, time, format checking)
- ⛔ Automatic time conflict detection
- 📅 View daily agenda
- 📆 View weekly agenda
- 🔮 View upcoming future events
- 🗑 Delete events using a unique event ID
- 🔔 Automatic reminders:
  - 09:00 → Summary of today's events
  - 23:00 → Preview of tomorrow's events
- 🧾 Clean HTML-formatted output for improved readability inside Telegram

---

## 🛠 Tech Stack

- **Node.js**
- **Telegraf** (Telegram Bot Framework)
- **Luxon** (Date & Time handling)
- **node-cron** (Scheduled reminders)
- JSON-based local persistence with atomic file writing

---

## 🧱 Architecture

The project follows a modular and scalable structure:

```
index.js        # Bot entry point & command handling
parse.js        # Message parsing and validation logic
store.js        # Data persistence layer (JSON storage)
```

### Design Principles

- Clear separation of concerns (parser, storage, bot logic)
- Atomic file writes to prevent data corruption
- Structured input validation
- Clean and maintainable command handling
- Designed for future migration to database storage

---

## ⚙️ Installation

1. Clone the repository:

```bash
git clone https://github.com/RiccardoAgos/telegram-scheduler-bot.git
cd telegram-scheduler-bot
```

2. Install dependencies:

```bash
npm install
```

3. Create a `.env` file in the root directory:

```
TELEGRAM_BOT_TOKEN=your_token_here
```

4. Start the bot:

```bash
node index.js
```

---

## 🔐 Environment Variables

| Variable | Description |
|----------|------------|
| TELEGRAM_BOT_TOKEN | Telegram Bot API token |

---

## 📦 Data Storage

Events are stored locally in a JSON file with atomic write operations to ensure data integrity and prevent corruption.

This structure allows easy migration to:
- PostgreSQL
- MongoDB
- Multi-user architecture

---

## 🔮 Future Improvements

- Multi-user support
- Event editing functionality
- Custom reminder times
- Admin dashboard
- Docker containerization
- CI/CD integration
- Database integration

---

## 👨‍💻 Author

Riccardo Agostini  
Software Developer  

GitHub: https://github.com/RiccardoAgos

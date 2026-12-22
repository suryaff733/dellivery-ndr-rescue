# Telegram bot setup

The bot uses the same agent as the web chat. It stays off until the server has a token.

1. In Telegram, open **@BotFather** (blue tick) and send `/newbot`.
2. Give it a name, for example `Dellivery Rescue`, then a username ending in `bot`.
3. BotFather replies with a token. Treat it like a password: never put it in the repo, a chat or a screenshot.
4. In Render, open the service → **Environment** → add `TELEGRAM_BOT_TOKEN` with that token → **Save**. Render restarts the server.
5. After a minute, `/health` shows `"telegram":{"username":"...","ready":true}` and the demo page shows a "Try it on Telegram" link.

To turn it off, delete the variable. If the token leaks, send `/revoke` to @BotFather and save the new one in Render.

## How it works

- Telegram posts each message to `/webhooks/telegram`. Calls without our secret header are refused.
- `/new` starts a practice chat with a made-up customer, `/help` lists what the bot can do, `/stop` opts out.
- Days, times and yes/no have buttons, so a whole booking can be done with taps. Typing always works too. An old button changes nothing.
- A shared map location is not kept; the bot asks for the typed address. A photo's caption is read as the message.
- A Yes button only confirms the exact offer it was shown with. An update delivered twice is handled once, and the bot keeps retrying if it loses its connection to Telegram.
- Desk messages and the reminder are sent to Telegram too.
- We store the numeric chat id, and no name, username or phone number. Card numbers and OTPs are removed from our records and deleted from the Telegram chat.
- Telegram lets a bot write only to people who started it, so real customers would still need WhatsApp or SMS for the first message.

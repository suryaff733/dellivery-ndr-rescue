# Test notes

What was tried on the live site and bot, and what happened. Newest day last. Add only things that were really tested.

## 23 Dec

Tested by Surya:

| Tried | Result |
|---|---|
| Opened the bot from the website link | Failed: the internet provider blocks `t.me`. The link now uses `telegram.me`. |
| Sent `/start` to the bot at 00:03 | No reply. The bot gave up connecting to Telegram after 5 tries. It now keeps trying. Not yet retested in the app. |

Tested on the live server with Claude Code:

| Tried | Result |
|---|---|
| "tomorrow evening", then "hmm" | Did not book, asked again |
| Then "no morning", then "yes but call before coming" | Changed to morning, then booked |
| An address, then "change flat to 5" | Changed only the flat number |
| "hindi please", then "any time tomorrow" | Answered in Hindi and offered the first free time |
| "don't call me" | Says it only sends messages (before, it gave a phone contact) |

Still to test: a full booking in the real Telegram app, using only the buttons.

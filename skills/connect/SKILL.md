---
name: connect
description: Connects the user's Developers Bay (BOX) account to Claude by guiding them through creating and saving an API token. Use when the user runs /developers-bay:connect, says "koppla Developers Bay", "logga in på BOX", "connect developers-bay", "connect devbay", or has just installed the developers-bay plugin.
---

# Connect Developers Bay

1. Call `connection_status`. If it shows `connected: true`, say they're already connected (by name), and stop.
2. Otherwise call `connect`. It opens a small page in the browser where the token is entered. The token never goes through the chat.
3. Give the user these steps in a few short lines, in their language:
   - On the page, click the link to their BOX profile and scroll to **Access tokens** at the bottom.
   - Click **Create token** and copy it right away, because it is shown only once.
   - Paste it on the page and click **Spara**. Claude notices automatically.
   Include the `url` from the result in case the browser did not open.
4. Right after giving the steps, call `connection_status` with `wait_seconds: 90`. It returns as soon as the token is saved. On success, greet them by name and offer to check which days are missing in this month's time report. If it returns `timedOut: true`, ask briefly whether they need help, and call it again with `wait_seconds` when they reply. If the page has stopped working, call `connect` again.

Never ask for the token in chat. If the user pastes it anyway, don't repeat it, and suggest they delete that token in BOX and create a new one through the page.

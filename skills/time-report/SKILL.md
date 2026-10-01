---
name: time-report
description: Reports and checks worked hours in the user's Developers Bay (BOX) time report, reads and updates their BOX CV, and guides first-time setup. Use when the user says things like "tidrapportera", "rapportera tid", "fyll i veckan", "vilka dagar saknas", "report my hours", "fill in this week", "time report", "koppla Developers Bay", "kom igång med developers-bay", "devbay", "mitt CV", "visa mitt CV", "uppdatera mitt CV", "lägg till i CV:t", "my CV", "update my CV", or mentions Developers Bay / BOX hours.
---

# Developers Bay time reporting

Use the `developers-bay` MCP tools: `connect`, `connection_status`, `list_time_reports`, `get_time_report`, `set_hours`, `fill_week`, `fill_month`. For the user's CV there are `list_cvs`, `get_cv` (defaults to the primary CV), `search_cv_catalog`, `update_cv`, `create_cv` and `generate_cv_intro`.

## First-time setup

Run this when the user wants to get started, or when any tool returns `NO_TOKEN` or `AUTH`.

1. Call `connect`. It opens a small page in the user's browser, where the token is entered. The token never goes through the chat.
2. Walk the user through it in a few short lines:
   - Click the link on the page to open their BOX profile, then scroll to **Access tokens** at the bottom.
   - Click **Create token** and copy it right away, because it is shown only once.
   - Paste it on the page and click **Spara**. Claude notices automatically.
   Share the `url` from the result in case the browser did not open.
3. Right after giving the steps, call `connection_status` with `wait_seconds: 90`. It returns as soon as the token is saved, so the user doesn't have to come back and say they're done. When it shows `connected: true`, greet them by name and continue with what they originally asked for (or offer to check which days are missing this month). If it returns `timedOut: true`, ask briefly whether they need help, and call it again with `wait_seconds` when they reply.
4. Never ask the user to paste the token into the chat. If they do it anyway, don't repeat it back, tell them to use the page instead, and suggest they delete that token in BOX and create a new one.

## Reporting workflow

1. **Read first.** Call `get_time_report` for the relevant month. It returns `today`, every day with hours and comment, weekend and holiday flags, `totalHours` and `missingWorkdays`. Resolve relative dates such as "igår", "i onsdags" or "förra veckan" against `today`.
2. **Preview.** Call the write tool without `confirm`. Show the changes as a short list, for example `Ons 24/9: 00:00 → 06:00 "Tandläkare"`.
3. **Save only after approval.** When the user says yes, call the same tool again with the same arguments plus `confirm: true`. Then report the new total and remind the user that they are personally responsible for the time report and must review and submit the final version manually in [BOX](https://box.developersbay.se).

## Rules

- The user is always personally responsible for the time report. The tools only save hours and never submit the report; the user submits it manually in [BOX](https://box.developersbay.se).
- Each report has a `status`, `open` or `closed`. You can't close (submit) a month with the tools, on purpose: a month closed by mistake has to be reopened by Developers Bay. If the user asks to close or submit a month, give them the report's `url` so they can do it in BOX.
- A closed month can't be changed (`REPORT_CLOSED`). Tell the user and link to `details.url`; only Developers Bay can reopen it.
- Report only the hours the user asked for. Never make up hours or comments.
- For a whole week, use `fill_week`, which fills only empty days and skips weekends and Swedish public holidays. Then use `set_hours` for the days that differ.
- Mention it when a request touches a holiday or a weekend, and ask before filling one.
- On `MULTIPLE_REPORTS`, ask which assignment the user means (`details.reports`) and pass `report_id`.
- Hours are "HH:MM", with a maximum of 23:59 per day. Match the user's language (Swedish or English).

## CV workflow

1. **Read first.** Call `get_cv`, so you know what is already there and the ids of experiences and qualifications.
2. **Use BOX's names.** Skills, roles, industries and languages must match BOX's catalog. When unsure, call `search_cv_catalog`. If a name isn't found, show the suggestions and ask.
3. **Preview, then save.** Call `update_cv` or `create_cv` without `confirm`, show the changes as a short list, and only call again with `confirm: true` after the user says yes.
4. Only add what the user told you or what is already in the CV. Never make up experience, skills, levels or dates. Skill and language levels go from 1 (basic) to 5 (expert).
5. `generate_cv_intro` only returns a suggestion. Show it, and save it as `description` with `update_cv` only if the user wants it.
6. Deleting a CV and creating share links isn't possible with an API token. Point the user to [BOX](https://box.developersbay.se/cvs).

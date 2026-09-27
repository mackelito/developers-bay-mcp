---
name: devbay-time-report
description: Reports and checks worked hours in the user's Developers Bay (BOX) time report. Use when the user says things like "tidrapportera", "rapportera tid", "fyll i veckan", "vilka dagar saknas", "report my hours", "fill in this week", "time report", or mentions Developers Bay / BOX hours.
---

# Developers Bay time reporting

Use the `devbay` MCP tools: `list_time_reports`, `get_time_report`, `set_hours`, `fill_week`, `fill_month`.

## Workflow

1. **Read first.** Call `get_time_report` for the relevant month. It returns `today`, every day with hours and comment, weekend and holiday flags, `totalHours` and `missingWorkdays`. Resolve relative dates such as "igår", "i onsdags" or "förra veckan" against `today`.
2. **Preview.** Call the write tool without `confirm`. Show the user the changes as a short list, for example `Ons 24/9: 00:00 → 06:00 "Tandläkare"`.
3. **Save only after approval.** When the user says yes, call the same tool again with the same arguments plus `confirm: true`. Then report the new total.

## Rules

- Report only the hours the user asked for. Never make up hours or comments.
- For a whole week, use `fill_week`. It fills only empty days and skips weekends and Swedish public holidays. Then use `set_hours` for the days that differ.
- Mention it when a request touches a holiday or a weekend, and ask before filling one.
- On `MULTIPLE_REPORTS`, ask which assignment the user means (`details.reports`) and pass `report_id`.
- On `NO_TOKEN` or `AUTH`, tell the user to create a token in BOX (**API → API, create token**) and run `npx devbay-time login` in a terminal once. Never ask the user to paste the token into the chat.
- Hours are "HH:MM", with a maximum of 23:59 per day. Match the user's language (Swedish or English).

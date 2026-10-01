# Notes for AI agents

This file is for AI agents working **on** this repo, and for agents **using** the tool.

## Using developers-bay

- Prefer the MCP server (`developers-bay mcp`). If you use the CLI instead, always pass `--json`.
- Always read before you write. Call `get_time_report` (or `developers-bay status --json`) so you know what is already reported and what `today` is.
- Writes are two-step. Call a write tool without `confirm` (or run with `--dry-run`), show the user the preview, and only save with `confirm: true` (or `--yes`) after they say yes.
- Only report hours the user asked for. Don't make up comments. Ask before you fill holidays or weekends.
- Reports have `status` `open` or `closed` (BOX `status` 0 = closed, 1 = open). Never close a month through the API. If the user wants to close or submit one, give them the report's `url` in BOX. Writes to a closed month fail with `REPORT_CLOSED`.
- On `MULTIPLE_REPORTS`, ask the user which assignment they mean. The options are in `details.reports`. Then pass `report_id`.
- CVs: read with `list_cvs` and `get_cv` (or `developers-bay cvs` / `cv [id]` with `--json`). Change them with `update_cv` and `create_cv` (or `cv set|skill|update|new|primary`), same two-step preview/confirm. Look up exact names with `search_cv_catalog` (or `cv search`). Never add experience, skills or levels the user didn't state. API tokens can't delete CVs or create share links.
- `updateCv` replaces every list it is sent. Send only the fields you change, and a changed list in full (`planCvUpdate` in `src/cv.js` does this).
- Hours are "HH:MM" strings with a maximum of 23:59 per day. Input can also be `8`, `7.5` or `"7:30"`.

## Working on the code

- Node ≥ 18, ESM, **no runtime dependencies**. Keep it that way; the MCP server is hand-rolled JSON-RPC in `src/mcp.js`.
- `src/lib.js`: pure helpers (hours, dates, Swedish holidays, `buildUpdate`).
- `src/api.js`: GraphQL client. `src/core.js`: shared time report logic for the CLI and MCP. `src/cv.js`: CV summaries, catalogs and edit planning. `cli/developers-bay.js`: the CLI.
- `updateTimeReport` always gets **every** entry of the report back, with only the changed days modified. Don't send partial lists and don't send `supplierInvoiceNumber`, because both risk wiping data.
- The npm package is `@mackelito/developers-bay` (the command is still `developers-bay`). When bumping the version, bump `server.json` too (both `version` fields); a test checks it, and the release workflow publishes it to the MCP Registry.
- Run `npm test` before committing. The tests run against a fake API in `test-support/fake-api.js` and never touch the real BOX.

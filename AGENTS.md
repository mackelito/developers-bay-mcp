# Notes for AI agents

This file is for AI agents working **on** this repo, and for agents **using** the tool.

## Using developers-bay

- Prefer the MCP server (`developers-bay mcp`). If you use the CLI instead, always pass `--json`.
- Always read before you write. Call `get_time_report` (or `developers-bay status --json`) so you know what is already reported and what `today` is.
- Writes are two-step. Call a write tool without `confirm` (or run with `--dry-run`), show the user the preview, and only save with `confirm: true` (or `--yes`) after they say yes.
- Only report hours the user asked for. Don't make up comments. Ask before you fill holidays or weekends.
- On `MULTIPLE_REPORTS`, ask the user which assignment they mean. The options are in `details.reports`. Then pass `report_id`.
- CVs are read-only: `list_cvs` and `get_cv` (or `developers-bay cvs` / `cv [id]` with `--json`).
- Hours are "HH:MM" strings with a maximum of 23:59 per day. Input can also be `8`, `7.5` or `"7:30"`.

## Working on the code

- Node ≥ 18, ESM, **no runtime dependencies**. Keep it that way; the MCP server is hand-rolled JSON-RPC in `src/mcp.js`.
- `src/lib.js`: pure helpers (hours, dates, Swedish holidays, `buildUpdate`).
- `src/api.js`: GraphQL client. `src/core.js`: shared logic for the CLI and MCP. `cli/developers-bay.js`: the CLI.
- `updateTimeReport` always gets **every** entry of the report back, with only the changed days modified. Don't send partial lists and don't send `supplierInvoiceNumber`, because both risk wiping data.
- Run `npm test` before committing. The tests run against a fake API in `test-support/fake-api.js` and never touch the real BOX.

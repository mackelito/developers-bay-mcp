# devbay-time

Report your hours to [Developers Bay](https://developersbay.se) (BOX) from the terminal, or let your AI assistant do it. It works as a **CLI** and as an **MCP server** for Claude, Cursor and similar tools.

```
$ devbay week
Time report 17243 (2026-09):
  Mon 2026-09-21  00:00 → 08:00
  Tue 2026-09-22  00:00 → 08:00
  ...
Save? [y/N] y
✔ Saved report 17243 – total 160:00
```

> Unofficial. This project has no affiliation with Developers Bay. It uses the public GraphQL API documented in BOX under **API → API, update Time Report**.

## Install

Requires Node.js 18 or later. No dependencies.

```sh
git clone <repo-url> devbay-time
cd devbay-time
npm link        # makes the `devbay` command available globally
```

## Set up a token

1. Log in to [BOX](https://box.developersbay.se) and open **API → API, create token**.
2. Run `devbay login` and paste the token. Your input stays hidden.

devbay checks the token and saves it to `~/.config/devbay/config.json` with mode `600`. You can also set `DEVBAY_TOKEN` as an environment variable, which works well in CI or scripts.

## Usage

```sh
devbay status                  # this month's hours (missing days are marked)
devbay status 2026-08          # another month
devbay set today 8             # today 8h
devbay set yesterday 7:30 "Workshop"
devbay set 2026-09-24 6 "Dentist"
devbay week                    # 8h on every empty workday this week
devbay week 7.5 --last         # last week, 7.5h/day
devbay fill                    # 8h on every empty workday this month up to today
devbay fill 2026-08 --to-end   # a whole month
devbay reports                 # list your time reports
```

Before saving, devbay shows what will change and asks you to confirm. Other options:

| Option | Meaning |
| --- | --- |
| `-n, --dry-run` | Show the changes but don't save them |
| `-y, --yes` | Skip the confirmation prompt (needed when not in a terminal) |
| `-r, --report <id>` | Pick a report when a month has more than one, e.g. several assignments |
| `--overwrite` | Let `week`/`fill` also change days that already have hours |
| `--no-holidays` | Count Swedish public holidays as workdays |
| `--json` | Print machine-readable output (see below) |

**Dates:** `today`, `yesterday` (or `idag`/`igår`), `YYYY-MM-DD`, `MM-DD`, `DD`
**Hours:** `8`, `7.5`, `7,5`, `7:30`, `7h30`

`week` and `fill` skip weekends and Swedish public holidays by default. They also skip the de facto days off: midsummer eve, christmas eve and new year's eve.

## Use with AI assistants (MCP)

`devbay mcp` runs a local MCP server over stdio. Nothing needs to be hosted: your AI client starts the server on your own machine, and your token never leaves it.

Run `devbay login` once first. After that the MCP server finds your token by itself.

**Claude Desktop / Cowork** (`claude_desktop_config.json`), **Cursor** (`.cursor/mcp.json`) and others:

```json
{
  "mcpServers": {
    "devbay": {
      "command": "devbay",
      "args": ["mcp"]
    }
  }
}
```

If you skip `npm link`, you can point the config at the checkout directly: `"command": "node", "args": ["/path/to/devbay-time/bin/devbay.js", "mcp"]`. You can also pass the token through `"env": { "DEVBAY_TOKEN": "..." }`.

**Claude Code:**

```sh
claude mcp add devbay -- devbay mcp
```

Then just ask, for example: *"Report 8h per day this week, but only 6h on Wednesday with the comment 'dentist'"* or *"Which days am I missing in September?"*

| Tool | What it does |
| --- | --- |
| `list_time_reports` | Lists your reports |
| `get_time_report` | Shows a month: every day, holidays, total and `missingWorkdays` |
| `set_hours` | Sets hours and comments for specific days |
| `fill_week` | Fills this or last week's workdays |
| `fill_month` | Fills a month's workdays |

The write tools only return a **preview** until they are called with `confirm: true`. The server's instructions tell the assistant to show you that preview and wait for your OK before saving.

## Scripting (`--json`)

Every command accepts `--json`, which prints structured output on stdout. Errors look like `{"error": {"code": "...", "message": "...", "details": ...}}` and exit with code 1. With `--json`, write commands need either `--yes` (save) or `--dry-run` (preview). Without one of them you get `CONFIRMATION_REQUIRED` together with the preview.

These are the error codes: `NO_TOKEN`, `AUTH`, `NETWORK`, `API`, `NOT_FOUND`, `NO_REPORT`, `MULTIPLE_REPORTS` (the `details.reports` field lists the ids to choose from), `INVALID_CHANGE`, `CONFIRMATION_REQUIRED` and `USAGE`.

## How it works

The BOX API is GraphQL at `https://api.box.developersbay.se/api/v1/graphql` with a Bearer token.

1. `timeReports` lists your reports. devbay picks the one for the month you're working with.
2. `timeReport(id)` fetches the daily entries.
3. `updateTimeReport` sends **all** entries back with only your changed days modified. Other entries, including unspecified hours and different-rate entries, are left untouched.

## Development

```sh
npm test    # unit tests plus end-to-end tests (CLI and MCP) against a fake GraphQL server
```

PRs are welcome.

## License

MIT

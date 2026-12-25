# developers-bay

Report your hours and keep your CV up to date in [Developers Bay](https://developersbay.se) (BOX) from the terminal, or let your AI assistant do it. It works as a **CLI** and as an **MCP server** for Claude, Cursor and similar tools.

```
$ developers-bay week
Time report 17243 (2026-09):
  Mon 2026-09-21  00:00 → 08:00
  Tue 2026-09-22  00:00 → 08:00
  ...
Save? [y/N] y
✔ Saved report 17243 – total 160:00
```

> Unofficial. This project has no affiliation with Developers Bay. It uses the public GraphQL API documented in BOX under **API → API, update Time Report**.

> **You are always personally responsible for your time report.** developers-bay (and any AI assistant using it) only saves hours in the report. It never submits it. Review the report and submit the final version manually in [BOX](https://box.developersbay.se). You can see whether a month is open or closed, but closing it is only done in BOX, since a month closed by mistake has to be reopened by Developers Bay.

## Install

### Which one should I pick?

| Where do you use Claude? | Do this | Time |
| --- | --- | --- |
| **Claude Desktop** (Mac or Windows app) | [Claude Desktop](#claude-desktop-no-terminal-needed): download one file and double-click it | 2 min |
| **Claude Cowork** | [Plugin](#claude-cowork--claude-code-plugin) | 2 min |
| **Claude Code** in your terminal, **Cursor** or **Windsurf** | [One command](#claude-code-cursor-windsurf-and-the-terminal) | 2 min |
| **Claude Code on the web** (claude.ai/code, cloud sessions in the app) | [Cloud sessions](#claude-code-cloud-sessions-claudeaicode) | 5 min |
| The ordinary chat at claude.ai or in the mobile app | Not supported yet. Use one of the above. | |

You can install it in several places. Each place needs your token once.

### Your BOX token

Every route needs a BOX API token. It is personal, it is valid for one year, and it is shown only once when you create it.

1. Open **[your BOX profile](https://box.developersbay.se/profile)** and scroll down to **Access tokens**.
2. Click **Create token** and copy it right away.

On your own computer you don't have to do this first: once developers-bay is installed, tell Claude *"connect Developers Bay"*. Claude opens a small page on your computer, links you to the right place in BOX and lets you paste the token there.

**Never paste the token into a chat.** If you do by mistake, delete it in BOX and create a new one.

### Claude Desktop, no terminal needed

1. Download **[developers-bay.mcpb](https://github.com/mackelito/developers-bay-mcp/releases/latest/download/developers-bay.mcpb)**. Don't have Claude Desktop? [Download it here](https://claude.ai/download).
2. Double-click the file. Claude Desktop opens the installer.
3. Click **Install**. Leave the token field empty if you don't have a token yet.
4. Start a new chat and say *"connect Developers Bay"*. Claude guides you through the token.
5. Test it: *"Which days am I missing this month?"*

Claude Desktop stores the token in your system keychain. Nothing else to install, since Node.js comes with Claude Desktop.

### Claude Cowork / Claude Code plugin

The plugin adds the tools and a skill that teaches Claude the workflow: check the report first, show a preview, and save only after you approve.

- **Cowork:** download **[developers-bay.plugin](https://github.com/mackelito/developers-bay-mcp/releases/latest/download/developers-bay.plugin)** and open it in Cowork, or add it under **Customize → Plugins**.
- **Claude Code:** run these two commands inside Claude Code:
  ```
  /plugin marketplace add mackelito/developers-bay-mcp
  /plugin install developers-bay@developers-bay
  ```

Then run `/developers-bay:connect` (or say *"connect Developers Bay"*) and Claude guides you through the token.

### Claude Code, Cursor, Windsurf, and the terminal

You need [Node.js 18 or later](https://nodejs.org/en/download). Check with `node -v`. Then run:

```sh
npx @mackelito/developers-bay setup
```

`setup` asks for your token, checks that it works, and adds developers-bay to every AI client it finds: Claude Desktop, Claude Code, Cursor and Windsurf. It asks before changing each one and saves a `.bak` of every config file it edits. Restart the AI client afterwards.

To use the CLI a lot, install it globally instead: `npm install -g @mackelito/developers-bay && developers-bay setup`.

<details>
<summary>Manual setup</summary>

Save your token with `npx @mackelito/developers-bay login`, or set `DEVELOPERS_BAY_TOKEN`. The token is stored in `~/.config/developers-bay/config.json` with mode `600`. Then add this to your client's MCP config:

```json
{
  "mcpServers": {
    "developers-bay": { "command": "npx", "args": ["-y", "@mackelito/developers-bay", "mcp"] }
  }
}
```

For Claude Code: `claude mcp add --scope user developers-bay -- npx -y @mackelito/developers-bay mcp`

</details>

### Claude Code cloud sessions (claude.ai/code)

Cloud sessions run on a fresh machine every time, so nothing from your own computer is there. Instead you save your token in your **cloud environment**, once, and Claude runs developers-bay with `npx` in every session that uses that environment. The `claude mcp add` and `setup` commands above don't reach cloud sessions.

1. Create a token in [your BOX profile](#your-box-token).
2. Open **[your cloud environments](https://claude.ai/settings/claude-code#cloud-environments)** (or, at [claude.ai/code](https://claude.ai/code), open the environment menu). Hover over the environment you use and click its **settings icon**.
3. Save the token in **one** of these two ways:

   **A. Network secret (recommended).** The token is stored outside the session, and Claude's commands can't read it.
   1. Select **Network secrets → Add secret**. Keep the type **Bearer**.
   2. Host: `api.box.developersbay.se`
   3. Header `Authorization`, prefix `Bearer`, and paste your token as the **Value**. Click **Add**.
   4. Then select **Environment variables** and add these two lines. The first is a placeholder, not your token: developers-bay needs some value to start, and the network secret replaces it on the way out.
      ```
      DEVELOPERS_BAY_TOKEN=placeholder
      NODE_USE_ENV_PROXY=1
      ```
   5. Click **Save changes**.

   Network secrets need a paid Claude plan and an environment of your own. A shared company environment can only get one from an admin. If you can't add one, use B.

   **B. Environment variable.** Simpler, but anyone who uses the same environment can read the token. Only do this in an environment that is yours alone.
   1. Select **Environment variables** and add one line with your token:
      ```
      DEVELOPERS_BAY_TOKEN=your-token-here
      ```
   2. Click **Save changes**.

4. Start a **new** session in that environment (a session that is already running doesn't see the change) and say:

   > Run `npx -y @mackelito/developers-bay status` and show me which days I'm missing this month.

   Claude runs the CLI directly. To save hours it first shows you a preview (`--dry-run`), and saves with `--yes` once you say OK. See [Usage](#usage) for all commands.

If you get `AUTH`, the token is wrong or expired: create a new one in BOX and replace it in the environment. If you get `NO_TOKEN`, the environment variable is missing, or the session was started before you saved it.

> Route A follows the cloud environment documentation but hasn't been tested end to end with BOX yet. If it fails, please open an issue, and use B in the meantime.

### The ordinary chat at claude.ai and in the mobile app

Not supported yet. The ordinary chat can only use tools that are hosted on the internet, and developers-bay runs on your own computer or in a cloud session. Use Claude Desktop, Cowork or Claude Code instead.

developers-bay is also listed in the [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.mackelito/developers-bay-mcp`, so clients that browse the registry can install it from there.

## Usage

```sh
developers-bay status                  # this month's hours (missing days are marked), open/closed and a link to BOX
developers-bay status 2026-08          # another month
developers-bay set today 8             # today 8h
developers-bay set yesterday 7:30 "Workshop"
developers-bay set 2026-09-24 6 "Dentist"
developers-bay week                    # 8h on every empty workday this week
developers-bay week 7.5 --last         # last week, 7.5h/day
developers-bay fill                    # 8h on every empty workday this month up to today
developers-bay fill 2026-08 --to-end   # a whole month
developers-bay reports                 # list your time reports and whether they are open or closed
developers-bay cvs                     # list your CVs
developers-bay cv                      # show your primary CV (or: developers-bay cv <id>)
developers-bay cv set title "Senior developer"
developers-bay cv skill Kotlin 4       # add a skill or change its level (1–5)
developers-bay cv search skills react  # the names BOX accepts (also roles, industries, languages, working_terms)
developers-bay cv update changes.json  # anything else, in the same JSON format as the update_cv MCP tool
developers-bay cv new en --copy 2527   # a new CV, e.g. an English copy
developers-bay cv primary 2527         # make a CV your primary one
developers-bay cv intro "short"        # let BOX's AI suggest an intro (not saved)
```

Before saving, developers-bay shows what will change and asks you to confirm. Other options:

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

developers-bay is a local MCP server that runs over stdio. Nothing is hosted: your AI client starts it on your own machine (or, in a cloud session, on that session's machine), and your token goes only to BOX. The install instructions above cover setup.

Then just ask, for example: *"Report 8h per day this week, but only 6h on Wednesday with the comment 'dentist'"* or *"Which days am I missing in September?"*

| Tool | What it does |
| --- | --- |
| `connect` | Guided setup: opens a local page where you paste your BOX token |
| `connection_status` | Checks that the token works (never returns it). With `wait_seconds`, waits until the token has been saved on the connect page |
| `list_time_reports` | Lists your reports with status (`open`/`closed`) and a link to each in BOX |
| `get_time_report` | Shows a month: status, link to BOX, every day, holidays, total and `missingWorkdays` |
| `set_hours` | Sets hours and comments for specific days |
| `fill_week` | Fills this or last week's workdays |
| `fill_month` | Fills a month's workdays |
| `list_cvs` | Lists your CVs (the primary one is flagged) |
| `get_cv` | Shows a CV: roles, industries, skills with level, languages, contacts, experiences, qualifications, share links and reviews |
| `search_cv_catalog` | Looks up the skills, roles, industries, languages and years-of-experience options BOX accepts |
| `update_cv` | Changes a CV: texts, primary, skills, languages, roles, industries, contacts, experiences, qualifications |
| `create_cv` | Creates a CV, empty or as a copy of another one |
| `generate_cv_intro` | Lets BOX's AI suggest an intro. The suggestion isn't saved unless you ask for it |

The write tools only return a **preview** until they are called with `confirm: true`. The server's instructions tell the assistant to show you that preview and wait for your OK before saving.

## Scripting (`--json`)

Every command accepts `--json`, which prints structured output on stdout. Errors look like `{"error": {"code": "...", "message": "...", "details": ...}}` and exit with code 1. With `--json`, write commands need either `--yes` (save) or `--dry-run` (preview). Without one of them you get `CONFIRMATION_REQUIRED` together with the preview.

These are the error codes: `NO_TOKEN`, `AUTH`, `NETWORK`, `API`, `NOT_FOUND`, `NO_REPORT`, `MULTIPLE_REPORTS` (the `details.reports` field lists the ids to choose from), `INVALID_CHANGE`, `REPORT_CLOSED` (the month is closed; `details.url` links to it in BOX), `CONFIRMATION_REQUIRED` and `USAGE`.

## How it works

The BOX API is GraphQL at `https://api.box.developersbay.se/api/v1/graphql` with a Bearer token.

1. `timeReports` lists your reports. developers-bay picks the one for the month you're working with.
2. `timeReport(id)` fetches the daily entries.
3. `updateTimeReport` sends **all** entries back with only your changed days modified. Other entries, including unspecified hours and different-rate entries, are left untouched.

For CVs, `updateCv` only changes the fields it is sent, but a list it is sent (skills, experiences and so on) replaces the whole list. developers-bay therefore sends only the fields you change, and always sends a changed list in full with your change applied. BOX API tokens are not allowed to delete CVs or create share links. Do that in BOX.

## Development

```sh
git clone https://github.com/mackelito/developers-bay-mcp.git && cd developers-bay-mcp
npm link             # use your checkout as the global `developers-bay`
npm test             # unit and end-to-end tests (CLI, MCP, setup) against a fake GraphQL server
npm run build        # build the Desktop Extension (.mcpb) and the plugin (.plugin) into dist/
```

To release, bump `version` in package.json and both `version` fields in server.json, commit, then `git tag v0.2.0 && git push --tags`. The release workflow publishes to npm, updates the MCP Registry entry and attaches the `.mcpb` file to a GitHub release. npm publishing uses trusted publishing with staged releases, so no npm token is stored anywhere: the package's settings on npmjs.com name this repo and `release.yml` as its trusted publisher, allowed to stage only. The workflow stages the version and waits; approve it with 2FA under Staged Packages on npmjs.com, and the job then updates the MCP Registry and creates the GitHub release. The repo has to be public (npm provenance and the registry need that).

PRs are welcome.

## License

MIT

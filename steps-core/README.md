# steps-to-specs

Turn plain-text test steps into Playwright specs. Works with a Claude Code skill that probes your pages, writes the
steps, generates the spec and runs it.

```text
I enter "Abdul" in First name
I click "Get OTP"
I should see "Verified"
take a screenshot
```

Steps refer to fields and buttons by their label. The generator resolves each one to a recorded element id, so the spec
doesn't depend on brittle selectors.

## Set up a repo

In the repo root:

```bash
npx steps-to-specs init
```

It asks for your apps (pre-filled from the `*_URL` variables in `.env`) and where to put the Claude skill, then:

- installs `steps-to-specs`, `@playwright/test` and `dotenv`, and downloads Chromium
- adds the `gen`, `gen:list`, `gen:check`, `probe` and `gen:ids` scripts
- writes `steps.config.js`, `playwright.config.js` (if missing), `.env.example`, `.gitignore` entries and `steps/example.txt`
- installs the steps-to-spec skill to `./.claude/skills` or `~/.claude/skills`

It never overwrites an existing file or script, so it is safe to re-run. `--yes` skips the questions, `--dry-run` shows
the plan, `--help` lists the rest.

Then set the URL in `.env`, `npm run probe -- steps/example.txt` to record the pages, and
`npm run gen -- steps/example.txt` to write the spec. Needs Node 18+.

## Commands

| Command | Purpose |
| --- | --- |
| `steps-gen` | Generate specs (`--list-steps`, `--report`, `--check`) |
| `steps-probe` | Run steps against the live app and record pages |
| `steps-ids` | List recorded element ids |
| `steps-migrate` | Convert old recordings to the current format |
| `steps-to-specs init` | Set up a repo |
| `steps-to-specs` | Install or refresh the Claude skill (`--project` for `./.claude/skills`) |

## Docs

Regions, custom dropdowns, OTP inputs, generators, packs and the full config are in the
[reference](https://github.com/Awesomer9561/Automation.Skills/blob/main/steps-core/docs/reference.md).

MIT

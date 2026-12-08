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

It asks for your apps (pre-filled from the `*_URL` variables in `.env*` and `playwright.config.*`), the default app
and where to put the Claude skill, then:

- installs `steps-to-specs`, `@playwright/test` and `dotenv`, and downloads Chromium
- adds the `gen`, `gen:list`, `gen:check`, `probe` and `gen:ids` scripts
- writes `steps.config.js`, `playwright.config.js` (if missing), `.env.example`, `.gitignore` entries and `steps/example.txt`
- installs the steps-to-spec skill to `./.claude/skills` or `~/.claude/skills`

It never overwrites an existing file or script, so it is safe to re-run. Needs Node 18+.

```bash
npx steps-to-specs init --dry-run                     # show the plan, change nothing
npx steps-to-specs init --yes --app admin=ADMIN_URL   # no questions (also the behaviour without a terminal, e.g. CI)
npx steps-to-specs init --help                        # --default-app, --skill project|user|none, --no-install, --no-browsers
```

## Your first test

1. Copy `.env.example` to `.env` and set each app's URL. Add the credentials your steps sign in with (for example
   `ADMIN_EMAIL`, `ADMIN_PASSWORD`). `.env` is gitignored.
2. If an app's header shows the signed-in user, add `identity: ['#that-element']` to that app in `steps.config.js`
   before the first probe. The probe then keeps the name out of `knowledge/`.
3. Write the steps in `steps/<name>.txt`. Secrets come from `.env`, never the steps file:

   ```text
   # test: Owner signs in
   set {email} to env ADMIN_EMAIL
   set {password} to env ADMIN_PASSWORD
   open the portal
   I enter {email} in Email
   I enter {password} in Password
   I click "Sign in"
   I should see "Dashboard"
   ```

4. Probe, generate and run:

   ```bash
   npm run probe -- steps/login.txt   # runs the steps in a browser, records the pages they reach
   npm run gen -- steps/login.txt     # writes tests/login.spec.js (ids only)
   npm run gen:check                  # fails if a spec has drifted from its steps
   npx playwright test
   ```

`npm run gen:list` shows every phrasing you can write. Commit `steps/`, `knowledge/` and `tests/`, so teammates share
the recorded pages.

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

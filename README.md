# Automation.Skills

Shared tooling for the Playwright automation repos: a Claude Code skill, the generator it drives (published on npm as
[`steps-to-specs`](https://www.npmjs.com/package/steps-to-specs)), and the rules each project family adds on top.

Write steps in plain text, get a Playwright spec:

```text
I enter "Abdul" in First name
I click "Get OTP"
I should see "Verified"
take a screenshot
```

## How it works

```text
probe pages ─► write steps ─► generate spec ─► run
```

1. **Probe**: `steps-probe` runs the steps against the live app and records every page and element it reaches.
2. **Write**: steps name fields and buttons by label, not selector.
3. **Generate**: `steps-gen` resolves each label to a recorded id and emits the spec. `gen:check` fails if a spec has
   drifted from its steps.
4. **Run**: the spec is ordinary Playwright.

The `steps-to-spec` skill drives this loop for you. Product-specific steps live in packs under `projects/`, so the
core stays generic.

## Repository layout

```text
skills/steps-to-spec/SKILL.md     the workflow: probe pages -> write steps -> generate -> run
steps-core/                       the generator, published as `steps-to-specs` (also ships the skill)
steps-core/docs/reference.md      full reference: regions, dropdowns, OTP inputs, generators, packs, config
projects/
  _projects/<project>/rules.md    rules shared by a project family (repos whose .crossrepo.json says "project": "<project>")
  _projects/<project>/*.js        optional packs: steps shared by the family (probuy: pack.js, the login for all
                                  portals), listed in each repo's steps.config.js packs
  <repo-folder>/rules.md          rare per-repo overrides; win over the family file
```

Generic behaviour goes in the skill or `steps-core`; anything true only for one product goes under `projects/`.

## Set up a repo

No clone needed. In the root of any automation repo (new or existing):

```bash
npx steps-to-specs init
```

It detects what it can, asks a few questions with those as defaults, shows the plan and applies it:

| Asks | Default |
| --- | --- |
| Apps (`name=ENV_VAR`), the portals a steps file opens | The `*_URL` variables in `.env*` and `playwright.config.*` (`ADMIN_URL` -> `admin`) |
| Default app | The app whose variable `playwright.config`'s `baseURL` reads |
| Load the family pack | Yes, when `.crossrepo.json` names a project and `../Automation.Skills` has its pack |
| Where the Claude skill goes | `./.claude/skills` (committed, so teammates get it); or `~/.claude/skills`; or skip |

Then it installs `steps-to-specs`, `@playwright/test` and `dotenv` (with the repo's npm, yarn or pnpm), adds the `gen`,
`gen:list`, `gen:check`, `probe` and `gen:ids` scripts, writes `steps.config.js`, `playwright.config.js` (if missing),
`.env.example`, the `.gitignore` entries and `steps/example.txt`, downloads Chromium and installs the skill. Existing
files and scripts are never overwritten, so re-running is safe and only fills gaps.

```bash
npx steps-to-specs init --dry-run                     # show the plan, change nothing
npx steps-to-specs init --yes --app admin=ADMIN_URL   # no questions (also the behaviour without a terminal, e.g. CI)
npx steps-to-specs init --help                        # --default-app, --skill project|user|none, --no-install, --no-browsers
```

### Your first test

1. Copy `.env.example` to `.env` and set each app's URL. Add the credentials your steps sign in with (for example
   `ADMIN_EMAIL`, `ADMIN_PASSWORD`). `.env` is gitignored.
2. If an app's header shows the signed-in user, add `identity: ['#that-element']` to that app in `steps.config.js`
   before the first probe. The probe then keeps the name out of `knowledge/` (see
   [privacy](steps-core/docs/reference.md#privacy-no-names-in-knowledge-files)).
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
the recorded pages. See the [reference](steps-core/docs/reference.md) for the rest of the config.

The skill alone is also on the Claude Code plugin marketplace:

```bash
/plugin marketplace add Awesomer9561/Automation.Skills
/plugin install steps-to-spec@automation-skills
```

Needs Node 18+ and Git. Everything runs on Node, so the same `npm run` scripts work in PowerShell, cmd, Git Bash and
zsh. A `.gitattributes` keeps files LF and `gen:check` ignores CRLF, so specs generated on one OS verify on the other.

## Contributing

Clone this repo next to the automation repos (`../Automation.Skills`) to use the team's ProBuy rules and pack, and link
the skill instead of copying it.

macOS / Linux / Git Bash:

```bash
ln -s "$PWD/skills/steps-to-spec" ~/.claude/skills/steps-to-spec
```

Windows (PowerShell; a junction needs no admin rights, unlike symlinks):

```powershell
New-Item -ItemType Junction -Path "$HOME\.claude\skills\steps-to-spec" -Target "$PWD\skills\steps-to-spec"
```

To work on the generator, point a repo at it with `"steps-to-specs": "file:../Automation.Skills/steps-core"`; edits
apply at once. Add the ledger path (`test-data/created.jsonl` by default) to that repo's `.gitignore`.

Releasing: `npm test`, bump `version` in `steps-core/package.json` and `.claude-plugin/*.json`, then `npm publish` from
`steps-core/` (`prepack` copies the skill into the tarball). Merging to `main` with changes under `steps-core/`
triggers the release workflow.

# steps-to-specs reference

Full reference for the generator. For install and a quick start, see the [README](../README.md).

**Contents**
[How it works](#how-it-works) ·
[Writing steps](#writing-steps) ·
[Probe and knowledge files](#probe-and-knowledge-files) ·
[Regions](#regions) ·
[Privacy](#privacy-no-names-in-knowledge-files) ·
[Special inputs](#special-inputs) ·
[Variables and generators](#variables-and-generators) ·
[Packs](#packs) ·
[Config](#config) ·
[Runtime](#runtime) ·
[CLIs](#clis) ·
[Setting up a repo](#setting-up-a-repo) ·
[Developing and releasing](#developing-and-releasing)

## How it works

Nothing in the generator knows about a product or a repo. It reads the consuming repo's `steps.config.js` (found upward
from the working directory) and never imports from the repo, so every automation repo shares one copy.

```text
steps file ─ parse.js ─► compile.js ──► IR ──► emit-playwright.js ─► spec
                            │  registry.js: core phrasings (intents.js) + packs; later layers override,
                            │               two matches in one layer = ambiguity error
                            ├─ resolve.js: "First name" / "Get OTP" -> recorded id, tracking the current page
                            └─ catalog.js: knowledge/pages/<app>/<slug>.json + knowledge/flows/<name>.json
                                           (written by runtime/snapshot.js via `probe`)
```

| Stage | What it does |
| --- | --- |
| **IR** | The op list at the top of `intents.js`. Plain data: ids, values with `{var}`s, helper names. No code. |
| **Emitter** | `emit-playwright.js` is the only Playwright-aware module. Another emitter (e.g. playwright-bdd) could consume the same IR. |
| **Registry** | Layers are core < project family pack < the repo's `steps.pack.js`. A later layer overrides an earlier one. |

## Writing steps

Run `npx steps-gen --list-steps` for the full list of phrasings your repo accepts (core plus packs). The core ones:

| Group | Examples |
| --- | --- |
| Navigation | `open the portal` · `open /orders` · `portal <app>` · `reload page` |
| Fields | `I enter "Abdul" in First name` · `I enter {email} into Email Address` · `I fill Last name with "Khan"` |
| Clicks | `I click "Get OTP"` · `click Sign up` · `I click "Orders" in the sidebar` · `I click {orderNumber}` |
| Choices | `I check Terms and conditions` · `I select "Riyadh" in City` · `choose "Monthly" from Plan` |
| Files | `I upload "documents/file.pdf" in Commercial document` · `upload #file-input-id "documents/file.pdf"` |
| Waits | `I wait till "Saved" appears [in the toast] [up to 30 seconds]` · `I wait till page loads` · `I wait till network is idle` · `I wait till url /dashboard` |
| Checks | `I should see "Welcome"` · `expect text "Saved" in the modal` · `expect visible #id` · `expect hidden #id` · `expect url /dashboard` |
| Capture | `take a screenshot "after login"` · `snapshot "page-name"` |
| Data | `set {name} to unique "text"` · `set {name} to env VAR_NAME` · `set {name} to random name` · `record supplier-account {email}` |

Notes:

- Most steps accept a few alternative wordings (`appears`/`shows`/`is visible`, `until`/`for`). `--list-steps` shows them.
- Steps by label or text are resolved through the catalog (see below). Steps by id (`click #element-id`) skip resolution.
- **Screenshots** are full page and saved to `test-results/screenshots/<name>.png`. Unnamed ones are numbered by time.
- `set {name} to env VAR_NAME` is for credentials and other secrets. The test fails if the variable is not set.
- `record <type> {var}` appends data the test created to the repo's local ledger. Add the ledger path
  (`test-data/created.jsonl` by default) to `.gitignore`.

## Probe and knowledge files

`gen` resolves label/text steps through the **catalog**. `probe` (compile with `{ probe: true }`) looks them up in the
live page instead (`runtime/labels.js`) and records every page it reaches (`autoSnapshot`).

| File | Contents |
| --- | --- |
| `knowledge/pages/<app>/<slug>.json` | One record per app + path, shared by all steps files. Created on first sight, updated in place afterwards. |
| `knowledge/flows/<name>.json` | What belongs to one steps file: pages visited in order, and the names its steps resolved. This is what lets `gen` resolve a name used on several pages. |

In a page record:

- Wizard steps and dialogs at that path are its `states`. Each element lists the states it is in (`in`) and visible in (`vis`).
- The probe finds buttons, links and options/tabs first, then any element with the text, then cards by id.
- It records which id each name hit (the flow's `names`), clickable cards (`clickable`), and card families (`cards`:
  sibling ids differing only in the last part, e.g. `orders-list-<order>`). So `I click {orderNumber}` becomes
  `[id="orders-list-<value>" i]`.

A steps file that was never probed can still use pages other files recorded. `npx steps-migrate` converts old
`<name>-NN.json` recordings.

**Probe isolation.** `steps-probe` runs under a temporary config (`_probe.playwright.config.js`, removed afterwards)
built from the repo's `playwright.config.*` minus its run setup: `projects`/`dependencies` (e.g. login setup specs),
`globalSetup`/`globalTeardown`, a saved `storageState` and retries. A probe always starts logged out.

## Regions

Every probed element is tagged with the part of the layout it sits in (`region`: `modal`, `toast`, `sidebar`, `header`,
else `main`), by CSS selector, first match wins (`regions.js`).

- **Defaults:** `[role=dialog]`, `aside`, `header`.
- **Overrides**, in this order: a pack's `regions`, the config's `regions`, then `apps.<app>.regions`. `null` switches
  one off for a portal.
- **In a step**, narrow a name with `in the <region>` ("the" is optional) on click, check, select and enter:
  `I click "Orders" in the sidebar`, `I enter "x" in Search in the app header`.
- **Text checks** take it too, scoped to that part of the page: `I should see "English" in the header`,
  `expect text "Saved" in the modal`, `I wait till "Saved" appears in the toast`,
  `I wait till "Confirm" disappears in the modal`.
- The same text in two regions, with no region given, is an ambiguity error that names the regions.
- Pages recorded before regions existed carry no `region`. Re-probe them.

## Privacy: no names in knowledge files

Knowledge files are committed, so they must not contain real people's names.

- A snapshot records button text only when it is one line. An avatar/name/role block is skipped.
- `identity` lists CSS selectors of the elements that show who is signed in (from a pack, the config, or
  `apps.<app>.identity`, e.g. `'#topbar-account-name'`). Those elements record no text, and every word of the name is
  replaced by `*` in headings, button text and labels.
- A portal whose header shows the user **must** list that element in `identity` before its first probe.

## Special inputs

**Custom dropdowns** (shadcn/Radix `button[role=combobox]`): `I select "Pending" in Client Order Filter`.

- The dropdown is found by its title: the `<label>` beside it, or its `aria-label`/`title`.
- `gen` emits a click on the trigger's id, then picks the option by its text when the test runs, so the text may be a `{var}`.
- Option text is never recorded, since it can be real data. The probe opens the dropdown and clicks the option but does
  not snapshot it.
- Native `<select>` is unchanged.

**Split inputs** (OTP boxes), resolved by the boxes' labels:

- `I enter OTP "2024"` fills one character per box.
- `I enter 2 in OTP field 1` fills one box (`field|box|digit|input|cell N`). A `{var}` here must be one character.

## Variables and generators

`set {name} to random <kind>` creates a value. The core has `random name`: 8 letters, first one capital, new every run,
for First/Last Name fields that reject digits.

Packs add more kinds under `generators`:

| Form | Produces |
| --- | --- |
| `{ fn }` | Calls a helper |
| `{ unique, digits }` | A unique value with appended digits |
| `{ env }` | The value of an environment variable |
| `{ letters, capitalize? }` | Random letters, optionally capitalised |

## Packs

A pack adds steps for a product or a team: `{ name, phrasings, generators, autoVars, regions }`.

A phrasing is:

```js
{ usage, pattern, build(match, ctx) -> op[] }
```

- `ctx` is `{ app, addWait(ms), generator(name), error(msg) }`.
- Helpers are referenced by name and mapped to files by the repo's `helpers` config:

  ```js
  { op: 'call', fn: 'LoginPage', construct: [PAGE], method: 'login', args: [] }
  ```

- Layers: core < project family pack (`../projects/_projects/<project>/pack.js`) < the repo's `steps.pack.js`.
  Two matches inside one layer are an ambiguity error.

Packs are not part of the npm package. The ProBuy pack lives in the `Automation.Skills` repo and is listed in each
repo's `packs`.

## Config

`steps.config.js` keys:

| Key | Meaning |
| --- | --- |
| `apps` | `{ name: { urlEnv: 'ENV_VAR_WITH_ROOT_URL' } }`. Per-app `regions` and `identity` also go here. |
| `defaultApp` | App used when a steps file does not say `portal <name>`. |
| `packs` | Packs to load, e.g. `require('./steps.pack')` or a family pack. |
| `helpers` | Helper name -> repo module exporting it. |
| `testsDir` | Where specs are written. |
| `knowledgeDir` | Where `pages/` and `flows/` live. |
| `ledger` | Path of the local ledger. |
| `regions`, `identity` | Defaults for every app. |
| `timeouts` | Optional timeout overrides. |

Runs use whatever the app URL variables hold.

## Runtime

Generated specs import `steps-to-specs/runtime/...`:

| Module | Role |
| --- | --- |
| `snapshot.js` | Probe snapshots. A no-op unless `PROBE=1`. |
| `labels.js` | Probe-only lookups by label/text. |
| `ledger.js` | `recordCreated(type, key)` appends to the repo's local ledger. Loads the repo's own `@playwright/test`. |

## CLIs

| Command | Purpose |
| --- | --- |
| `steps-gen` | Generate specs. `steps-gen <file.steps.txt> [--out <spec>] [--force] [--report]`, or `--list-steps` / `--check`. Without `--force` an existing spec is not overwritten. |
| `steps-probe` | Run steps against the live app and record pages. |
| `steps-ids` | List recorded element ids. |
| `steps-migrate` | Convert old recordings. |
| `steps-to-specs init` | Set up a repo (see below). `--yes`, `--app name[=ENV_VAR]`, `--default-app`, `--skill project\|user\|none`, `--no-install`, `--no-browsers`, `--dry-run`. |
| `steps-to-specs` | Install or refresh the Claude skill (`--project` for `./.claude/skills`). |

## Setting up a repo

`npx steps-to-specs init` in the repo root does all of this. It asks for the apps, default app, family pack and skill
location, using what it detects as defaults, and adds only what is missing:

| Creates or updates | Contents |
| --- | --- |
| `package.json` | Created if missing. The scripts below; existing scripts with the same name are kept and reported. |
| dependencies | `steps-to-specs`, `@playwright/test` (dev) and `dotenv` (generated specs load `.env` with it), via npm, yarn or pnpm by lockfile. Then `playwright install chromium`. |
| `steps.config.js` | Only if missing. Apps, default app, and the family pack (with its helpers) when `.crossrepo.json` names a project and `../Automation.Skills` has it. |
| `playwright.config.js` | Only if no `playwright.config.*`. Loads `.env`, `testDir: './tests'`, Desktop Chrome. `.mjs` in an ESM package. |
| `.env.example` | Created, or the missing URL variables appended. |
| `.gitignore` | `node_modules/`, `.env`, `test-results/`, `playwright-report/`, the ledger and the probe's temporary files, unless already ignored (checked with `git check-ignore`). |
| `steps/example.txt` | Only when `steps/` is empty: opens the default app and takes a screenshot. |
| the skill | `./.claude/skills/steps-to-spec` or `~/.claude/skills/steps-to-spec`. |

Without a terminal (CI, or Claude running it) or with `--yes`, it asks nothing and takes the defaults.

After init, before the first probe:

- `.env`: copy `.env.example` and set each app's URL. Credentials go here too. `.env.example` only lists the URL
  variables, so add the names your steps read with `set {x} to env NAME`.
- `identity`: for each app whose header shows the signed-in user, set `apps.<name>.identity` (see
  [privacy](#privacy-no-names-in-knowledge-files)).

Then `npm run probe -- steps/<name>.txt`, `npm run gen -- steps/<name>.txt`, `npm run gen:check` and
`npx playwright test`.

By hand, the same setup is:

```bash
npm i -D steps-to-specs @playwright/test && npm i dotenv
npx steps-to-specs            # copies the steps-to-spec skill to ~/.claude/skills (--project: ./.claude/skills)
```

```jsonc
// package.json
"scripts": {
  "gen": "steps-gen",
  "gen:list": "steps-gen --list-steps",
  "gen:check": "steps-gen --check",
  "probe": "steps-probe",
  "gen:ids": "steps-ids"
}
```

```js
// steps.config.js (minimal)
module.exports = {
    apps: { web: { urlEnv: 'WEB_URL' } },          // `portal <name>`; urlEnv: env var holding the root URL
    defaultApp: 'web',
    packs: [],                                      // e.g. require('./steps.pack') or a family pack
    helpers: {},                                    // helper name -> repo module exporting it
};
```

Repos that used the old package name (`steps-core`) must switch the dependency and run `npm run gen -- --force` once
per spec.

## Developing and releasing

Working on the generator: clone `Automation.Skills` and use
`"steps-to-specs": "file:../Automation.Skills/steps-core"`. `npm install` links the package so edits apply at once.

Releasing: `npm test`, bump `version` in `steps-core/package.json` and `.claude-plugin/*.json`, then `npm publish` from
`steps-core/` (`prepack` copies the skill into the tarball).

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

## Install

```bash
npm i -D steps-to-specs
npx steps-to-specs        # installs the steps-to-spec Claude skill to ~/.claude/skills (--project: ./.claude/skills)
```

Needs Node 18+ and `@playwright/test` >= 1.40.

## Set up a repo

Add scripts to `package.json`:

```jsonc
"scripts": {
  "gen": "steps-gen",
  "gen:check": "steps-gen --check",
  "probe": "steps-probe"
}
```

Add a minimal `steps.config.js`:

```js
module.exports = {
    apps: { web: { urlEnv: 'WEB_URL' } },   // env var holding the app's root URL
    defaultApp: 'web',
    packs: [],
    helpers: {},
};
```

Then `npm run probe` to record the pages a steps file visits, and `npm run gen` to write the spec.

## Commands

| Command | Purpose |
| --- | --- |
| `steps-gen` | Generate specs (`--list-steps`, `--report`, `--check`) |
| `steps-probe` | Run steps against the live app and record pages |
| `steps-ids` | List recorded element ids |
| `steps-migrate` | Convert old recordings to the current format |
| `steps-to-specs` | Install the Claude skill |

## Docs

Regions, custom dropdowns, OTP inputs, generators, packs and the full config are in the
[reference](https://github.com/Awesomer9561/Automation.Skills/blob/main/steps-core/docs/reference.md).

MIT

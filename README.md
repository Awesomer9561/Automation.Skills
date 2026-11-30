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

## Install

No clone needed. Either way you get the `steps-to-spec` skill; the generator is the npm package.

```bash
# A) npm: the package plus a one-line skill installer (macOS, Linux, Windows; copies, no symlinks)
npm i -D steps-to-specs        # in each automation repo
npx steps-to-specs             # installs the skill to ~/.claude/skills  (add --project for ./.claude/skills)

# B) Claude Code plugin marketplace (skill only; still `npm i -D steps-to-specs` in each repo)
/plugin marketplace add Awesomer9561/Automation.Skills
/plugin install steps-to-spec@automation-skills
```

Needs Node 18+ and Git. Everything runs on Node, so the same `npm run` scripts work in PowerShell, cmd, Git Bash and
zsh. A `.gitattributes` keeps files LF and `gen:check` ignores CRLF, so specs generated on one OS verify on the other.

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

Then `npm install`, `npm run probe`, `npm run gen`. See the [reference](steps-core/docs/reference.md) for the rest of the config.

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

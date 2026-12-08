#!/usr/bin/env node
// The `steps-to-specs` command: sets up a repo, or installs the steps-to-spec Claude skill, so nobody has to clone the repo.
//
//   npx steps-to-specs init [--yes] [...]           set up this repo: dependencies, scripts, steps.config.js, skill (see cli/init.js)
//   npx steps-to-specs                              install the skill to ~/.claude/skills/steps-to-spec (every project)
//   npx steps-to-specs install --project            install it to ./.claude/skills/steps-to-spec (this repo only, commit it)
//   npx steps-to-specs uninstall [--project]
//
// Re-run after upgrading the package to refresh the skill.

const { NAME, installSkill, uninstallSkill } = require('./skill');

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('-')));
const command = args.find((a) => !a.startsWith('-')) || 'install';
const help = flags.has('--help') || flags.has('-h');

if (command === 'init' || command === 'setup') {
    require('./init').main(args.filter((a, i) => i !== args.indexOf(command))).then(
        (code) => process.exit(code),
        (err) => { console.error(`steps-to-specs init: ${err.message}`); process.exit(1); },
    );
} else if (help || !['install', 'uninstall'].includes(command)) {
    console.log('usage: steps-to-specs init [--yes] [--app name=ENV_VAR] [--skill project|user|none] [--dry-run] [--no-install]');
    console.log('       steps-to-specs [install|uninstall] [--project]');
    process.exit(help ? 0 : 1);
} else {
    const where = flags.has('--project') ? 'project' : 'user';
    if (command === 'uninstall') {
        console.log(`removed ${uninstallSkill(where)}`);
    } else {
        try {
            const target = installSkill(where);
            const { version } = require('../package.json');
            console.log(`installed ${NAME} (steps-to-specs ${version}) -> ${target}`);
            console.log('Next: in each automation repo, run `npx steps-to-specs init` to add the package, scripts and steps.config.js.');
        } catch (err) {
            console.error(err.message);
            process.exit(1);
        }
    }
}

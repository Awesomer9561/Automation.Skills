// Copies the steps-to-spec Claude skill out of this package. Used by `steps-to-specs install` and `steps-to-specs init`.
//
// A copy, not a symlink: works the same on macOS, Linux and Windows without admin rights.

const fs = require('fs');
const os = require('os');
const path = require('path');

const NAME = 'steps-to-spec';
const pkgRoot = path.join(__dirname, '..');

// Packed: ./skill. Running from the repo checkout: ../skills/steps-to-spec.
const skillSource = () => [path.join(pkgRoot, 'skill'), path.join(pkgRoot, '..', 'skills', NAME)]
    .find((p) => fs.existsSync(path.join(p, 'SKILL.md')));

// where: 'project' (<cwd>/.claude/skills, committed with the repo) or 'user' (~/.claude/skills, every repo).
const skillTarget = (where, cwd = process.cwd()) =>
    path.join(where === 'project' ? path.join(cwd, '.claude', 'skills') : path.join(os.homedir(), '.claude', 'skills'), NAME);

// Replaces what is there: an older copy, or a symlink/junction from the old clone-based setup (removing a link leaves
// the clone it pointed at untouched). Returns the target path.
function installSkill(where, cwd) {
    const source = skillSource();
    if (!source) throw new Error('steps-to-specs: the skill files are missing from this install.');
    const target = skillTarget(where, cwd);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(source, target, { recursive: true });
    return target;
}

// Removes a copy, or just the link if it is a symlink/junction.
function uninstallSkill(where, cwd) {
    const target = skillTarget(where, cwd);
    fs.rmSync(target, { recursive: true, force: true });
    return target;
}

module.exports = { NAME, skillTarget, installSkill, uninstallSkill };

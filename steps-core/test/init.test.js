// `steps-to-specs init`: detection, the files it writes, and that a second run changes nothing.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const init = require('../cli/init');
const { generate } = require('..');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'steps-init-'));
const write = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');

// Runs init without questions, installs or skill, and returns what it printed.
async function runInit(root, args = []) {
    const out = [];
    const log = console.log;
    console.log = (...a) => out.push(a.join(' '));
    try {
        const code = await init.main(['--yes', '--no-install', '--skill', 'none', ...args], { root, interactive: false });
        return { code, out: out.join('\n') };
    } finally {
        console.log = log;
    }
}

test('--app takes name=ENV_VAR, defaults the variable to NAME_URL, and rejects bad names', () => {
    assert.deepEqual(init.parseApps('admin=ADMIN_URL, supplier'), [
        { name: 'admin', urlEnv: 'ADMIN_URL' },
        { name: 'supplier', urlEnv: 'SUPPLIER_URL' },
    ]);
    assert.throws(() => init.parseApps('my-app'), /letters, digits or _/);
    assert.throws(() => init.parseArgs(['--skill', 'everywhere']), /project, user or none/);
    assert.deepEqual(init.parseArgs(['--app=web', '-y']).apps, [{ name: 'web', urlEnv: 'WEB_URL' }]);
});

test('detects apps from env files, the default app from baseURL, and the family pack', () => {
    const parent = tmp();
    const root = path.join(parent, 'Shop.Automation');
    write(root, '.env', 'export ADMIN_URL=https://a\nSUPPLIER_URL=https://s\nPASSWORD=x\n');
    write(root, '.env.example', 'BASE_URL=\n');
    write(root, 'playwright.config.js', 'module.exports = { use: { baseURL: process.env.SUPPLIER_URL } };');
    write(root, '.crossrepo.json', '{"project": "shop"}');
    write(parent, 'Automation.Skills/projects/_projects/shop/pack.js', 'module.exports = {};');

    const det = init.detect(root);
    assert.deepEqual(det.apps, [
        { name: 'web', urlEnv: 'BASE_URL' },
        { name: 'admin', urlEnv: 'ADMIN_URL' },
        { name: 'supplier', urlEnv: 'SUPPLIER_URL' },
    ]);
    assert.strictEqual(det.defaultApp, 'supplier');
    assert.deepEqual(det.familyPack, { project: 'shop', require: '../Automation.Skills/projects/_projects/shop/pack' });
    assert.strictEqual(det.playwrightConfig, 'playwright.config.js');
    assert.strictEqual(det.pm, 'npm');
});

test('sets up an empty folder, and the sample steps file compiles with the written config', async () => {
    const root = tmp();
    const { code } = await runInit(root, ['--app', 'shop=SHOP_URL']);
    assert.strictEqual(code, 0);

    const pkg = JSON.parse(read(root, 'package.json'));
    assert.strictEqual(pkg.scripts.gen, 'steps-gen');
    assert.strictEqual(pkg.scripts.probe, 'steps-probe');
    assert.match(read(root, 'playwright.config.js'), /require\('dotenv'\)\.config\(\{ quiet: true \}\)/);
    assert.strictEqual(read(root, '.env.example').split('\n')[1], 'SHOP_URL=');
    assert.match(read(root, '.gitignore'), /^\.env$/m);
    assert.match(read(root, '.gitignore'), /^\/test-data\/created\.jsonl$/m);

    const config = require(path.join(root, 'steps.config.js'));
    assert.deepEqual(config.apps, { shop: { urlEnv: 'SHOP_URL' } });
    assert.strictEqual(config.defaultApp, 'shop');
    const { errors, unmatched, code: spec } = generate(path.join(root, 'steps', 'example.txt'), { ...config, root, abs: (p) => path.resolve(root, p) });
    assert.deepEqual([errors, unmatched], [[], []]);
    assert.match(spec, /process\.env\.SHOP_URL/);
});

test('a second run changes nothing, and existing scripts and files are kept', async () => {
    const root = tmp();
    write(root, 'package.json', '{\n    "name": "x",\n    "scripts": { "probe": "my-probe" }\n}\n');
    write(root, 'steps/login.txt', 'open the portal\n');
    await runInit(root);
    assert.strictEqual(JSON.parse(read(root, 'package.json')).scripts.probe, 'my-probe');
    assert.match(read(root, 'package.json'), /^ {4}"name"/m, 'keeps the 4-space indent');
    assert.ok(!fs.existsSync(path.join(root, 'steps', 'example.txt')), 'no sample in a repo that already has steps');

    const files = ['package.json', 'steps.config.js', 'playwright.config.js', '.env.example', '.gitignore'];
    const before = files.map((f) => read(root, f));
    const { out } = await runInit(root);
    assert.match(out, /Nothing to do/);
    assert.deepEqual(files.map((f) => read(root, f)), before);
});

test('.gitignore lines already covered in a git repo are not added again', { skip: spawnSync('git', ['--version']).status !== 0 }, () => {
    const root = tmp();
    spawnSync('git', ['init', '-q'], { cwd: root });
    write(root, '.gitignore', 'node_modules\n/test-data\n.env*\n');
    const missing = init.missingGitignore(root, true, init.gitignoreEntries('tests', 'test-data/created.jsonl'));
    assert.deepEqual(missing, ['test-results/', 'playwright-report/', '/_probe.playwright.config.js', '/tests/_probe_*.spec.js']);
});

test('an ESM package gets an ESM playwright config', () => {
    const text = init.renderPlaywrightConfig({ module: true });
    assert.match(text, /^import dotenv from 'dotenv';$/m);
    assert.match(text, /^export default defineConfig\(\{$/m);
});

test('an unreadable package.json stops init instead of being replaced', async () => {
    const root = tmp();
    write(root, 'package.json', '{ "name": "x", ');
    await assert.rejects(runInit(root), /package\.json is not valid JSON/);
    assert.strictEqual(read(root, 'package.json'), '{ "name": "x", ');
});

test('a family pack whose name is not an identifier still writes a config that loads', async () => {
    const parent = tmp();
    const root = path.join(parent, 'Repo');
    write(root, '.crossrepo.json', '{"project": "pro-buy"}');
    write(parent, 'Automation.Skills/projects/_projects/pro-buy/pack.js', 'module.exports = { name: "pro-buy", phrasings: [], helpers: { H: "./h" } };');
    await runInit(root);
    const config = require(path.join(root, 'steps.config.js'));
    assert.deepEqual(config.helpers, { H: './h' });

    write(root, '.crossrepo.json', '{"project": "../escape"}');
    assert.strictEqual(init.detect(root).familyPack, null);
});

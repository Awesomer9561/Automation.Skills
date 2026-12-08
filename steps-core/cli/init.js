// `npx steps-to-specs init`: sets up the repo in the working directory for steps-to-specs.
//
//   npx steps-to-specs init                          asks a few questions, with what it detected as the defaults
//   npx steps-to-specs init --yes                    no questions: takes the detected defaults (also when not run in a terminal)
//     --app admin=ADMIN_URL --app supplier         apps for steps.config.js (name=ENV_VAR; the variable defaults to NAME_URL)
//     --default-app admin                          app used when a steps file does not say `portal <name>`
//     --skill project|user|none                    where the steps-to-spec skill goes (default: project, ./.claude/skills)
//     --no-install                                 write the files only: no package install, no browser download
//     --no-browsers                                install packages but skip `playwright install chromium`
//     --dry-run                                    print what it would do and change nothing
//
// Detects: app URL variables (*_URL in .env, .env.example, .env.* and playwright.config.*), the default app (the
// variable playwright.config's baseURL reads), the project family pack (.crossrepo.json "project" plus a clone of
// Automation.Skills next to the repo) and the package manager (lockfile).
//
// Safe to re-run: it adds what is missing and never overwrites a file or a script that already exists.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { installSkill, skillTarget } = require('./skill');
const { playwrightCommand } = require('./playwright');

const SCRIPTS = {
    gen: 'steps-gen',
    'gen:list': 'steps-gen --list-steps',
    'gen:check': 'steps-gen --check',
    probe: 'steps-probe',
    'gen:ids': 'steps-ids',
};
const DEPS = [
    { name: 'steps-to-specs', dev: true },
    { name: '@playwright/test', dev: true },
    { name: 'dotenv', dev: false },   // generated specs and playwright.config load .env with it
];
const DEFAULTS = { testsDir: 'tests', knowledgeDir: 'knowledge', ledger: 'test-data/created.jsonl' };
const PW_CONFIGS = ['js', 'ts', 'mjs', 'cjs'].map((e) => `playwright.config.${e}`);
const SAMPLE_STEPS = 'steps/example.txt';

// ---------------------------------------------------------------------------------------------------------------------
// Arguments

function parseArgs(argv) {
    const opts = { yes: false, dryRun: false, install: true, browsers: true, skill: undefined, apps: [], defaultApp: undefined, help: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const [flag, inline] = a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
        const value = () => (inline !== undefined ? inline : argv[++i]);
        switch (flag) {
            case '--yes': case '-y': opts.yes = true; break;
            case '--dry-run': opts.dryRun = true; break;
            case '--no-install': opts.install = false; break;
            case '--no-browsers': opts.browsers = false; break;
            case '--help': case '-h': opts.help = true; break;
            case '--skill': opts.skill = value(); break;
            case '--default-app': opts.defaultApp = value(); break;
            case '--app': opts.apps.push(...parseApps(value())); break;
            default: throw new Error(`unknown option ${a} (see --help)`);
        }
    }
    if (opts.skill !== undefined && !['project', 'user', 'none'].includes(opts.skill)) {
        throw new Error(`--skill must be project, user or none (got "${opts.skill}")`);
    }
    return opts;
}

// "admin=ADMIN_URL, supplier" -> [{ name: 'admin', urlEnv: 'ADMIN_URL' }, { name: 'supplier', urlEnv: 'SUPPLIER_URL' }]
function parseApps(text) {
    if (!text) throw new Error('--app needs a value, e.g. --app admin=ADMIN_URL');
    return text.split(',').map((s) => s.trim()).filter(Boolean).map((part) => {
        const [name, urlEnv = `${name.toUpperCase()}_URL`] = part.split('=').map((s) => s.trim());
        if (!/^\w+$/.test(name)) throw new Error(`app name "${name}" must be letters, digits or _ (it is used as \`portal ${name}\`)`);
        if (!/^[A-Za-z_]\w*$/.test(urlEnv)) throw new Error(`"${urlEnv}" is not a valid environment variable name`);
        return { name, urlEnv };
    });
}

// ---------------------------------------------------------------------------------------------------------------------
// Detection (reads only)

const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const readJson = (file) => { const t = readText(file); try { return t === null ? null : JSON.parse(t); } catch { return null; } };

function envKeys(text) {
    return (text || '').split(/\r?\n/).map((l) => l.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/)).filter(Boolean).map((m) => m[1]);
}

// BASE_URL / APP_URL say nothing about the app, so they become `web`.
const appNameOf = (urlEnv) => {
    const prefix = urlEnv.replace(/_URL$/, '').toLowerCase();
    return ['base', 'app', ''].includes(prefix) ? 'web' : prefix;
};

function detect(root) {
    const pkgFile = path.join(root, 'package.json');
    const pkg = readJson(pkgFile);
    if (!pkg && fs.existsSync(pkgFile)) throw new Error('package.json is not valid JSON; fix it and run init again (nothing changed)');
    const playwrightConfig = PW_CONFIGS.find((f) => fs.existsSync(path.join(root, f)));
    const pwText = playwrightConfig ? readText(path.join(root, playwrightConfig)) : '';

    // App URL variables, in the order found: env files first, then the playwright config.
    const envFiles = ['.env.example', '.env.sample', '.env',
        ...fs.readdirSync(root).filter((f) => /^\.env\.[\w.-]+$/.test(f) && !['.env.example', '.env.sample'].includes(f)).sort()];
    const vars = [...envFiles.flatMap((f) => envKeys(readText(path.join(root, f)))),
        ...[...pwText.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1])];
    const apps = [];
    for (const urlEnv of new Set(vars.filter((v) => /^[A-Z][A-Z0-9_]*_URL$/.test(v)))) {
        const name = appNameOf(urlEnv);
        if (!apps.some((a) => a.name === name)) apps.push({ name, urlEnv });
    }
    const baseUrlVar = (pwText.match(/baseURL\s*:\s*process\.env\.(\w+)/) || [])[1];
    const defaultApp = (apps.find((a) => a.urlEnv === baseUrlVar) || apps[0] || {}).name;

    // Project family pack: .crossrepo.json "project" + a clone of Automation.Skills next to this repo.
    // The name is used in a path and in generated code, so only a plain folder name counts.
    const raw = (readJson(path.join(root, '.crossrepo.json')) || {}).project;
    const project = typeof raw === 'string' && /^[\w-]+$/.test(raw) ? raw : null;
    const packFile = project && path.join(root, '..', 'Automation.Skills', 'projects', '_projects', project, 'pack.js');
    const familyPack = packFile && fs.existsSync(packFile) ? { project, require: `../Automation.Skills/projects/_projects/${project}/pack` } : null;

    const pm = fs.existsSync(path.join(root, 'pnpm-lock.yaml')) ? 'pnpm' : fs.existsSync(path.join(root, 'yarn.lock')) ? 'yarn' : 'npm';
    const deps = { ...(pkg && pkg.dependencies), ...(pkg && pkg.devDependencies) };

    // An existing steps.config.js is kept; its apps feed .env.example and the sample steps file.
    let existingConfig = null;
    let configError = null;
    if (fs.existsSync(path.join(root, 'steps.config.js'))) {
        try {
            existingConfig = require(path.join(root, 'steps.config.js'));
        } catch (err) {
            existingConfig = {};   // still kept as it is; defaults are used for the rest
            configError = err.message.split('\n')[0];
        }
    }

    const stepsDir = path.join(root, 'steps');
    return {
        root,
        pkg,
        pm,
        deps,
        apps,
        defaultApp,
        familyPack,
        playwrightConfig,
        existingConfig,
        configError,
        hasSteps: fs.existsSync(stepsDir) && fs.statSync(stepsDir).isDirectory() && fs.readdirSync(stepsDir).length > 0,
        isModule: !!(pkg && pkg.type === 'module'),
        isGit: spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, stdio: 'ignore' }).status === 0,
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// Rendering (pure)

const jsKey = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

function renderConfig({ apps, defaultApp, familyPack }) {
    const lines = [
        '// Configuration for the steps -> spec pipeline (steps-to-specs). Everything repo-specific lives here and in knowledge/.',
        '// Full reference: https://github.com/Awesomer9561/Automation.Skills/blob/main/steps-core/docs/reference.md#config',
        '',
    ];
    // `probuy` reads better than `pack`, but only a valid identifier can be the variable's name.
    const packVar = familyPack && (/^[A-Za-z_$][\w$]*$/.test(familyPack.project) ? familyPack.project : 'pack');
    if (familyPack) lines.push(`const ${packVar} = require('${familyPack.require}');`, '');
    lines.push(
        'module.exports = {',
        `    testsDir: '${DEFAULTS.testsDir}',`,
        `    knowledgeDir: '${DEFAULTS.knowledgeDir}',`,
        '    // local record of data the tests created (gitignored)',
        `    ledger: '${DEFAULTS.ledger}',`,
        '',
        "    // `portal <name>` switches app; urlEnv is the .env variable holding the app's root URL.",
        "    // A portal whose header shows the signed-in user needs identity: ['#that-element'] before its first probe.",
        '    apps: {',
        ...apps.map((a) => `        ${jsKey(a.name)}: { urlEnv: '${a.urlEnv}' },`),
        '    },',
        `    defaultApp: '${defaultApp}',`,
        '',
    );
    if (familyPack) {
        lines.push(
            `    // ${familyPack.project} steps shared by the project family, then (if ever needed) this repo's own steps.pack.js`,
            `    packs: [${packVar}],`,
            '',
            '    // helper name -> repo module exporting it; generated specs import them from here',
            `    helpers: { ...${packVar}.helpers },`,
        );
    } else {
        lines.push(
            "    // phrasings beyond the core, e.g. require('./steps.pack')",
            '    packs: [],',
            '',
            '    // helper name -> repo module exporting it; generated specs import them from here',
            '    helpers: {},',
        );
    }
    lines.push('};', '');
    return lines.join('\n');
}

function renderPlaywrightConfig({ module }) {
    const body = [
        'export default defineConfig({',
        "    testDir: './tests',",
        '    timeout: 120000,',
        '    forbidOnly: !!process.env.CI,',
        '    retries: process.env.CI ? 2 : 0,',
        "    reporter: 'html',",
        '    use: {',
        "        screenshot: 'only-on-failure',",
        "        trace: 'retain-on-failure',",
        '    },',
        "    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],",
        '});',
        '',
    ];
    const head = module
        ? ["import dotenv from 'dotenv';", "import { defineConfig, devices } from '@playwright/test';", '', 'dotenv.config({ quiet: true });']
        : ["require('dotenv').config({ quiet: true });", "const { defineConfig, devices } = require('@playwright/test');"];
    if (!module) body[0] = 'module.exports = defineConfig({';
    return ['// @ts-check', '// Generated by `npx steps-to-specs init`. See https://playwright.dev/docs/test-configuration', ...head, '', ...body].join('\n');
}

function renderEnvExample(apps) {
    return [
        "# Root URL of each app in steps.config.js (apps.<name>.urlEnv). Copy this file to .env and fill them in; .env is gitignored.",
        ...apps.map((a) => `${a.urlEnv}=`),
        '',
    ].join('\n');
}

function renderSampleSteps(app) {
    return [
        `# test: ${app} portal opens`,
        '# Record the pages it reaches:  npm run probe -- steps/example.txt',
        '# Then write the spec:          npm run gen -- steps/example.txt',
        '# Name fields by their label and buttons by their text, e.g. I enter "Abdul" in First name / I click "Sign up".',
        '# npm run gen:list shows every step you can write.',
        'open the portal',
        'I wait till page loads',
        'take a screenshot "home"',
        '',
    ].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// Plan: the list of changes, each with a description and a run(). Nothing is written until the plan is applied.

function gitignoreEntries(testsDir, ledger) {
    return [
        { line: 'node_modules/', sample: 'node_modules/x' },
        { line: '.env', sample: '.env' },
        { line: 'test-results/', sample: 'test-results/x' },
        { line: 'playwright-report/', sample: 'playwright-report/x' },
        { line: `/${ledger}`, sample: ledger },
        { line: '/_probe.playwright.config.js', sample: '_probe.playwright.config.js' },
        { line: `/${testsDir}/_probe_*.spec.js`, sample: `${testsDir}/_probe_x.spec.js` },
    ];
}

// Lines .gitignore still needs. In a git repo `git check-ignore` decides (so /test-data already covers the ledger);
// elsewhere a plain line comparison.
function missingGitignore(root, isGit, entries) {
    const norm = (l) => l.trim().replace(/^\//, '').replace(/\/$/, '');
    const existing = new Set((readText(path.join(root, '.gitignore')) || '').split(/\r?\n/).map(norm));
    return entries.filter((e) => {
        if (isGit) return spawnSync('git', ['check-ignore', '-q', '--no-index', e.sample], { cwd: root, stdio: 'ignore' }).status !== 0;
        return !existing.has(norm(e.line));
    }).map((e) => e.line);
}

const rel = (root, p) => path.relative(root, p) || '.';

function writeFile(file, content) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
}

// Keeps the file's own indentation when rewriting package.json.
function writePackageJson(root, pkg) {
    const file = path.join(root, 'package.json');
    const indent = ((readText(file) || '').match(/^[ \t]+(?=")/m) || ['  '])[0];
    fs.writeFileSync(file, `${JSON.stringify(pkg, null, indent)}\n`);
}

function installArgs(pm, dev, names) {
    if (pm === 'npm') return ['install', dev ? '--save-dev' : '--save', ...names];
    return ['add', ...(dev ? [pm === 'yarn' ? '--dev' : '-D'] : []), ...names];
}

function run(cmd, args, cwd, shell = process.platform === 'win32') {
    const { status } = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell });
    if (status !== 0) throw new Error(`\`${cmd} ${args.join(' ')}\` failed (exit ${status})`);
}

function plan(det, answers, opts) {
    const { root } = det;
    const steps = [];
    const notes = [];
    const kept = [];
    const config = det.existingConfig || {};
    const testsDir = config.testsDir || DEFAULTS.testsDir;
    const ledger = config.ledger || DEFAULTS.ledger;

    // package.json: created if missing, then the scripts that are not there yet. A script with the same name but a
    // different command is left alone and reported.
    const pkg = det.pkg ? JSON.parse(JSON.stringify(det.pkg)) : {
        name: path.basename(root).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[._-]+/, '') || 'automation',
        version: '1.0.0',
        private: true,
    };
    pkg.scripts = pkg.scripts || {};
    const addScripts = Object.entries(SCRIPTS).filter(([k]) => !(k in pkg.scripts));
    Object.entries(SCRIPTS).filter(([k, v]) => k in pkg.scripts && pkg.scripts[k] !== v)
        .forEach(([k, v]) => notes.push(`package.json script "${k}" is "${pkg.scripts[k]}", not "${v}"; left as it is`));
    if (!det.pkg || addScripts.length) {
        addScripts.forEach(([k, v]) => { pkg.scripts[k] = v; });
        steps.push({
            desc: det.pkg ? `package.json: add scripts ${addScripts.map(([k]) => k).join(', ')}` : 'create package.json with the gen/probe scripts',
            run: () => writePackageJson(root, pkg),
        });
    } else kept.push('package.json scripts');

    if (det.deps['steps-core']) {
        notes.push('package.json still depends on steps-core (the old name of steps-to-specs): remove it, then run `npm run gen -- <file> --force` once per spec');
    }

    // steps.config.js
    if (det.configError) notes.push(`steps.config.js could not be loaded (${det.configError}); kept as it is, defaults used for the rest`);
    if (det.existingConfig) kept.push('steps.config.js');
    else {
        steps.push({ desc: `create steps.config.js (apps: ${answers.apps.map((a) => `${a.name}=${a.urlEnv}`).join(', ')}; default ${answers.defaultApp}${answers.familyPack ? `; ${answers.familyPack.project} pack` : ''})`,
            run: () => writeFile(path.join(root, 'steps.config.js'), renderConfig(answers)) });
        if (det.isModule) notes.push('package.json has "type": "module", but steps.config.js is loaded with require(): rename the package type or keep this repo CommonJS');
    }

    // playwright.config
    if (det.playwrightConfig) kept.push(det.playwrightConfig);
    else {
        const name = det.isModule ? 'playwright.config.mjs' : 'playwright.config.js';
        steps.push({ desc: `create ${name} (loads .env, tests/, Desktop Chrome)`, run: () => writeFile(path.join(root, name), renderPlaywrightConfig({ module: det.isModule })) });
    }

    // .env.example: created, or the missing URL variables appended
    const envFile = path.join(root, '.env.example');
    const envText = readText(envFile);
    const missingVars = answers.apps.filter((a) => !envKeys(envText).includes(a.urlEnv));
    if (envText === null) {
        steps.push({ desc: `create .env.example (${answers.apps.map((a) => a.urlEnv).join(', ')})`, run: () => writeFile(envFile, renderEnvExample(answers.apps)) });
    } else if (missingVars.length) {
        steps.push({ desc: `.env.example: add ${missingVars.map((a) => a.urlEnv).join(', ')}`,
            run: () => fs.writeFileSync(envFile, `${envText.replace(/\s*$/, '\n')}${missingVars.map((a) => `${a.urlEnv}=`).join('\n')}\n`) });
    } else kept.push('.env.example');

    // .gitignore
    const lines = missingGitignore(root, det.isGit, gitignoreEntries(testsDir, ledger));
    if (lines.length) {
        steps.push({ desc: `.gitignore: add ${lines.join(', ')}`, run: () => {
            const file = path.join(root, '.gitignore');
            const text = readText(file) || '';
            fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${text ? '\n' : ''}# steps-to-specs (npx steps-to-specs init)\n${lines.join('\n')}\n`);
        } });
    } else kept.push('.gitignore');

    // Sample steps file, only in a repo with no steps yet
    if (det.hasSteps) kept.push('steps/ (already has files; no sample added)');
    else steps.push({ desc: `create ${SAMPLE_STEPS}`, run: () => writeFile(path.join(root, SAMPLE_STEPS), renderSampleSteps(answers.defaultApp)) });

    // Packages, then the browser
    const missing = DEPS.filter((d) => !det.deps[d.name]);
    if (!missing.length) kept.push('packages (steps-to-specs, @playwright/test, dotenv)');
    else if (!opts.install) notes.push(`skipped installing ${missing.map((d) => d.name).join(', ')} (--no-install): run \`${det.pm} ${installArgs(det.pm, true, missing.map((d) => d.name)).join(' ')}\``);
    else {
        for (const dev of [true, false]) {
            const names = missing.filter((d) => d.dev === dev).map((d) => d.name);
            if (names.length) steps.push({ desc: `${det.pm} ${installArgs(det.pm, dev, names).join(' ')}`, run: () => run(det.pm, installArgs(det.pm, dev, names), root) });
        }
    }
    if (opts.install && opts.browsers) {
        steps.push({ desc: 'playwright install chromium (downloads the browser the first time)', run: () => {
            const pw = playwrightCommand(root, ['install', 'chromium']);
            run(pw.cmd, pw.args, root, pw.shell);
        } });
    }

    // Claude skill
    if (answers.skill !== 'none') {
        const target = skillTarget(answers.skill, root);
        steps.push({ desc: `install the steps-to-spec Claude skill -> ${answers.skill === 'project' ? rel(root, target) : target}`,
            run: () => installSkill(answers.skill, root) });
    }

    return { steps, notes, kept };
}

// ---------------------------------------------------------------------------------------------------------------------
// Questions

// One readline for the whole run. Lines are queued, so answers typed (or piped) ahead of their question are not lost.
// If input ends (Ctrl+D) before a question is answered, init stops without changing anything.
function prompter() {
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    const lines = [];
    const waiting = [];
    let ended = false;
    rl.on('line', (line) => (waiting.length ? waiting.shift()(line) : lines.push(line)));
    rl.on('close', () => { ended = true; while (waiting.length) waiting.shift()(null); });
    const next = () => (lines.length ? Promise.resolve(lines.shift()) : ended ? Promise.resolve(null) : new Promise((r) => waiting.push(r)));
    return {
        async ask(question, fallback) {
            process.stdout.write(`${question}${fallback ? ` [${fallback}]` : ''}: `);
            const line = await next();
            if (line === null) throw new Error('input ended before every question was answered; nothing changed');
            if (!process.stdin.isTTY) process.stdout.write(`${line}\n`);   // echo piped answers so the log reads well
            return line.trim() || fallback || '';
        },
        close: () => rl.close(),
    };
}

const yesNo = (answer) => !/^n/i.test(answer);

// Answers come from the flags, then (when there is a terminal and no --yes) from the questions, then from what was detected.
async function resolveAnswers(det, opts, prompt) {
    const fromConfig = det.existingConfig && det.existingConfig.apps
        ? Object.entries(det.existingConfig.apps).filter(([, a]) => a && a.urlEnv).map(([name, a]) => ({ name, urlEnv: a.urlEnv }))
        : null;
    let apps = opts.apps.length ? opts.apps : fromConfig && fromConfig.length ? fromConfig : det.apps.length ? det.apps : [{ name: 'web', urlEnv: 'WEB_URL' }];
    let defaultApp = opts.defaultApp || (det.existingConfig && det.existingConfig.defaultApp) || det.defaultApp;
    let familyPack = det.familyPack;
    let skill = opts.skill || 'project';

    if (prompt) {
        if (!det.existingConfig && !opts.apps.length) {
            console.log('Apps are the portals a steps file can open (`portal <name>`); each reads its root URL from an env variable.');
            for (;;) {
                const answer = await prompt.ask('Apps, as name=ENV_VAR, comma separated', apps.map((a) => `${a.name}=${a.urlEnv}`).join(', '));
                try {
                    apps = parseApps(answer);
                    break;
                } catch (err) {
                    console.log(`  ${err.message}`);
                }
            }
            if (apps.length > 1 && !opts.defaultApp) {
                const fallback = apps.some((a) => a.name === defaultApp) ? defaultApp : apps[0].name;
                for (;;) {
                    defaultApp = await prompt.ask(`Default app (${apps.map((a) => a.name).join(', ')})`, fallback);
                    if (apps.some((a) => a.name === defaultApp)) break;
                    console.log(`  "${defaultApp}" is not one of the apps`);
                }
            }
            if (familyPack) {
                familyPack = yesNo(await prompt.ask(`Load the ${familyPack.project} steps pack from ../Automation.Skills (shared login steps etc.)? (Y/n)`, 'Y')) ? familyPack : null;
            }
        }
        if (!opts.skill) {
            console.log('The steps-to-spec Claude skill drives probe -> steps -> generate for you.');
            console.log('  1) this repo   ./.claude/skills  (commit it: teammates get the skill with the repo)');
            console.log('  2) your user   ~/.claude/skills  (every repo on this machine, only for you)');
            console.log('  3) skip');
            for (;;) {
                const choice = (await prompt.ask('Install the skill to', '1')).toLowerCase();
                skill = { 1: 'project', project: 'project', repo: 'project', 2: 'user', user: 'user', 3: 'none', skip: 'none', none: 'none' }[choice];
                if (skill) break;
                console.log('  answer 1, 2 or 3');
            }
        }
    }

    if (!apps.some((a) => a.name === defaultApp)) {
        if (opts.defaultApp) throw new Error(`--default-app "${opts.defaultApp}" is not one of the apps (${apps.map((a) => a.name).join(', ')})`);
        defaultApp = apps[0].name;
    }
    return { apps, defaultApp, familyPack, skill };
}

// ---------------------------------------------------------------------------------------------------------------------

const HELP = `usage: npx steps-to-specs init [options]

Sets up this repo for steps-to-specs: installs steps-to-specs, @playwright/test and dotenv, adds the gen/probe scripts,
writes steps.config.js, playwright.config.js, .env.example, .gitignore entries and steps/example.txt, downloads
Chromium and installs the steps-to-spec Claude skill. Asks a few questions first; existing files are never overwritten.

  -y, --yes                      no questions, take the detected defaults
  --app name[=ENV_VAR]           an app (repeat, or comma separate); ENV_VAR defaults to NAME_URL
  --default-app name             app used when a steps file does not say \`portal <name>\`
  --skill project|user|none      where the Claude skill goes (default project: ./.claude/skills)
  --no-install                   write files only: no package install, no browser download
  --no-browsers                  skip \`playwright install chromium\`
  --dry-run                      show what would change, change nothing`;

async function main(argv, { root = process.cwd(), interactive } = {}) {
    const opts = parseArgs(argv);
    if (opts.help) {
        console.log(HELP);
        return 0;
    }
    const tty = interactive !== undefined ? interactive : !!(process.stdin.isTTY && process.stdout.isTTY);
    const prompting = tty && !opts.yes;

    const det = detect(root);
    console.log(`Setting up steps-to-specs in ${root}`);
    const found = [
        det.apps.length && `app URLs ${det.apps.map((a) => a.urlEnv).join(', ')}`,
        det.familyPack && `${det.familyPack.project} pack in ../Automation.Skills`,
        det.playwrightConfig,
        det.existingConfig && 'steps.config.js',
        det.pkg && `${det.pm} project`,
    ].filter(Boolean);
    console.log(`Found: ${found.join('; ') || 'nothing yet (new repo)'}\n`);

    const prompt = prompting ? prompter() : null;
    let answers;
    let planned;
    try {
        answers = await resolveAnswers(det, opts, prompt);
        planned = plan(det, answers, opts);
        const { steps, notes, kept } = planned;
        if (!steps.length) console.log('Nothing to do: the repo is already set up.');
        else {
            console.log(`${opts.dryRun ? 'Would do' : 'Plan'}:`);
            steps.forEach((s) => console.log(`  + ${s.desc}`));
        }
        if (kept.length) console.log(`Kept as they are: ${kept.join(', ')}`);
        notes.forEach((n) => console.log(`  ! ${n}`));
        if (opts.dryRun || !steps.length) return 0;
        if (prompt && !yesNo(await prompt.ask('\nGo ahead? (Y/n)', 'Y'))) {
            console.log('Nothing changed.');
            return 1;
        }
    } finally {
        if (prompt) prompt.close();
    }
    const { steps } = planned;
    console.log('');
    for (const s of steps) {
        console.log(`> ${s.desc}`);
        try {
            s.run();
        } catch (err) {
            throw new Error(`${err.message}\nThe steps before this one were applied; fix the problem and run init again, it only adds what is missing.`);
        }
    }

    const urlVars = answers.apps.map((a) => a.urlEnv);
    const hasEnv = fs.existsSync(path.join(root, '.env'));
    console.log(`
Done. Next:
  1. ${hasEnv ? 'Check that .env sets' : 'Copy .env.example to .env and set'} ${urlVars.join(', ')}
  2. npm run probe -- ${det.hasSteps ? 'steps/<file>.txt' : SAMPLE_STEPS}     records the pages the steps reach
  3. npm run gen -- ${det.hasSteps ? 'steps/<file>.txt' : SAMPLE_STEPS}       writes the spec into ${(det.existingConfig || {}).testsDir || DEFAULTS.testsDir}/
${answers.skill === 'none' ? '' : '  Or ask Claude to "write a spec from these steps"; the steps-to-spec skill runs the loop.\n'}`);
    return 0;
}

module.exports = { main, parseArgs, parseApps, detect, plan, resolveAnswers, renderConfig, renderPlaywrightConfig, renderSampleSteps, missingGitignore, gitignoreEntries };

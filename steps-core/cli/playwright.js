// Runs the repo's own Playwright CLI through node, so it behaves the same on macOS, Linux and Windows (spawning `npx`
// directly fails on Windows, where it is npx.cmd). Falls back to npx (through the shell on Windows) if it can't be resolved.
function playwrightCommand(root, args) {
    try {
        return { cmd: process.execPath, args: [require.resolve('@playwright/test/cli', { paths: [root] }), ...args], shell: false };
    } catch {
        const win = process.platform === 'win32';
        return { cmd: win ? 'npx.cmd' : 'npx', args: ['playwright', ...args], shell: win };
    }
}

module.exports = { playwrightCommand };

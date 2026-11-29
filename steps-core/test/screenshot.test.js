const test = require('node:test');
const assert = require('node:assert');
const { buildRegistry } = require('../registry');

const registry = buildRegistry([]);
const build = (text) => {
    const hit = registry.match(text);
    assert.ok(hit && !hit.ambiguous, `"${text}" should match exactly one phrasing`);
    return hit.phrasing.build(hit.m, { app: 'supplier', addWait() {}, error: (m) => assert.fail(m) });
};

test('screenshot step builds a screenshot op, named or not', () => {
    assert.deepEqual(build('I take a screenshot'), [{ op: 'screenshot', name: '' }]);
    assert.deepEqual(build('take a screenshot "after login"'), [{ op: 'screenshot', name: 'after login' }]);
    assert.deepEqual(build('I capture the ss named "orders"'), [{ op: 'screenshot', name: 'orders' }]);
});

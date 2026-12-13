import assert from 'node:assert/strict';
import test from 'node:test';
import * as poly from '../src/plus/space3d/poly.js';

const cube = () => poly.primitive('box');

test('a face can carry a color, texture and material, and nothing changes with no faces picked', () => {
    const mesh = cube();
    assert.equal(poly.dress(mesh, new Set(), {t: {kind: 'bricks'}}).c, undefined);
    const tex = {kind: 'bricks', size: 100};
    let next = poly.dress(mesh, new Set([0]), {t: tex});
    next = poly.dress(next, new Set([0]), {m: 'glow'});
    next = poly.paint(next, new Set([0]), '#ff0000');
    assert.deepEqual(next.c[0], {t: tex, m: 'glow', c: '#ff0000'});
    assert.equal(next.c[1], null);
    assert.equal(poly.faceColor(next, 0), '#ff0000');
    // Taking the texture and material away leaves just the color, as before
    next = poly.dress(next, new Set([0]), {t: null, m: null});
    assert.equal(next.c[0], '#ff0000');
    next = poly.paint(next, new Set([0]), null);
    assert.equal(next.c, undefined);
});

test('face looks survive mesh edits', () => {
    const mesh = poly.dress(cube(), new Set([0]), {m: 'metal'});
    const moved = poly.extrudeFaces(mesh, new Set([0]), 20);
    assert.ok((moved.mesh || moved).c.some(c => c && c.m === 'metal'));
});

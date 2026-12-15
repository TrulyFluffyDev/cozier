import assert from 'node:assert/strict';
import test from 'node:test';

import {
    apply, deformsOf, lerpPose, normalizeRig, parsePath, parseTransform, pathText, poseKey, reach, subdivide, weightsAt, worldOf
} from '../src/plus/rig2d/rig-math.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);

// An arm: shoulder at (0, 0) pointing right, upper arm 50, forearm 40 joined at its tip
const arm = normalizeRig({bones: [
    {id: 'up', name: 'upper arm', x: 0, y: 0, angle: 0, length: 50},
    {id: 'fo', name: 'forearm', parent: 'up', x: 50, y: 0, angle: 0, length: 40}
]});

test('bones chain from their parents', () => {
    const w = worldOf(arm);
    near(w.fo.x, 50, 'forearm starts at the elbow');
    near(w.fo.tipX, 90, 'hand');
    // Turning the shoulder 90° (clockwise, y down) swings the whole arm down
    const p = worldOf(arm, {up: {r: 90}});
    near(p.fo.tipX, 0, 'hand x');
    near(p.fo.tipY, 90, 'hand y');
    // Bending the elbow only moves the forearm
    const e = worldOf(arm, {fo: {r: 90}});
    near(e.up.tipX, 50, 'elbow stays');
    near(e.fo.tipY, 40, 'hand goes down');
});

test('shapes follow their bone', () => {
    const d = deformsOf(arm, {fo: {r: 90}});
    const [x, y] = apply(d.fo, 70, 0); // a point on the forearm
    near(x, 50, 'x');
    near(y, 20, 'y');
    const [ux, uy] = apply(d.up, 20, 0); // the upper arm didn't move
    near(ux, 20, 'upper x');
    near(uy, 0, 'upper y');
});

test('bending weights favour the nearest bone and add up to 1', () => {
    const rest = worldOf(arm);
    const [onUpper, onFore] = weightsAt(rest, ['up', 'fo'], 10, 2);
    assert.ok(onUpper > 0.95);
    near(onUpper + onFore, 1, 'sum');
    const [a, b] = weightsAt(rest, ['up', 'fo'], 50, 10);
    near(a, b, 'the elbow is shared');
});

test('IK reaches a point the arm can get to', () => {
    const pose = reach(arm, {}, 'fo', 30, 60, 2);
    const w = worldOf(arm, pose);
    assert.ok(Math.hypot(w.fo.tipX - 30, w.fo.tipY - 60) < 1, 'hand on target');
    near(w.up.x, 0, 'shoulder stays');
});

test('path data is read into absolute commands', () => {
    const cmds = parsePath('m10 10h20v5l-5.5.5c1 1 2 2 3 3s1 1 2 2z');
    assert.deepEqual(cmds.map(c => c.c), ['M', 'L', 'L', 'L', 'C', 'C', 'Z']);
    assert.deepEqual(cmds[1].p, [30, 10]);
    assert.deepEqual(cmds[2].p, [30, 15]);
    assert.deepEqual(cmds[3].p, [24.5, 15.5]);
    assert.deepEqual(cmds[4].p, [25.5, 16.5, 26.5, 17.5, 27.5, 18.5]);
    // S mirrors the last control point
    assert.deepEqual(cmds[5].p, [28.5, 19.5, 28.5, 19.5, 29.5, 20.5]);
    assert.equal(pathText(parsePath('M0 0L10 0')), 'M0 0L10 0');
});

test('transforms are read like SVG does', () => {
    const m = parseTransform('translate(10 20) rotate(90) scale(2)');
    const [x, y] = apply(m, 1, 0);
    near(x, 10, 'x');
    near(y, 22, 'y');
    const r = parseTransform('rotate(180, 5, 5)');
    const [rx, ry] = apply(r, 0, 0);
    near(rx, 10, 'around a point x');
    near(ry, 10, 'around a point y');
});

test('poses blend the short way round', () => {
    const half = lerpPose({up: {r: 170}}, {up: {r: -170}}, 0.5);
    near(Math.abs(half.up.r), 180, 'through 180, not 0');
    assert.equal(poseKey({}), '');
    assert.equal(poseKey(lerpPose({up: {r: 10}}, {up: {r: 10}}, 0.3)), poseKey({up: {r: 10}}));
});

test('broken rigs are cleaned up', () => {
    const rig = normalizeRig({
        bones: [{id: 'a', parent: 'b'}, {id: 'b', parent: 'a'}, {id: 'c', parent: 'missing'}, null],
        costumes: {cat: {parts: {head: {bone: 'a'}, tail: {bone: 'gone'}}}},
        poses: {wave: {a: {r: 'x', s: 1}, b: {r: 20}}}
    });
    assert.equal(rig.bones.length, 3);
    assert.ok(rig.bones.some(b => !b.parent), 'the loop is broken');
    assert.equal(rig.bones.find(b => b.id === 'c').parent, null);
    assert.deepEqual(Object.keys(rig.costumes.cat.parts), ['head']);
    assert.deepEqual(rig.poses.wave, {b: {r: 20}});
});

test('long segments are cut into short pieces without changing the shape', () => {
    const cmds = subdivide(parsePath('M0 0L40 0L40 10Z'), 4);
    assert.equal(cmds.filter(c => c.c === 'L').length, 10 + 3 + 11);
    assert.deepEqual(cmds[10].p, [40, 0]);
    // a curve cut in pieces still ends where it ended, and its middle stays on the curve
    const curve = subdivide(parsePath('M0 0C0 20 40 20 40 0'), 4).filter(c => c.c === 'C');
    assert.ok(curve.length > 4);
    const end = curve[curve.length - 1].p;
    near(end[4], 40, 'end x');
    near(end[5], 0, 'end y');
    const mid = curve[(curve.length / 2) - 1].p;
    if (curve.length % 2 === 0) {
        near(mid[4], 20, 'middle x');
        near(mid[5], 15, 'middle y');
    }
});

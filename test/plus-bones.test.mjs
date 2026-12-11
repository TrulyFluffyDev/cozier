import assert from 'node:assert/strict';
import test from 'node:test';

import {addBone, addRig, attachParts, followParts, mirrorBones, moveBone, removeBones, setReach, splitBone, swapSide,
    twinOf} from '../src/plus/space3d/bones.js';
import {bendChain, turnBetween} from '../src/plus/space3d/ik.js';
import {anglesOf, apply, inverse, mul, rotation} from '../src/plus/space3d/math.js';
import {primitive} from '../src/plus/space3d/poly.js';
import {REST, makePreset, movesOf, sample} from '../src/plus/space3d/rig.js';
import {autoWeights, paintWeights, spread, toLists} from '../src/plus/space3d/skin.js';

const near = (a, b, by = 0.01) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < by, `${a} is not ${b}`));
const part = (id, more) => Object.assign({id, kind: 'poly', name: id, mesh: primitive('cube'), x: 0, y: 0, z: 0, yaw: 0,
    pitch: 0, roll: 0, sx: 100, sy: 100, sz: 100}, more);
const placed = (moves, joint, at) => {
    const {m, t} = moves.get(joint.id);
    return apply(m, at).map((v, i) => v + t[i]);
};

/** A person made of one block: 180 tall, arms out to the sides. */
const block = () => ({parts: [part('Body', {sx: 160, sy: 180, sz: 40, y: 90})], size: [160, 180, 40], center: [0, 90, 0]});

test('turns can be read back and undone', () => {
    const m = rotation(40, -25, 70);
    near(anglesOf(m), [-25, 40, 70]);
    near(mul(m, inverse(m)), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    near(apply(turnBetween([0, 1, 0], [1, 0, 0]), [0, 2, 0]), [2, 0, 0]);
    near(apply(turnBetween([0, 1, 0], [0, -1, 0]), [0, 1, 0]), [0, -1, 0]);
});

test('a chain bends to reach a point and keeps its lengths', () => {
    const leg = [[0, 100, 0], [0, 50, 0], [0, 0, 0]];
    const bent = bendChain(leg, [0, 30, 0], [0, 0, -1]);
    near(bent[2], [0, 30, 0]);
    assert.ok(bent[1][2] < -10, 'the knee goes forward');
    near([Math.hypot(...bent[1].map((v, i) => v - bent[0][i]))], [50]);
    near(bendChain(leg, [300, 100, 0], [0, 0, -1])[2], [100, 100, 0]);
    const long = bendChain([[0, 0, 0], [0, 30, 0], [0, 60, 0], [0, 90, 0]], [40, 20, 0], [0, 0, -1]);
    near(long[3], [40, 20, 0], 0.1);
});

test('names and bones know their other side', () => {
    assert.equal(swapSide('Left arm'), 'Right arm');
    assert.equal(swapSide('mixamorigLeftArm'), 'mixamorigRightArm');
    assert.equal(swapSide('thigh.L'), 'thigh.R');
    assert.equal(swapSide('Head'), 'Head');
});

test('a ready-made person fits the model and bends it', () => {
    const {model} = addRig(block(), 'person');
    const arm = model.bones.find(b => b.role === 'armL');
    assert.ok(arm.joint.x < 0 && arm.tip[0] < arm.joint.x, 'left is -x');
    assert.ok(model.parts[0].skin, 'one big part bends with the bones');
    assert.equal(twinOf(model.bones, arm).role, 'armR');
    // Nothing moves at rest
    const moves = movesOf(model, {});
    near(placed(moves, arm, arm.tip), arm.tip);
});

test('a foot that reaches stays where it is when the body goes down', () => {
    const rigged = addRig(block(), 'person').model;
    const foot = rigged.bones.find(b => b.role === 'footL');
    const hips = rigged.bones.find(b => b.role === 'hips');
    const model = setReach(rigged, foot.id, {n: 2, bend: '', k: 100});
    const moves = movesOf(model, {[hips.id]: {r: REST.r, p: [0, -20, 0], s: REST.s}});
    const at = [foot.joint.x, foot.joint.y, foot.joint.z];
    near(placed(moves, foot, at), at, 0.1);
    const shin = rigged.bones.find(b => b.role === 'shinL');
    near(placed(moves, shin, at), at, 0.1);
    assert.ok(placed(moves, shin, [shin.joint.x, shin.joint.y, shin.joint.z])[2] < shin.joint.z - 5, 'the knee bends forward');
});

test('turning reach on keeps animations looking the same', () => {
    const rigged = addRig(block(), 'person').model;
    rigged.anims = [makePreset(rigged, 'walk')];
    const foot = rigged.bones.find(b => b.role === 'footL');
    const at = [foot.joint.x, foot.joint.y, foot.joint.z];
    const model = setReach(rigged, foot.id, {n: 2, bend: '', k: 100});
    [0.1, 0.35, 0.6].forEach(t => {
        const before = placed(movesOf(rigged, sample(rigged.anims[0], t)), foot, at);
        near(placed(movesOf(model, sample(model.anims[0], t)), foot, at), before, 2);
    });
    assert.ok(model.anims[0].keys[foot.id]);
});

test('limits hold', () => {
    const {model} = addRig(block(), 'person');
    const head = model.bones.find(b => b.role === 'head');
    head.limit = {x: [-10, 20]};
    const {m} = movesOf(model, {[head.id]: {r: [90, 0, 0], p: [0, 0, 0], s: [100, 100, 100]}}).get(head.id);
    near(anglesOf(m), [20, 0, 0]);
});

test('arms that stick out come down for ready-made moves', () => {
    const {model} = addRig(block(), 'person');
    const arm = model.bones.find(b => b.role === 'armL');
    const anim = makePreset(model, 'idle');
    const tip = placed(movesOf(model, sample(anim, 0)), arm, arm.tip);
    assert.ok(tip[1] < arm.joint.y - 10, `the arm hangs: ${tip}`);
});

test('bones can be added, split, moved, mirrored and removed', () => {
    let {model, id} = addBone({parts: []}, null);
    ({model, id} = addBone(model, id));
    assert.equal(model.bones[1].joint.parent, model.bones[0].id);
    const moved = moveBone(model, model.bones[0].id, 'tip', [10, 0, 0]);
    assert.equal(moved.bones[1].joint.x, 10, 'a joined bone comes along');
    const split = splitBone(moved, id, 3);
    assert.equal(split.bones.length, 4);
    const arm = {id: 'arm', name: 'Left arm', role: 'armL', joint: {parent: id, x: -20, y: 0, z: 0}, tip: [-50, 0, 0], limit: {y: [-10, 40]}};
    const both = mirrorBones(Object.assign({}, split, {bones: split.bones.concat(arm)}), ['arm']);
    const right = both.bones.find(b => b.name === 'Right arm');
    assert.deepEqual([right.role, right.joint.x, right.tip[0], right.limit.y], ['armR', 20, 50, [-40, 10]]);
    assert.equal(mirrorBones(both, ['arm']).bones.length, both.bones.length, 'again: the same one');
    const less = removeBones(both, [id]);
    assert.ok(less.bones.every(b => b.id !== id && b.joint.parent !== id));
    assert.equal(removeBones(both, both.bones.map(b => b.id)).bones, undefined);
});

test('weights blend at joints only, and can be painted', () => {
    const bones = [{id: 'a', joint: {parent: '', x: 0, y: 0, z: 0}, tip: [0, 50, 0]},
        {id: 'b', joint: {parent: 'a', x: 0, y: 50, z: 0}, tip: [0, 100, 0]},
        {id: 'other', joint: {parent: '', x: 12, y: 0, z: 0}, tip: [12, 50, 0]}];
    const points = [5, 10, 0, 5, 50, 0, 5, 90, 0];
    const {index, weight} = autoWeights(points, bones, 50);
    assert.deepEqual([index[0], weight[0]], [0, 1]);
    near([weight[4], weight[5]], [0.5, 0.5]);
    assert.deepEqual([index[8], weight[8]], [1, 1]);
    const lists = toLists({index, weight}, bones);
    const painted = paintWeights(lists, 'b', new Map([[0, 0.4]]), 'add');
    near([painted.b[0], painted.a[0]], [0.4, 0.6]);
    const only = paintWeights(lists, 'a', new Map([[0, 0.4]]), 'remove');
    assert.equal(only.a[0], 1, 'a point keeps its only bone');
    near([spread(painted, points, [5, 10, 0]).b[0]], [0.4]);
});

test('parts follow one bone or bend with all', () => {
    const {model} = addRig(block(), 'person');
    const hat = part('Hat', {y: 185, sx: 30, sy: 10, sz: 30});
    const next = attachParts(Object.assign({}, model, {parts: model.parts.concat(hat)}), ['Hat']);
    const head = model.bones.find(b => b.role === 'head');
    assert.equal(next.parts[1].joint.parent, head.id);
    assert.ok(!next.parts[1].skin);
});

test('imported bones go where their part goes', () => {
    const bones = [{id: 'b', of: 'P', joint: {parent: '', x: 0, y: 10, z: 5}, tip: [0, 20, 0]}];
    const before = [part('P')];
    const [b] = followParts(bones, before, [part('P', {x: 50, yaw: 180, sx: 200, sy: 200, sz: 200})]);
    near([b.joint.x, b.joint.y, b.joint.z], [50, 20, -10]);
    assert.equal(followParts(bones, before, before), bones);
    assert.deepEqual(followParts(bones, before, []), []);
});

test('animations from before there were bones move the bones', () => {
    const limbs = {parts: [part('Body', {role: 'torso', sx: 50, sy: 60, sz: 30, y: 120}),
        part('Arm', {role: 'armL', x: -35, y: 130, sx: 15, sy: 40, sz: 15, joint: {parent: 'Body', x: -35, y: 150, z: 0}}),
        part('Fore', {role: 'foreL', x: -35, y: 95, sx: 15, sy: 30, sz: 15, joint: {parent: 'Arm', x: -35, y: 110, z: 0}}),
        part('Leg', {role: 'legL', x: -12, y: 45, sx: 18, sy: 90, sz: 18})],
    anims: [{id: 'w', name: 'wave', len: 1, loop: true, keys: {Arm: [Object.assign({}, REST, {t: 0, r: [80, 0, 0]})]}}]};
    const {model} = addRig(limbs, 'person');
    const arm = model.bones.find(b => b.role === 'armL');
    assert.deepEqual(Object.keys(model.anims[0].keys), [arm.id]);
    const moves = movesOf(model, sample(model.anims[0], 0));
    const hand = placed(moves, {id: 'Fore'}, [-35, 80, 0]);
    assert.ok(Math.abs(hand[2]) > 30, `the forearm comes along: ${hand}`);
});

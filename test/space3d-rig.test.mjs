import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as rig from '../src/plus/space3d/rig.js';
import {CHARACTERS, makeCharacter} from '../src/plus/space3d/characters.js';
import {script} from '../src/plus/space3d/code.js';
import {toTriangles} from '../src/plus/space3d/poly.js';
import {apply, add} from '../src/plus/space3d/math.js';

const near = (a, b, e = 0.01) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} is not ${b}`));

test('every character is closed, connected and can use every move', () => {
    Object.keys(CHARACTERS).forEach(kind => {
        const model = makeCharacter(kind);
        model.parts.forEach(p => {
            const seen = new Set();
            p.mesh.f.forEach(f => f.forEach((a, i) => seen.add(`${a}>${f[(i + 1) % f.length]}`)));
            seen.forEach(k => assert.ok(seen.has(k.split('>').reverse()
                .join('>')), `${kind} ${p.name} has a hole`));
            // Faces look outward: the volume is positive
            const t = toTriangles(p.mesh).position;
            let sum = 0;
            for (let i = 0; i < t.length; i += 9) {
                sum += (t[i] * ((t[i + 4] * t[i + 8]) - (t[i + 5] * t[i + 7]))) -
                    (t[i + 1] * ((t[i + 3] * t[i + 8]) - (t[i + 5] * t[i + 6]))) +
                    (t[i + 2] * ((t[i + 3] * t[i + 7]) - (t[i + 4] * t[i + 6])));
            }
            assert.ok(sum > 0, `${kind} ${p.name} is inside out`);
            assert.ok(p.joint);
        });
        assert.equal(model.parts.filter(p => !p.joint.parent).length, 1, `${kind}: one part holds the rest`);
        Object.keys(rig.PRESETS).forEach(name => {
            const anim = rig.makePreset(model, name);
            for (let t = 0; t <= anim.len; t += anim.len / 7) {
                rig.movesOf(model, rig.sample(anim, t)).forEach(m => assert.ok(m.m.concat(m.t).every(Number.isFinite)));
            }
        });
    });
});

test('limbs swing the right way and take what hangs from them along', () => {
    const model = makeCharacter('person');
    const by = role => model.parts.find(p => p.role === role);
    assert.equal(by('handR').joint.parent, by('foreR').id);
    assert.equal(by('foreR').joint.parent, by('armR').id);
    const eye = model.parts.find(p => p.name === 'Left eye');
    assert.equal(eye.joint.parent, by('head').id);
    const where = (pose, part) => {
        const m = rig.movesOf(model, pose).get(part.id);
        return add(apply(m.m, [part.x, part.y, part.z]), m.t);
    };
    const forward = where({[by('armR').id]: {r: [90, 0, 0], p: [0, 0, 0], s: [100, 100, 100]}}, by('handR'));
    assert.ok(forward[2] < -40 && forward[1] > 120, 'the hand is out in front at shoulder height');
    const out = where({[by('armL').id]: {r: [0, 0, 90], p: [0, 0, 0], s: [100, 100, 100]}}, by('handL'));
    assert.ok(out[0] < -70, 'a left arm goes out to the left');
    // At rest nothing moves
    near(where({}, by('handR')), [by('handR').x, by('handR').y, by('handR').z]);
});

test('keys: in between, looping, adding, moving, mirroring', () => {
    let anim = {id: 'a', name: 'x', len: 1, loop: true, keys: {}};
    const pose = x => ({r: [x, 0, 0], p: [0, 0, 0], s: [100, 100, 100]});
    anim = rig.setKey(anim, 'p', 0, pose(0));
    anim = rig.setKey(anim, 'p', 0.5, pose(40));
    near(rig.sample(anim, 0.25).p.r, [20, 0, 0]);
    near(rig.sample(anim, 0.75).p.r, [20, 0, 0]); // on the way back to the start
    near(rig.sample(Object.assign({}, anim, {loop: false}), 0.75).p.r, [40, 0, 0]);
    anim = rig.changeKeys(anim, ['p'], 0.5, {t: 0.8, e: 'hold'});
    assert.deepEqual(anim.keys.p.map(k => k.t), [0, 0.8]);
    near(rig.sample(anim, 0.9).p.r, [40, 0, 0]);
    near(rig.sample(rig.stretch(anim, 2), 1.6).p.r, [40, 0, 0]);
    assert.deepEqual(rig.changeKeys(rig.changeKeys(anim, ['p'], 0, null), ['p'], 0.8, null).keys, {});
    const model = makeCharacter('blocky');
    const [l, r] = ['armL', 'armR'].map(role => model.parts.find(p => p.role === role).id);
    const flipped = rig.mirrorPose(model, {[l]: {r: [10, 5, 20], p: [1, 2, 3], s: [100, 100, 100]}});
    assert.deepEqual(flipped[r], {r: [10, -5, -20], p: [-1, 2, 3], s: [100, 100, 100]});
});

test('scripts become linked blocks', () => {
    const blocks = script([
        ['event_whenflagclicked'],
        ['control_forever', {}, [
            ['control_if_else', {CONDITION: ['operator_gt', {OPERAND1: ['data_variable', {$VARIABLE: 'hp'}], OPERAND2: 0}]},
                [['cozier3d_turn', {$WAY: 'left', DEG: 4}]], [['cozier3d_pointTowards', {'@OBJ:objects': 'Player'}]]]
        ]]
    ]);
    const by = op => blocks.find(b => b.opcode === op);
    const all = new Map(blocks.map(b => [b.id, b]));
    blocks.forEach(b => {
        if (b.next) assert.equal(all.get(b.next).parent, b.id);
        Object.values(b.inputs).forEach(i => assert.equal(all.get(i.block).parent, b.id));
    });
    assert.equal(by('event_whenflagclicked').next, by('control_forever').id);
    assert.equal(by('control_forever').inputs.SUBSTACK.block, by('control_if_else').id);
    assert.equal(by('control_if_else').inputs.SUBSTACK2.block, by('cozier3d_pointTowards').id);
    assert.equal(by('cozier3d_turn').fields.WAY.value, 'left');
    assert.equal(by('cozier3d_menu_objects').fields.objects.value, 'Player');
    assert.equal(by('data_variable').fields.VARIABLE.id, 'cozier-var-hp');
    assert.equal(blocks.filter(b => b.topLevel).length, 1);
});

test('mesh tools: dissolve, connect, decimate, outward, duplicate', async () => {
    const tools = await import('../src/plus/space3d/poly-tools.js');
    const poly = await import('../src/plus/space3d/poly.js');
    const closed = mesh => {
        const seen = new Set();
        mesh.f.forEach(f => f.forEach((a, i) => seen.add(`${a}>${f[(i + 1) % f.length]}`)));
        seen.forEach(k => assert.ok(seen.has(k.split('>').reverse()
            .join('>')), 'has a hole'));
    };
    const box = poly.primitive('box');
    const cut = poly.loopCut(box, '0,1', 0.5, 1);
    const back = tools.dissolve(cut.mesh, 'edge', cut.edges);
    assert.equal(back.mesh.f.length, 6);
    assert.equal(poly.count(back.mesh), 8);
    closed(back.mesh);
    const joined = tools.connect(box, new Set([0, 2]));
    assert.equal(joined.mesh.f.length, 7);
    closed(joined.mesh);
    const ball = poly.primitive('sphere', 24);
    const low = tools.decimate(ball, 0.3);
    closed(low);
    assert.ok(low.f.length < 24 * 24 * 0.35);
    const inside = poly.flip(box, new Set([1, 3]));
    closed(tools.outward(inside));
    assert.deepEqual(tools.outward(inside).f.map(f => f.length), box.f.map(f => f.length));
    const twice = tools.duplicateFaces(box, new Set([0]));
    assert.equal(poly.count(twice.mesh), 12);
    assert.equal(tools.reach(twice.mesh, new Set([8])).size, 4);
    assert.equal(tools.shrink(cut.mesh, 'face', new Set(cut.mesh.f.map((f, k) => k))).size, 10);
});

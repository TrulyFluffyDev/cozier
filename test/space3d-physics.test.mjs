import {test} from 'node:test';
import assert from 'node:assert/strict';
import {primitive} from '../src/plus/space3d/poly.js';
import {hitBy, inHitbox, jump, move, raycast, simulate, touching} from '../src/plus/space3d/physics.js';
import {normalizeObject, rt, updateWorld} from '../src/plus/space3d/state.js';

const FRAME = 1 / 30;

const world = objects => {
    const targets = Object.keys(objects).map(name => ({sprite: {name},
        visible: true,
        isOriginal: true,
        isStage: false,
        cozier3d: normalizeObject(objects[name])}));
    const runtime = {targets};
    const get = name => targets.find(t => t.sprite.name === name);
    return {
        runtime,
        t: get,
        o: name => get(name).cozier3d,
        run: (frames, each) => {
            for (let i = 0; i < frames; i++) {
                if (each) each(i);
                simulate(runtime, FRAME);
            }
        }
    };
};

const GROUND = {y: -10, sx: 3000, sy: 20, sz: 3000};
const PLAYER = {shape: 'capsule', body: 'character', sx: 80, sy: 120, sz: 80, y: 60};
const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);

test('things fall, land exactly on the surface and stay perfectly still', () => {
    ['box', 'sphere', 'capsule', 'cylinder', 'cone', 'torus', 'wedge'].forEach(shape => {
        ['dynamic', 'character'].forEach(body => {
            const w = world({Ground: GROUND, A: {shape, body, y: 400, x: 33, z: -71}});
            w.run(60);
            near(w.o('A').y, 50);
            assert.ok(rt(w.t('A')).grounded, `${shape} ${body} grounded`);
            const at = [w.o('A').x, w.o('A').y, w.o('A').z];
            w.run(120);
            assert.deepEqual([w.o('A').x, w.o('A').y, w.o('A').z], at, `${shape} ${body} drifted`);
            near(at[0], 33, 1e-6);
        });
    });
});

test('very fast falls never go through a thin floor', () => {
    const w = world({Ground: {y: 0, sx: 500, sy: 1, sz: 500}, A: {body: 'dynamic', y: 3000}});
    rt(w.t('A')).vy = -11000;
    w.run(30);
    near(w.o('A').y, 50.5);
});

test('bounce 100% comes back to the same height', () => {
    const w = world({Ground: GROUND, Ball: {shape: 'sphere', body: 'dynamic', y: 450, bounce: 100}});
    let top = 0;
    w.run(400, i => {
        if (i > 300) top = Math.max(top, w.o('Ball').y);
    });
    near(top, 450, 12);
});

test('jumps reach the same height every time', () => {
    const w = world({Ground: GROUND, P: PLAYER});
    const heights = [];
    for (let n = 0; n < 3; n++) {
        w.run(5);
        jump(w.t('P'), 750);
        let top = 0;
        w.run(40, () => {
            top = Math.max(top, w.o('P').y);
        });
        heights.push(top);
    }
    near(heights[0], 60 + (750 * 750 / 3600), 2);
    near(heights[0], heights[1], 1e-3);
    near(heights[1], heights[2], 1e-3);
});

test('walking into walls stops at the surface and slides along them', () => {
    const w = world({Ground: GROUND, P: PLAYER, Wall: {x: 300, y: 100, sx: 20, sy: 200, sz: 2000}});
    w.run(60, () => move(w.t('P'), 10, 0, 0, w.runtime));
    near(w.o('P').x, 300 - 10 - 32);
    const z = w.o('P').z;
    w.run(10, () => move(w.t('P'), 10, 0, 10, w.runtime));
    near(w.o('P').z - z, 100, 0.1);
    near(w.o('P').x, 258);
    assert.ok(touching(w.t('P'), 'Wall', w.runtime));
    // Corner: no jitter, no squeezing through
    const c = world({Ground: GROUND,
        P: PLAYER,
        A: {x: 300, y: 100, sx: 20, sy: 200, sz: 2000},
        B: {z: 300, y: 100, sx: 2000, sy: 200, sz: 20}});
    c.run(80, () => move(c.t('P'), 14, 0, 14, c.runtime));
    near(c.o('P').x, 258);
    near(c.o('P').z, 258);
});

[['capsule', PLAYER], ['box', Object.assign({}, PLAYER, {shape: 'box'})]].forEach(([kind, p]) => {
    test(`${kind}: walks over floor seams`, () => {
        const tiles = {P: Object.assign({}, p, {x: -250})};
        for (let i = -3; i < 4; i++) tiles[`T${i}`] = {x: i * 100, y: -50};
        const w = world(tiles);
        w.run(50, () => move(w.t('P'), 10, 0, 0, w.runtime));
        near(w.o('P').x, 250, 0.05);
        near(w.o('P').y, 60);
    });

    test(`${kind}: walks up and down steps`, () => {
        const s = world({Ground: GROUND,
            P: p,
            S1: {x: 200, y: 10, sy: 20, sx: 100, sz: 400},
            S2: {x: 300, y: 20, sy: 40, sx: 100, sz: 400},
            S3: {x: 450, y: 30, sy: 60, sx: 200, sz: 400}});
        s.run(45, () => move(s.t('P'), 10, 0, 0, s.runtime));
        near(s.o('P').x, 450, 0.5);
        near(s.o('P').y, 120);
        s.run(45, () => move(s.t('P'), -10, 0, 0, s.runtime));
        near(s.o('P').y, 60);
        near(s.o('P').x, 0, 0.5);
    });

    test(`${kind}: walks up and down ramps without sliding`, () => {
        // Tall at the front (-z), so walk towards -z
        const r = world({Ground: GROUND, P: p, Ramp: {shape: 'wedge', z: -300, y: 50, sx: 200, sy: 100, sz: 300}});
        r.run(30, () => move(r.t('P'), 0, 0, -10, r.runtime));
        assert.ok(r.o('P').y > 100, `on the ramp: ${r.o('P').y}`);
        near(r.o('P').z, -300, 1);
        const y = r.o('P').y;
        r.run(60);
        near(r.o('P').y, y, 1e-6);
        near(r.o('P').z, -300, 1);
        r.run(30, () => move(r.t('P'), 0, 0, 10, r.runtime));
        near(r.o('P').y, 60);
    });
});

test('too high steps and too steep slopes block the way', () => {
    const w = world({Ground: GROUND, P: PLAYER, S: {x: 200, y: 25, sy: 50, sx: 100, sz: 400}});
    w.run(40, () => move(w.t('P'), 10, 0, 0, w.runtime));
    near(w.o('P').y, 60, 0.05);
    assert.ok(w.o('P').x < 150);
    const r = world({Ground: GROUND, P: PLAYER, R: {shape: 'wedge', z: -200, y: 150, sx: 400, sy: 300, sz: 100}});
    r.run(60, () => move(r.t('P'), 0, 0, -10, r.runtime));
    near(r.o('P').y, 60, 0.5);
});

test('platforms carry riders up, down, sideways and around', () => {
    const w = world({Ground: GROUND,
        Lift: {y: 100, sx: 300, sy: 20, sz: 300},
        P: Object.assign({}, PLAYER, {y: 170, x: 50}),
        C: {body: 'dynamic', y: 160, x: -90}});
    w.run(5);
    w.run(60, i => {
        w.o('Lift').y += i < 30 ? 6 : -6;
        w.o('Lift').x += 5;
    });
    near(w.o('P').x, 350, 0.05);
    near(w.o('C').x, 210, 0.05);
    near(w.o('P').y, 170, 0.05);
    near(w.o('C').y, 160, 0.05);
    w.run(30, () => {
        w.o('Lift').yaw += 3;
    });
    near(w.o('P').x, 300, 0.2);
    near(w.o('P').z, 50, 0.2);
});

test('characters push loose things, stacks stay put', () => {
    const w = world({Ground: GROUND, P: PLAYER, Box: {x: 150, y: 50, body: 'dynamic'}});
    w.run(30, () => move(w.t('P'), 10, 0, 0, w.runtime));
    near(w.o('P').x, 300, 1);
    assert.ok(w.o('Box').x >= 381, `${w.o('Box').x}`);
    const s = world({Ground: GROUND,
        A: {y: 60, body: 'dynamic'},
        B: {y: 180, body: 'dynamic', yaw: 20},
        C: {y: 300, body: 'dynamic', x: 10}});
    s.run(300);
    near(s.o('A').y, 50);
    near(s.o('B').y, 150, 0.02);
    near(s.o('C').y, 250, 0.03);
    near(s.o('C').x, 10, 1e-6);
});

test('overlaps are pushed out instead of exploding', () => {
    const w = world({Ground: GROUND, P: Object.assign({}, PLAYER, {y: 20})});
    w.run(3);
    near(w.o('P').y, 60);
    const c = world({Ground: GROUND, P: PLAYER, Wall: {x: 200, y: 100, sy: 200, sz: 500}});
    c.run(30, () => {
        c.o('Wall').x -= 5;
    });
    near(c.o('P').x, 50 - 50 - 32, 0.05);
});

test('zones, fast crossings, rays and hitboxes', () => {
    const w = world({Ground: GROUND,
        Coin: {shape: 'cylinder', body: 'zone', x: 300, y: 60, sx: 60, sy: 10, sz: 60, pitch: 90},
        Bullet: {shape: 'sphere', body: 'zone', sx: 10, sy: 10, sz: 10, x: 300, y: 60, z: 500},
        P: PLAYER});
    assert.equal(touching(w.t('Bullet'), 'Coin', w.runtime), false);
    move(w.t('Bullet'), 0, 0, -1000, w.runtime);
    assert.equal(touching(w.t('Bullet'), 'Coin', w.runtime), true);
    const hit = raycast(w.runtime, [0, 400, 0], [0, -1, 0], 1000, null);
    assert.equal(hit.target.sprite.name, 'P');
    near(hit.distance, 280);
    near(hit.normal[1], 1);
    w.o('P').hitboxes = {sword: {shape: 'box', w: 20, h: 20, d: 100, x: 0, y: 0, z: 80}};
    w.o('Coin').x = 0;
    w.o('Coin').z = -120;
    assert.deepEqual(inHitbox(w.t('P'), 'sword', 'Coin', w.runtime).map(t => t.sprite.name), ['Coin']);
    assert.equal(hitBy(w.t('Coin'), 'sword', 'P', w.runtime), true);
    w.o('P').yaw = 180;
    assert.equal(hitBy(w.t('Coin'), 'sword', 'P', w.runtime), false);
});

test('a mesh collides with its own surface', () => {
    // An L-shaped floor made of one concave mesh: the notch is really empty
    const v = [0, 0, 0, 200, 0, 0, 200, 0, 100, 100, 0, 100, 100, 0, 200, 0, 0, 200,
        0, 50, 0, 200, 50, 0, 200, 50, 100, 100, 50, 100, 100, 50, 200, 0, 50, 200];
    const f = [[0, 1, 2, 3], [0, 3, 4, 5], [6, 9, 8, 7], [6, 11, 10, 9]];
    for (let i = 0; i < 6; i++) f.push([i, i + 6, ((i + 1) % 6) + 6, (i + 1) % 6]);
    const part = {kind: 'poly', mesh: {v, f}, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, sx: 100, sy: 100, sz: 100};
    const model = {rev: 1, parts: [part], size: [200, 50, 200], center: [0, 0, 0]};
    const ball = {shape: 'sphere', body: 'dynamic', sx: 40, sy: 40, sz: 40, y: 200};
    const w = world({Ground: GROUND,
        L: {model, y: 0},
        A: Object.assign({}, ball, {x: 50, z: 50}),
        B: Object.assign({}, ball, {x: 160, z: 160})});
    w.run(60);
    near(w.o('A').y, 70);
    near(w.o('B').y, 20);
});

test('modifiers count for physics: things fall through a hole that another part cuts', () => {
    const place = {x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, sx: 100, sy: 100, sz: 100};
    const slab = Object.assign({}, place, {id: 'slab', kind: 'poly', mesh: primitive('box'), sx: 400, sy: 20, sz: 400});
    const drill = Object.assign({}, place, {id: 'drill', kind: 'shape', shape: 'cylinder', x: 100});
    const floor = mods => ({y: 200,
        model: {rev: 1, parts: [Object.assign({}, slab, {mods}), drill], size: [400, 20, 400], center: [0, 0, 0]}});
    const ball = {shape: 'sphere', body: 'dynamic', sx: 40, sy: 40, sz: 40, y: 300};
    const w = world({Ground: GROUND,
        Floor: floor([{type: 'boolean', op: 'cut', with: 'drill', on: true}]),
        A: Object.assign({}, ball, {x: 100}),
        B: Object.assign({}, ball, {x: -100})});
    w.run(90);
    near(w.o('A').y, 20); // through the hole, down to the ground
    near(w.o('B').y, 230); // on the slab
    // Switched off, the drill is an ordinary part again
    const solid = world({Ground: GROUND,
        Floor: floor([{type: 'boolean', op: 'cut', with: 'drill', on: false}]),
        A: Object.assign({}, ball, {x: 100, y: 400})});
    solid.run(90);
    near(solid.o('A').y, 270);
});

test('custom speeds and gravity', () => {
    updateWorld({gravity: 0});
    const w = world({A: {body: 'character', y: 50}});
    rt(w.t('A')).vx = 300;
    w.run(30);
    near(w.o('A').x, 300);
    near(w.o('A').y, 50);
    updateWorld({gravity: 100});
});

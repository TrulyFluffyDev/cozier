import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SKIN, colliderOf, gap, separate, sweep, touches} from '../src/plus/space3d/collide.js';

const obj = patch => Object.assign({shape: 'box', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, sx: 100, sy: 100, sz: 100,
    body: 'solid'}, patch);
const near = (a, b, e = 1e-4) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);
const dist = (a, b, r) => gap(colliderOf(obj(a)).pieces[0], colliderOf(obj(b)).pieces[0], r).d;

test('distances match the real shapes', () => {
    near(dist({}, {}, [150, 0, 0]), 50);
    near(dist({shape: 'sphere'}, {shape: 'sphere'}, [150, 0, 0]), 50);
    near(dist({shape: 'sphere'}, {}, [100, 100, 0]), (Math.SQRT2 * 50) - 50);
    near(dist({shape: 'capsule'}, {}, [0, 130, 0]), 30);
    // A cube turned 45 degrees reaches out by its corner
    near(dist({yaw: 45}, {}, [150, 0, 0]), 100 - (50 * Math.SQRT2));
    // Stretched sphere (ellipsoid)
    near(dist({shape: 'sphere', sx: 200}, {}, [200, 0, 0]), 50);
    near(dist({shape: 'capsule', sx: 80, sy: 120, sz: 80}, {}, [0, 140, 0]), 30);
    near(dist({shape: 'cylinder', pitch: 90}, {shape: 'cone'}, [0, 140, 0]), 40);
});

test('touching follows the shape, not its box', () => {
    const ball = colliderOf(obj({shape: 'sphere'}));
    // Corners of the boxes overlap, the balls don't
    assert.equal(touches(ball, ball, [80, 80, 0]), false);
    assert.equal(touches(ball, ball, [60, 60, 0]), true);
    // Through the hole of a ring
    const ring = colliderOf(obj({shape: 'torus', sx: 300, sy: 300, sz: 300}));
    const small = colliderOf(obj({shape: 'sphere', sx: 40, sy: 40, sz: 40}));
    assert.equal(touches(small, ring, [0, 0, 0]), false);
    assert.equal(touches(small, ring, [108, 0, 0]), true);
});

test('sweeps stop exactly at the surface and never tunnel', () => {
    const a = colliderOf(obj({sx: 10, sy: 10, sz: 10}));
    const wall = colliderOf(obj({sx: 1, sy: 500, sz: 500}));
    const hit = sweep(a, wall, [-1000, 0, 0], [1e6, 0, 0]);
    near(-1000 + (hit.t * 1e6), -5.5 - SKIN, 1e-6);
    near(hit.n[0], -1);
    // Every shape lands on the floor at its real height
    const floor = colliderOf(obj({sx: 3000, sy: 20, sz: 3000}));
    [['box', 50], ['sphere', 50], ['cylinder', 50], ['cone', 50], ['capsule', 50], ['wedge', 50], ['torus', 50],
        ['plane', 0]].forEach(([shape, half]) => {
        [100, 80, 237].forEach(sy => {
            const c = colliderOf(obj({shape, sy, sx: 80}));
            const h = sweep(c, floor, [17, 900, -31], [0, -2000, 0]);
            near(900 - (h.t * 2000), 10 + (half * sy / 100) + SKIN, 0.004);
            near(h.n[1], 1);
        });
    });
});

test('sliding over the seam between two floor tiles is not a hit', () => {
    const tile = colliderOf(obj({}));
    ['box', 'sphere', 'capsule', 'cylinder'].forEach(shape => {
        const c = colliderOf(obj({shape, sx: 80, sz: 80}));
        const y = 100 + SKIN;
        assert.equal(sweep(c, tile, [-200, y, 0], [400, 0, 0]), null, shape);
    });
});

test('overlaps separate by the shortest way out', () => {
    const cube = colliderOf(obj({}));
    const e = separate(cube, cube, [90, 10, 5]);
    near(e.depth, 10, 1e-3);
    near(e.n[0], 1, 1e-3);
    const ball = colliderOf(obj({shape: 'sphere'}));
    const s = separate(ball, cube, [0, 95, 0]);
    near(s.depth, 5, 1e-3);
    near(s.n[1], 1, 1e-3);
    const egg = colliderOf(obj({shape: 'sphere', sy: 200}));
    near(separate(egg, cube, [0, 140, 0]).depth, 10, 1e-2);
});

test('random shapes: separating really separates', () => {
    let seed = 7;
    const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
    };
    const shapes = ['box', 'sphere', 'cylinder', 'cone', 'capsule', 'wedge'];
    const make = () => colliderOf(obj({shape: shapes[Math.floor(rnd() * 6)], yaw: rnd() * 360, pitch: rnd() * 360,
        roll: rnd() * 360, sx: 20 + (rnd() * 300), sy: 20 + (rnd() * 300), sz: 20 + (rnd() * 300)}));
    for (let i = 0; i < 3000; i++) {
        const a = make();
        const b = make();
        const r = [(rnd() - 0.5) * 300, (rnd() - 0.5) * 300, (rnd() - 0.5) * 300];
        const e = separate(a, b, r);
        if (e) {
            const k = e.depth + 0.02;
            const moved = [0, 1, 2].map(j => r[j] + (e.n[j] * k));
            assert.equal(touches(a, b, moved, 0), false, `still overlapping at ${i}`);
        }
        // Sweeping in from far away ends right at the surface
        const far = [0, 1, 2].map(j => r[j] + 2000);
        const h = sweep(a, b, far, [-2000, -2000, -2000]);
        if (h) {
            const at = far.map(v => v - (2000 * h.t));
            const d = gap(a.pieces[0], b.pieces[0], at).d;
            assert.ok(d > 0 && d < SKIN * 2, `gap ${d} at ${i}`);
        } else {
            assert.equal(e, null, `missed at ${i}`);
        }
    }
});

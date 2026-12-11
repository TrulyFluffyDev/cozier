import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as poly from '../src/plus/space3d/poly.js';
import {bevelEdges, sharpEdges} from '../src/plus/space3d/bevel.js';
import {combine} from '../src/plus/space3d/boolean.js';
import {KINDS, addModifier, halve, helpersOf, makeModifier, meshWith} from '../src/plus/space3d/modifiers.js';

/** Closed and consistently facing outward: every edge is used once each way. */
const assertSolid = (mesh, label) => {
    const seen = new Set();
    mesh.f.forEach(f => f.forEach((a, i) => {
        const key = `${a}>${f[(i + 1) % f.length]}`;
        assert.ok(!seen.has(key), `${label}: edge ${key} used twice`);
        seen.add(key);
    }));
    seen.forEach(key => {
        const [a, b] = key.split('>');
        assert.ok(seen.has(`${b}>${a}`), `${label}: open edge ${key}`);
    });
    assert.ok(mesh.v.every(Number.isFinite), `${label}: broken numbers`);
};
const volume = mesh => {
    const t = poly.toTriangles(mesh).position;
    let sum = 0;
    for (let i = 0; i < t.length; i += 9) {
        sum += ((t[i] * ((t[i + 4] * t[i + 8]) - (t[i + 5] * t[i + 7]))) -
            (t[i + 1] * ((t[i + 3] * t[i + 8]) - (t[i + 5] * t[i + 6]))) +
            (t[i + 2] * ((t[i + 3] * t[i + 7]) - (t[i + 4] * t[i + 6])))) / 6;
    }
    return sum;
};
const near = (a, b, e = 1, label = '') => assert.ok(Math.abs(a - b) <= e, `${label} ${a} is not ${b}`);
const box = () => poly.primitive('box');
const points = mesh => Array.from({length: poly.count(mesh)}, (_, i) => i);
const moved = (mesh, dx, dy, dz, k = [1, 1, 1]) => poly.transform(mesh, points(mesh),
    p => [(p[0] * k[0]) + dx, (p[1] * k[1]) + dy, (p[2] * k[2]) + dz]);
const part = (mesh, mods, patch) => Object.assign({id: 'a',
    kind: 'poly',
    mesh,
    mods,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    sx: 100,
    sy: 100,
    sz: 100}, patch);
const mod = (type, patch) => Object.assign(makeModifier(type), patch);
const run = (mesh, ...mods) => meshWith(part(mesh, mods));

test('bevel: one edge, several edges and every edge stay closed', () => {
    const cube = box();
    const edges = poly.edgesOf(cube);
    for (const segments of [1, 2, 3, 6]) {
        for (let n = 1; n <= 12; n++) {
            const r = bevelEdges(cube, new Set(edges.slice(0, n)), 10, segments);
            assertSolid(r.mesh, `${n} edges, ${segments} segments`);
            assert.ok(volume(r.mesh) < 1e6 && volume(r.mesh) > 9e5, `${n} edges, ${segments} segments`);
        }
    }
    const one = bevelEdges(cube, new Set([edges[0]]), 10, 1);
    near(volume(one.mesh), 1e6 - (10 * 10 / 2 * 100), 1);
    assert.equal(bevelEdges(cube, new Set(edges), 10, 1).mesh.f.length, 6 + 12 + 8);
    // A fully rounded cube has a known volume
    const r = 10;
    const exact = (80 ** 3) + (6 * 80 * 80 * r) + (3 * Math.PI * r * r * 80) + (4 / 3 * Math.PI * (r ** 3));
    near(volume(bevelEdges(cube, new Set(edges), r, 6).mesh), exact, 1500);
});

test('bevel: random edges of every shape, and widths that do not fit', () => {
    let seed = 7;
    const random = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
    };
    ['box', 'cylinder', 'cone', 'sphere', 'torus', 'wedge', 'capsule', 'plane'].forEach(shape => {
        const mesh = poly.primitive(shape);
        for (let n = 0; n < 25; n++) {
            const picked = new Set(poly.edgesOf(mesh).filter(() => random() < 0.3));
            const r = bevelEdges(mesh, picked, random() * 60, 1 + Math.floor(random() * 4));
            if (shape !== 'plane') assertSolid(r.mesh, `${shape} ${n}`);
            assert.ok(r.mesh.v.every(v => Math.abs(v) < 51), `${shape} ${n} grew`);
        }
        const all = bevelEdges(mesh, sharpEdges(mesh, 30), 500, 2);
        assert.ok(all.mesh.v.every(v => Math.abs(v) <= 51), `${shape} grew`);
    });
});

test('bevel: an inner corner fills in', () => {
    const r = poly.extrudeFaces(poly.insetFaces(box(), new Set([2]), 0.5).mesh, new Set([2]), 40);
    const inner = new Set(poly.edgesOf(r.mesh).filter(k => poly.edgeOf(k).every(i => {
        const p = poly.point(r.mesh, i);
        return Math.abs(p[1] - 50) < 0.1 && Math.abs(p[0]) < 30 && Math.abs(p[2]) < 30;
    })));
    assert.equal(inner.size, 4);
    const b = bevelEdges(r.mesh, inner, 5, 3);
    assertSolid(b.mesh, 'inner');
    assert.ok(volume(b.mesh) > volume(r.mesh));
});

test('cut, join and overlap have exactly the right volume', () => {
    const a = box();
    const half = moved(box(), 50, 50, 50);
    [['cut', 875000], ['join', 1875000], ['overlap', 125000]].forEach(([op, v]) => {
        const r = combine(a, half, op);
        assertSolid(r, op);
        near(volume(r), v, 5, op);
    });
    // A bar all the way through makes a tunnel
    const r = combine(a, moved(box(), 0, 0, 0, [0.4, 0.4, 2]), 'cut');
    assertSolid(r, 'tunnel');
    near(volume(r), 1e6 - (40 * 40 * 100), 5);
    assert.ok(r.f.length <= 12, `${r.f.length} faces`);
    // Sharing a side
    const beside = moved(box(), 100, 0, 0);
    near(volume(combine(a, beside, 'join')), 2e6, 5);
    assertSolid(combine(a, beside, 'join'), 'beside');
    near(volume(combine(a, beside, 'cut')), 1e6, 5);
    const onTop = moved(box(), 0, 75, 0, [0.5, 0.5, 0.5]);
    assertSolid(combine(a, onTop, 'join'), 'on top');
    near(volume(combine(a, onTop, 'join')), 1125000, 5);
    // Apart
    near(volume(combine(a, moved(box(), 300, 0, 0), 'cut')), 1e6, 1);
    assert.equal(combine(a, moved(box(), 300, 0, 0), 'overlap').f.length, 0);
});

test('cutting with round shapes stays closed and adds up', () => {
    ['sphere', 'cylinder', 'cone', 'torus', 'capsule', 'wedge'].forEach(shape => {
        const a = box();
        const b = moved(poly.primitive(shape), 31.3, 27.7, 12.1, [0.83, 1.07, 0.91]);
        const [cut, both, all] = ['cut', 'overlap', 'join'].map(op => combine(a, b, op));
        [cut, both, all].forEach((m, i) => assertSolid(m, `${shape} ${i}`));
        near(volume(cut) + volume(both), 1e6, 60, shape);
        near(volume(all), 1e6 + volume(b) - volume(both), 60, shape);
    });
});

test('a hole can be beveled', () => {
    const r = combine(box(), moved(poly.primitive('cylinder'), 0, 0, 0, [0.5, 2, 0.5]), 'cut');
    assertSolid(r, 'drilled');
    const b = bevelEdges(r, sharpEdges(r, 30), 3, 2);
    assertSolid(b.mesh, 'drilled and beveled');
    assert.ok(volume(b.mesh) < volume(r) - 1000, 'the bevel is really there');
    // Tiny edges next to a cut don't switch the bevel off everywhere else
    const dented = combine(box(), moved(poly.primitive('sphere'), 0, 60, 0), 'cut');
    const c = bevelEdges(dented, sharpEdges(dented, 30), 6, 2);
    assertSolid(c.mesh, 'dented and beveled');
    assert.ok(c.mesh.v.every(v => Math.abs(v) < 50.01), 'stays inside the box');
    const cornerGone = !c.mesh.v.some((v, i) => i % 3 === 0 && [0, 1, 2].every(a => Math.abs(c.mesh.v[i + a]) === 50));
    assert.ok(cornerGone, 'corners are beveled');
    assert.ok(volume(c.mesh) < volume(dented) - 5000);
});

test('mirror: half a shape becomes a whole one, closed along the middle', () => {
    const cube = box();
    const half = halve(cube, 0);
    assert.ok(half.v.every((v, i) => i % 3 || v >= 0));
    const whole = run(half, mod('mirror'));
    assertSolid(whole, 'mirrored');
    near(volume(whole), 1e6, 1);
    ['sphere', 'torus', 'cone', 'capsule'].forEach(s => {
        const mesh = poly.primitive(s);
        const r = run(mesh, mod('mirror', {x: true, z: true}));
        assertSolid(r, s);
        near(volume(r), volume(mesh), volume(mesh) * 0.001, s);
    });
    // Only one side of the model counts
    const right = cube.f.findIndex(f => f.every(i => cube.v[i * 3] === 50));
    const lump = poly.extrudeFaces(cube, new Set([right]), 50);
    near(volume(run(lump.mesh, mod('mirror'))), 2e6, 1);
    near(volume(run(lump.mesh, mod('mirror', {other: true}))), 1e6, 1);
});

test('array, thickness, deform and smooth', () => {
    near(volume(run(box(), mod('array', {count: 5}))), 5e6, 1);
    const ring = run(box(), mod('array', {shape: 'circle', count: 6, radius: 200}));
    assertSolid(ring, 'ring');
    near(volume(ring), 6e6, 100);
    const sheet = run(poly.primitive('plane'), mod('thickness', {amount: 10}));
    assertSolid(sheet, 'sheet');
    near(volume(sheet), 1e5, 1);
    near(volume(run(poly.primitive('plane'), mod('thickness', {amount: -10}))), 1e5, 1);
    near(volume(run(box(), mod('thickness', {amount: 10}))), 1e6 - (80 ** 3), 1);
    ['bend', 'twist'].forEach(kind => {
        const r = run(box(), mod('deform', {kind, amount: 90}));
        assertSolid(r, kind);
        near(volume(r), 1e6, 6e4, kind); // twisted sides are drawn as two flat triangles
    });
    assertSolid(run(box(), mod('deform', {kind: 'taper', amount: 50})), 'taper');
    const round = run(box(), mod('smooth', {levels: 3}));
    assertSolid(round, 'smooth');
    assert.equal(round.f.length, 6 * 64);
    assert.ok(volume(round) < 7e5 && volume(round) > 3e5);
    near(volume(run(box(), mod('smooth', {levels: 2, keep: true}))), 1e6, 1);
});

test('the list: order, off switch, and the same result object until something changes', () => {
    let mods = [];
    ['smooth', 'mirror', 'bevel', 'boolean'].forEach(t => {
        mods = addModifier(mods, makeModifier(t));
    });
    assert.deepEqual(mods.map(m => m.type), ['mirror', 'boolean', 'bevel', 'smooth']);
    const mesh = box();
    const p = part(mesh, [mod('array')]);
    assert.equal(meshWith(p), meshWith(p));
    assert.notEqual(meshWith(p), mesh);
    assert.equal(meshWith(part(mesh, [mod('array', {on: false})])), mesh);
    Object.keys(KINDS).forEach(t => assertSolid(run(box(), makeModifier(t)), t));
});

test('cutting with another part follows where both parts are', () => {
    const a = part(box(), [mod('boolean', {with: 'b'})], {x: 300, yaw: 90, sx: 200});
    const b = part(null, null, {id: 'b', kind: 'shape', shape: 'box', x: 300, y: 50, sx: 50, sz: 50});
    const model = {parts: [a, b]};
    const r = meshWith(a, model);
    assertSolid(r, 'cut by part');
    near(volume(r) * 2, 2e6 - (50 * 50 * 50), 5); // the mesh itself is half as long as the part
    assert.deepEqual(Array.from(helpersOf(model)), ['b']);
    // Two parts cutting each other don't hang
    const c = part(box(), [mod('boolean', {with: 'a'})], {id: 'b'});
    assert.ok(Array.isArray(meshWith(a, {parts: [a, c]}).f));
});

test('editing: loops, several cuts and bridge', () => {
    const tube = poly.primitive('cylinder');
    const height = (mesh, i) => mesh.v[(i * 3) + 1];
    const rim = poly.edgesOf(tube).find(k => poly.edgeOf(k).every(i => height(tube, i) === 50));
    assert.equal(poly.loopOf(tube, rim).size, 16);
    const ball = poly.primitive('sphere');
    const belt = poly.edgesOf(ball).find(k => poly.edgeOf(k).every(i => Math.abs(height(ball, i)) < 0.01));
    assert.equal(poly.loopOf(ball, belt).size, 16);
    const upright = poly.edgesOf(tube).find(k => new Set(poly.edgeOf(k).map(i => height(tube, i))).size === 2);
    const r = poly.loopCut(tube, upright, 0.5, 3);
    assertSolid(r.mesh, 'three cuts');
    assert.equal(r.edges.size, 48);
    near(volume(r.mesh), volume(tube), 1);

    // Top to bottom: a hole through the cube
    const cube = poly.insetFaces(box(), new Set([2, 3]), 0.5).mesh;
    const hole = poly.bridge(cube, 'face', new Set([2, 3]));
    assertSolid(hole.mesh, 'hole');
    near(volume(hole.mesh), 1e6 - (50 * 50 * 100), 1);
    // Ends with a different number of points
    const two = {v: tube.v.concat(moved(box(), 0, 200, 0).v),
        f: tube.f.concat(box().f.map(f => f.map(i => i + poly.count(tube))))};
    const ends = new Set(two.f.map((f, k) => k).filter(k =>
        [50, 150].some(y => two.f[k].every(i => height(two, i) === y))));
    assert.equal(ends.size, 2);
    const joined = poly.bridge(two, 'face', ends).mesh;
    assertSolid(joined, 'uneven bridge');
    assert.ok(volume(joined) > volume(tube) + 1e6 + 5e5);
});

test('editing: soft moves and colors', () => {
    const w = poly.softWeights(box(), new Set([0]), 120);
    assert.equal(w.get(0), 1);
    assert.equal(w.size, 4);
    const half = halve(box(), 0);
    const stuck = poly.moveWeighted(half, new Map(points(half).map(i => [i, 1])), p => [p[0] + 30, p[1], p[2]], [0]);
    assert.ok(stuck.v.some((v, i) => i % 3 === 0 && v === 0));
    assert.ok(stuck.v.some((v, i) => i % 3 === 0 && v === 80));

    // Colors follow their faces through every tool
    const red = poly.paint(box(), new Set([2]), '#ff0000');
    const isRed = m => m.f.filter((f, k) => poly.colorOf(m, k) === '#ff0000').length;
    assert.equal(isRed(poly.subdivide(red).mesh), 4);
    assert.equal(isRed(poly.insetFaces(red, new Set([2]), 0.5).mesh), 5);
    assert.equal(isRed(poly.extrudeFaces(red, new Set([2]), 10).mesh), 5);
    assert.equal(isRed(poly.remove(red, 'face', new Set([0]))), 1);
    assert.equal(isRed(run(red, mod('smooth', {levels: 1}))), 4);
    assert.equal(isRed(run(red, mod('mirror'))), 2);
    assert.equal(isRed(combine(red, moved(box(), 50, 50, 50), 'cut')), 1);
    assert.equal(isRed(poly.paint(red, new Set([2]), null)), 0);
});

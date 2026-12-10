import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as poly from '../src/plus/space3d/poly.js';

const SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'capsule', 'torus', 'wedge'];

/** Closed, consistently facing outward: every edge is used exactly twice, once each way. */
const assertSolid = (mesh, label) => {
    const seen = new Map();
    mesh.f.forEach(f => f.forEach((a, i) => {
        const key = `${a}>${f[(i + 1) % f.length]}`;
        assert.ok(!seen.has(key), `${label}: edge ${key} used twice`);
        seen.set(key, true);
    }));
    seen.forEach((v, key) => {
        const [a, b] = key.split('>');
        assert.ok(seen.has(`${b}>${a}`), `${label}: open edge ${key}`);
    });
    assert.ok(mesh.v.every(Number.isFinite));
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
const near = (a, b, e = 1) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);
const topFace = mesh => mesh.f.findIndex(f => f.every(i => mesh.v[(i * 3) + 1] === 50));

test('starting shapes are closed and face outward', () => {
    SHAPES.forEach(s => {
        const mesh = poly.primitive(s);
        assertSolid(mesh, s);
        assert.ok(volume(mesh) > 0, `${s} is inside out`);
    });
    near(volume(poly.primitive('box')), 1e6);
    near(volume(poly.primitive('wedge')), 5e5);
});

test('extrude adds exactly the new volume', () => {
    const box = poly.primitive('box');
    const r = poly.extrudeFaces(box, new Set([topFace(box)]), 30);
    assertSolid(r.mesh, 'extruded');
    near(volume(r.mesh), 1.3e6);
    assert.equal(r.mesh.f.length, 10);
    assert.deepEqual(r.normal, [0, 1, 0]);
    assert.equal(r.faces.size, 1);
    const [k] = r.faces;
    assert.ok(r.mesh.f[k].every(i => r.mesh.v[(i * 3) + 1] === 80));
    // Two faces next to each other go together
    const two = poly.extrudeFaces(box, new Set([topFace(box), 4]), 10);
    assertSolid(two.mesh, 'two faces');
    // A whole shape
    assertSolid(poly.extrudeFaces(poly.primitive('sphere'), new Set([0, 1, 2, 17, 18]), 10).mesh, 'sphere patch');
});

test('inset, subdivide and loop cut keep the shape', () => {
    SHAPES.forEach(s => {
        const mesh = poly.primitive(s);
        const all = new Set(mesh.f.map((f, k) => k));
        const v = volume(mesh);
        const inset = poly.insetFaces(mesh, all, 0.3).mesh;
        assertSolid(inset, `${s} inset`);
        near(volume(inset) / v, 1, 0.02);
        const half = poly.subdivide(mesh, new Set([0, 1])).mesh;
        assertSolid(half, `${s} part subdivided`);
        const sub = poly.subdivide(mesh).mesh;
        assertSolid(sub, `${s} subdivided`);
        near(volume(sub) / v, 1, 0.02);
        poly.edgesOf(mesh).forEach(e => {
            const cut = poly.loopCut(mesh, e);
            assertSolid(cut.mesh, `${s} loop cut ${e}`);
            near(volume(cut.mesh) / v, 1, 0.02);
        });
    });
    const cut = poly.loopCut(poly.primitive('box'), '0,1');
    assert.equal(cut.edges.size, 4);
    assert.equal(cut.mesh.f.length, 10);
});

test('delete, fill, merge, weld and flip', () => {
    const box = poly.primitive('box');
    const open = poly.remove(box, 'face', new Set([topFace(box)]));
    assert.equal(open.f.length, 5);
    const rim = new Set();
    for (let i = 0; i < poly.count(open); i++) if (open.v[(i * 3) + 1] === 50) rim.add(i);
    const closed = poly.fill(open, rim).mesh;
    assertSolid(closed, 'filled');
    near(volume(closed), 1e6);
    assert.equal(poly.fill(closed, rim), null);
    // Merging the top into one point makes a pyramid
    const top = new Set(box.f[topFace(box)]);
    const pyramid = poly.mergePoints(box, top);
    assertSolid(pyramid.mesh, 'pyramid');
    near(volume(pyramid.mesh), 1e6 / 3);
    assert.equal(pyramid.points.size, 1);
    near(volume(poly.flip(box)), -1e6);
    assert.equal(poly.remove(box, 'vertex', new Set([0])).f.length, 3);
    // Loose triangles come back as one closed shape
    const tri = poly.fromTriangles(poly.toTriangles(poly.primitive('sphere')).position);
    assertSolid(tri, 'welded');
    assert.equal(poly.count(tri), poly.count(poly.primitive('sphere')));
});

test('selections convert between points, edges and faces', () => {
    const box = poly.primitive('box');
    const pts = poly.pointsOf(box, 'face', new Set([topFace(box)]));
    assert.equal(pts.size, 4);
    assert.equal(poly.convertSelection(box, pts, 'edge').size, 4);
    assert.deepEqual(Array.from(poly.convertSelection(box, pts, 'face')), [topFace(box)]);
});

test('faces with a notch are filled correctly', () => {
    // An L drawn as a single six-cornered face
    const mesh = {v: [0, 0, 0, 20, 0, 0, 20, 10, 0, 10, 10, 0, 10, 20, 0, 0, 20, 0], f: [[0, 1, 2, 3, 4, 5]]};
    const t = poly.toTriangles(mesh).position;
    let area = 0;
    for (let i = 0; i < t.length; i += 9) {
        const a = ((t[i + 3] - t[i]) * (t[i + 7] - t[i + 1])) - ((t[i + 4] - t[i + 1]) * (t[i + 6] - t[i]));
        assert.ok(a > 0);
        area += a / 2;
    }
    near(area, 300, 1e-6);
});

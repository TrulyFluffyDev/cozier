/**
 * Polygon meshes for the Model workspace, and everything you can do to them.
 *
 * A mesh is `{v: [x, y, z, ...], f: [[i, j, k, ...], ...]}`: corner points, and faces listing their
 * corners counter-clockwise seen from outside. Every operation returns a new mesh (undo and the
 * physics cache rely on that) and, where it makes sense, what to select next.
 */
import {add, cross, dot, faceNormal, length, normalize, scale, sub, triangulate} from './collide';

const round = v => Math.round(v * 1000) / 1000;
const point = (mesh, i) => [mesh.v[i * 3], mesh.v[(i * 3) + 1], mesh.v[(i * 3) + 2]];
const copy = mesh => ({v: mesh.v.slice(), f: mesh.f.map(f => f.slice())});
const count = mesh => mesh.v.length / 3;
const push = (mesh, p) => {
    mesh.v.push(round(p[0]), round(p[1]), round(p[2]));
    return count(mesh) - 1;
};
const average = list => scale(list.reduce((a, b) => add(a, b), [0, 0, 0]), 1 / (list.length || 1));
const centerOf = (mesh, f) => average(f.map(i => point(mesh, i)));
const edgeKey = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
const edgeOf = key => key.split(',').map(Number);

/** Every edge once, as "a,b" keys. */
const edgesOf = mesh => {
    const set = new Set();
    mesh.f.forEach(f => f.forEach((a, i) => set.add(edgeKey(a, f[(i + 1) % f.length]))));
    return Array.from(set);
};

/** Drop broken faces and points nothing uses. Returns the mesh and where each old point went. */
const tidy = mesh => {
    const f = [];
    const from = [];
    mesh.f.forEach((face, k) => {
        const clean = face.filter((i, n) => i !== face[(n + 1) % face.length]);
        if (new Set(clean).size < 3) return;
        f.push(clean);
        from.push(k);
    });
    const map = new Array(count(mesh)).fill(-1);
    const v = [];
    f.forEach(face => face.forEach((i, n) => {
        if (map[i] < 0) {
            map[i] = v.length / 3;
            v.push(mesh.v[i * 3], mesh.v[(i * 3) + 1], mesh.v[(i * 3) + 2]);
        }
        face[n] = map[i];
    }));
    return {mesh: {v, f}, map, faces: from};
};

/* ---------- Starting shapes (same size and proportions as the simple shapes) ---------- */

/** Spin a profile (top to bottom, [radius, height]) around the vertical axis. */
const lathe = (profile, n) => {
    const mesh = {v: [], f: []};
    const rings = profile.map(([r, y]) => {
        if (r === 0) return [push(mesh, [0, y, 0])];
        const ring = [];
        for (let i = 0; i < n; i++) {
            const a = i / n * Math.PI * 2;
            ring.push(push(mesh, [Math.sin(a) * r, y, Math.cos(a) * r]));
        }
        return ring;
    });
    for (let k = 0; k < rings.length - 1; k++) {
        const [up, down] = [rings[k], rings[k + 1]];
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            if (up.length === 1) mesh.f.push([up[0], down[i], down[j]]);
            else if (down.length === 1) mesh.f.push([up[i], down[0], up[j]]);
            else mesh.f.push([up[i], down[i], down[j], up[j]]);
        }
    }
    if (rings[0].length > 1) mesh.f.push(rings[0].slice());
    const last = rings[rings.length - 1];
    if (last.length > 1) mesh.f.push(last.slice().reverse());
    return mesh;
};

const arc = (r, y, from, to, steps) => {
    const list = [];
    for (let i = 0; i <= steps; i++) {
        const a = (from + ((to - from) * i / steps)) * Math.PI / 180;
        const x = Math.cos(a) * r;
        list.push([x < 1e-9 ? 0 : x, y + (Math.sin(a) * r)]);
    }
    return list;
};

const primitive = shape => {
    switch (shape) {
    case 'plane': return {v: [-50, 0, -50, 50, 0, -50, 50, 0, 50, -50, 0, 50], f: [[3, 2, 1, 0]]};
    case 'sphere': return lathe(arc(50, 0, 90, -90, 8), 16);
    case 'cylinder': return lathe([[50, 50], [50, -50]], 16);
    case 'cone': return lathe([[0, 50], [50, -50]], 16);
    case 'capsule': return lathe(arc(40, 10, 90, 0, 4).concat(arc(40, -10, 0, -90, 4)), 16);
    case 'wedge': return {v: [-50, -50, 50, 50, -50, 50, 50, -50, -50, -50, -50, -50, 50, 50, -50, -50, 50, -50],
        f: [[0, 1, 4, 5], [3, 2, 1, 0], [2, 3, 5, 4], [1, 2, 4], [3, 0, 5]]};
    case 'torus': {
        const mesh = {v: [], f: []};
        const n = 20;
        const m = 8;
        for (let i = 0; i < n; i++) {
            const a = i / n * Math.PI * 2;
            for (let j = 0; j < m; j++) {
                const b = j / m * Math.PI * 2;
                const r = 36 + (Math.cos(b) * 14);
                push(mesh, [Math.cos(a) * r, Math.sin(a) * r, Math.sin(b) * 14]);
            }
        }
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < m; j++) {
                const i2 = (i + 1) % n;
                const j2 = (j + 1) % m;
                mesh.f.push([(i * m) + j, (i2 * m) + j, (i2 * m) + j2, (i * m) + j2]);
            }
        }
        return mesh;
    }
    default: return {v: [-50, -50, 50, 50, -50, 50, 50, 50, 50, -50, 50, 50,
        -50, -50, -50, 50, -50, -50, 50, 50, -50, -50, 50, -50],
    f: [[0, 1, 2, 3], [5, 4, 7, 6], [3, 2, 6, 7], [4, 5, 1, 0], [1, 5, 6, 2], [4, 0, 3, 7]]};
    }
};

/* ---------- Selections ---------- */

/** Points belonging to a selection of points, edges ("a,b") or faces (indices). */
const pointsOf = (mesh, mode, picked) => {
    const set = new Set();
    picked.forEach(k => {
        if (mode === 'vertex') set.add(k);
        else if (mode === 'edge') edgeOf(k).forEach(i => set.add(i));
        else if (mesh.f[k]) mesh.f[k].forEach(i => set.add(i));
    });
    return set;
};

/** The same selection seen in another mode (only what is fully covered by the points). */
const convertSelection = (mesh, points, mode) => {
    if (mode === 'vertex') return new Set(points);
    if (mode === 'edge') return new Set(edgesOf(mesh).filter(k => edgeOf(k).every(i => points.has(i))));
    const set = new Set();
    mesh.f.forEach((f, k) => {
        if (f.every(i => points.has(i))) set.add(k);
    });
    return set;
};

/* ---------- Operations ---------- */

/** Directed edges of some faces that no other face of the group shares. */
const outline = (mesh, faces) => {
    const seen = new Map();
    faces.forEach(k => mesh.f[k].forEach((a, i) => {
        const b = mesh.f[k][(i + 1) % mesh.f[k].length];
        const key = edgeKey(a, b);
        if (seen.has(key)) seen.set(key, null);
        else seen.set(key, [a, b]);
    }));
    return Array.from(seen.values()).filter(Boolean);
};

/** Pull faces out, leaving walls behind them. */
const extrudeFaces = (mesh, picked, distance = 0) => {
    const faces = Array.from(picked).filter(k => mesh.f[k]);
    const next = copy(mesh);
    const border = outline(mesh, faces);
    const normal = normalize(faces.reduce((n, k) => add(n, faceNormal(mesh.v, mesh.f[k])), [0, 0, 0]));
    const twin = new Map();
    faces.forEach(k => {
        next.f[k] = next.f[k].map(i => {
            if (!twin.has(i)) twin.set(i, push(next, add(point(mesh, i), scale(normal, distance))));
            return twin.get(i);
        });
    });
    border.forEach(([a, b]) => next.f.push([a, b, twin.get(b), twin.get(a)]));
    const t = tidy(next);
    return {mesh: t.mesh, faces: new Set(faces.map(k => t.faces.indexOf(k)).filter(k => k >= 0)), normal};
};

/** Pull edges out into new faces (for open meshes like planes). */
const extrudeEdges = (mesh, picked, offset = [0, 0, 0]) => {
    const next = copy(mesh);
    const twin = new Map();
    const other = i => {
        if (!twin.has(i)) twin.set(i, push(next, add(point(mesh, i), offset)));
        return twin.get(i);
    };
    const directed = new Map();
    mesh.f.forEach(f => f.forEach((a, i) => directed.set(`${a}>${f[(i + 1) % f.length]}`, true)));
    const edges = new Set();
    picked.forEach(k => {
        let [a, b] = edgeOf(k);
        if (!directed.has(`${a}>${b}`)) [a, b] = [b, a];
        next.f.push([b, a, other(a), other(b)]);
        edges.add(edgeKey(other(a), other(b)));
    });
    return {mesh: next, edges};
};

/** Shrink each face inside itself, with a rim around it. amount: 0 (no change) to 1 (a point). */
const insetFaces = (mesh, picked, amount = 0.25) => {
    const next = copy(mesh);
    const k = Math.max(0.01, Math.min(0.99, amount));
    Array.from(picked).forEach(n => {
        const f = mesh.f[n];
        if (!f) return;
        const c = centerOf(mesh, f);
        const inner = f.map(i => {
            const p = point(mesh, i);
            return push(next, add(p, scale(sub(c, p), k)));
        });
        next.f[n] = inner;
        f.forEach((a, i) => {
            const j = (i + 1) % f.length;
            next.f.push([a, f[j], inner[j], inner[i]]);
        });
    });
    return {mesh: next, faces: new Set(picked)};
};

/** Split faces into four (neighbours get the new edge points too, so there are no cracks). */
const subdivide = (mesh, picked) => {
    const next = {v: mesh.v.slice(), f: []};
    const faces = picked && picked.size ? picked : new Set(mesh.f.map((f, k) => k));
    const middle = new Map();
    faces.forEach(k => mesh.f[k].forEach((a, i) => {
        const b = mesh.f[k][(i + 1) % mesh.f[k].length];
        const key = edgeKey(a, b);
        if (!middle.has(key)) middle.set(key, push(next, average([point(mesh, a), point(mesh, b)])));
    }));
    const made = new Set();
    mesh.f.forEach((f, k) => {
        if (!faces.has(k)) {
            const face = [];
            f.forEach((a, i) => {
                face.push(a);
                const m = middle.get(edgeKey(a, f[(i + 1) % f.length]));
                if (typeof m === 'number') face.push(m);
            });
            next.f.push(face);
            return;
        }
        const c = push(next, centerOf(mesh, f));
        f.forEach((a, i) => {
            const before = f[(i + f.length - 1) % f.length];
            made.add(next.f.length);
            next.f.push([a, middle.get(edgeKey(a, f[(i + 1) % f.length])), c, middle.get(edgeKey(before, a))]);
        });
    });
    return {mesh: next, faces: made};
};

/** Cut a ring of four-sided faces in half, starting from one edge. at: 0..1 along the edge. */
const loopCut = (mesh, key, at = 0.5) => {
    const byEdge = new Map();
    mesh.f.forEach((f, k) => f.forEach((a, i) => {
        const e = edgeKey(a, f[(i + 1) % f.length]);
        if (!byEdge.has(e)) byEdge.set(e, []);
        byEdge.get(e).push(k);
    }));
    if (!byEdge.has(key)) return null;
    const next = copy(mesh);
    const cuts = new Map(); // edge -> new point
    const cutFaces = new Set();
    const cut = (a, b) => {
        const e = edgeKey(a, b);
        if (!cuts.has(e)) {
            cuts.set(e, push(next, add(scale(point(mesh, a), 1 - at), scale(point(mesh, b), at))));
        }
    };
    const walk = (a, b) => {
        // Points a and b stay on their own side all the way round
        let [p, q] = [a, b];
        let from = -1;
        for (;;) {
            cut(p, q);
            const here = from;
            const face = byEdge.get(edgeKey(p, q)).find(k => k !== here && !cutFaces.has(k) && mesh.f[k].length === 4);
            if (typeof face !== 'number') return;
            cutFaces.add(face);
            const f = mesh.f[face];
            const i = f.indexOf(p);
            const beside = f[(i + 1) % 4] === q ? [f[(i + 3) % 4], f[(i + 2) % 4]] : [f[(i + 1) % 4], f[(i + 2) % 4]];
            [p, q] = beside;
            from = face;
        }
    };
    const [a, b] = edgeOf(key);
    walk(a, b);
    walk(a, b);
    const edges = new Set();
    const result = [];
    next.f.forEach((f, k) => {
        if (cutFaces.has(k)) {
            const i = [0, 1].find(n => cuts.has(edgeKey(f[n], f[n + 1])) &&
                cuts.has(edgeKey(f[n + 2], f[(n + 3) % 4])));
            const m1 = cuts.get(edgeKey(f[i], f[i + 1]));
            const m2 = cuts.get(edgeKey(f[i + 2], f[(i + 3) % 4]));
            result.push([f[i], m1, m2, f[(i + 3) % 4]], [m1, f[i + 1], f[i + 2], m2]);
            edges.add(edgeKey(m1, m2));
            return;
        }
        // The ring ended here: keep the face whole, with the extra point on its edge
        const face = [];
        f.forEach((p, n) => {
            face.push(p);
            const m = cuts.get(edgeKey(p, f[(n + 1) % f.length]));
            if (typeof m === 'number') face.push(m);
        });
        result.push(face);
    });
    next.f = result;
    return {mesh: next, edges};
};

/** Delete faces, or everything touching some points or edges. */
const remove = (mesh, mode, picked) => {
    const gone = k => {
        const f = mesh.f[k];
        if (mode === 'face') return picked.has(k);
        if (mode === 'vertex') return f.some(i => picked.has(i));
        return f.some((a, i) => picked.has(edgeKey(a, f[(i + 1) % f.length])));
    };
    return tidy({v: mesh.v, f: mesh.f.filter((f, k) => !gone(k)).map(f => f.slice())}).mesh;
};

/** Join points into one, at their middle. */
const mergePoints = (mesh, points) => {
    const list = Array.from(points);
    if (list.length < 2) return null;
    const next = copy(mesh);
    const at = average(list.map(i => point(mesh, i)));
    const keep = list[0];
    next.v.splice(keep * 3, 3, ...at.map(round));
    next.f = next.f.map(f => f.map(i => (points.has(i) ? keep : i)));
    const t = tidy(next);
    return {mesh: t.mesh, points: new Set(t.map[keep] >= 0 ? [t.map[keep]] : [])};
};

/** Join points that are in the same place. */
const weld = (mesh, near = 0.01) => {
    const seen = new Map();
    const to = [];
    for (let i = 0; i < count(mesh); i++) {
        const key = point(mesh, i).map(v => Math.round(v / near))
            .join();
        if (!seen.has(key)) seen.set(key, i);
        to.push(seen.get(key));
    }
    return tidy({v: mesh.v, f: mesh.f.map(f => f.map(i => to[i]))}).mesh;
};

/** Turn faces inside out (all of them when nothing is picked). */
const flip = (mesh, picked) => ({
    v: mesh.v.slice(),
    f: mesh.f.map((f, k) => (!picked || !picked.size || picked.has(k) ? f.slice().reverse() : f.slice()))
});

/** Make a face out of the picked points. */
const fill = (mesh, points) => {
    const list = Array.from(points);
    if (list.length < 3) return null;
    const c = average(list.map(i => point(mesh, i)));
    let n = [0, 0, 0];
    for (let i = 0; i < list.length && length(n) < 1e-6; i++) {
        for (let j = i + 1; j < list.length; j++) {
            const x = cross(sub(point(mesh, list[i]), c), sub(point(mesh, list[j]), c));
            if (length(x) > length(n)) n = x;
        }
    }
    if (length(n) < 1e-6) return null; // all in one line
    n = normalize(n);
    const u = normalize(sub(point(mesh, list[0]), c));
    const w = cross(n, u);
    const angle = i => {
        const d = sub(point(mesh, i), c);
        return Math.atan2(dot(d, w), dot(d, u));
    };
    let face = list.slice().sort((a, b) => angle(a) - angle(b));
    // Face the same way as the neighbours (a shared edge runs the other way round)
    let same = 0;
    face.forEach((a, i) => {
        const b = face[(i + 1) % face.length];
        mesh.f.forEach(f => f.forEach((p, k) => {
            const q = f[(k + 1) % f.length];
            if (p === a && q === b) same++;
            if (p === b && q === a) same--;
        }));
    });
    if (same > 0) face = face.reverse();
    const sorted = face.slice().sort((a, b) => a - b)
        .join();
    if (mesh.f.some(f => f.slice().sort((a, b) => a - b)
        .join() === sorted)) return null; // it's already there
    const next = copy(mesh);
    next.f.push(face);
    return {mesh: next, faces: new Set([next.f.length - 1])};
};

/** Relax points towards their neighbours. */
const smooth = (mesh, points, amount = 0.5) => {
    const next = copy(mesh);
    const near = new Map();
    edgesOf(mesh).forEach(k => {
        const [a, b] = edgeOf(k);
        if (!near.has(a)) near.set(a, []);
        if (!near.has(b)) near.set(b, []);
        near.get(a).push(b);
        near.get(b).push(a);
    });
    const all = points && points.size ? points : new Set(near.keys());
    all.forEach(i => {
        if (!near.has(i)) return;
        const p = point(mesh, i);
        const q = average(near.get(i).map(j => point(mesh, j)));
        next.v.splice(i * 3, 3, ...add(scale(p, 1 - amount), scale(q, amount)).map(round));
    });
    return next;
};

/** Move points with a function from old to new position. */
const transform = (mesh, points, fn) => {
    const next = {v: mesh.v.slice(), f: mesh.f};
    points.forEach(i => {
        const p = fn(point(mesh, i));
        next.v[i * 3] = round(p[0]);
        next.v[(i * 3) + 1] = round(p[1]);
        next.v[(i * 3) + 2] = round(p[2]);
    });
    return next;
};

/** Build a mesh from loose triangles (imported models): shared corners become one point. */
const fromTriangles = positions => {
    const f = [];
    for (let i = 0; i < positions.length / 3; i += 3) f.push([i, i + 1, i + 2]);
    return weld({v: Array.from(positions, round), f}, 0.02);
};

/** Corner positions and normals for drawing. flat = one normal per face, else rounded shading. */
const toTriangles = (mesh, rounded) => {
    const position = [];
    const normal = [];
    const face = [];
    const normals = mesh.f.map(f => faceNormal(mesh.v, f));
    const shared = [];
    if (rounded) {
        mesh.f.forEach((f, k) => f.forEach(i => {
            shared[i] = add(shared[i] || [0, 0, 0], normals[k]);
        }));
    }
    mesh.f.forEach((f, k) => triangulate(mesh.v, f, normals[k]).forEach(tri => {
        face.push(k);
        tri.forEach(i => {
            position.push(mesh.v[i * 3], mesh.v[(i * 3) + 1], mesh.v[(i * 3) + 2]);
            normal.push(...(rounded ? normalize(shared[i]) : normals[k]));
        });
    }));
    return {position, normal, face};
};

export {
    average,
    centerOf,
    convertSelection,
    count,
    edgeKey,
    edgeOf,
    edgesOf,
    extrudeEdges,
    extrudeFaces,
    fill,
    flip,
    fromTriangles,
    insetFaces,
    loopCut,
    mergePoints,
    point,
    pointsOf,
    primitive,
    remove,
    smooth,
    subdivide,
    tidy,
    toTriangles,
    transform,
    weld
};

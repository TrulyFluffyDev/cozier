/**
 * Polygon meshes for the Model workspace, and everything you can do to them.
 *
 * A mesh is `{v: [x, y, z, ...], f: [[i, j, k, ...], ...]}`: corner points, and faces listing their
 * corners counter-clockwise seen from outside. Faces with their own color have it in `c` (same order as `f`, the
 * rest use the part's color). Every operation returns a new mesh (undo and the
 * physics cache rely on that) and, where it makes sense, what to select next.
 */
import {add, cross, dot, faceNormal, length, normalize, scale, sub, triangulate} from './math';

const round = v => Math.round(v * 1000) / 1000;
const point = (mesh, i) => [mesh.v[i * 3], mesh.v[(i * 3) + 1], mesh.v[(i * 3) + 2]];
// What a face looks like when it differs from its part: a color, or {c: color, t: texture, m: material}.
// Every tool passes it along as it is.
const colorOf = (mesh, k) => (mesh.c && mesh.c[k]) || null;
const lookOf = value => {
    if (!value) return {};
    return typeof value === 'string' ? {c: value} : value;
};
/** Just the color of a face (null: the part's). */
const faceColor = (mesh, k) => lookOf(colorOf(mesh, k)).c || null;
/** Add a face, with a color if it has one. */
const addFace = (mesh, f, color) => {
    if (color) {
        if (!mesh.c) mesh.c = [];
        mesh.c[mesh.f.length] = color;
    }
    mesh.f.push(f);
};
const withColors = (next, mesh) => {
    if (mesh.c) next.c = mesh.c.slice();
    return next;
};
const copy = mesh => withColors({v: mesh.v.slice(), f: mesh.f.map(f => f.slice())}, mesh);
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
    const next = {v, f};
    if (mesh.c && mesh.c.some(Boolean)) next.c = from.map(k => colorOf(mesh, k));
    return {mesh: next, map, faces: from};
};

/** Only some of the faces (and the points they use). */
const keepFaces = (mesh, keep) => {
    const next = {v: mesh.v, f: []};
    mesh.f.forEach((f, k) => {
        if (keep(f, k)) addFace(next, f.slice(), colorOf(mesh, k));
    });
    return tidy(next).mesh;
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

/**
 * A starting shape.
 * @param {string} shape its name
 * @param {number} n how many sides the round ones get
 * @return {object} the mesh
 */
const primitive = (shape, n = 16) => {
    switch (shape) {
    case 'plane': return {v: [-50, 0, -50, 50, 0, -50, 50, 0, 50, -50, 0, 50], f: [[3, 2, 1, 0]]};
    case 'sphere': return lathe(arc(50, 0, 90, -90, Math.max(2, Math.round(n / 2))), n);
    case 'cylinder': return lathe([[50, 50], [50, -50]], n);
    case 'cone': return lathe([[0, 50], [50, -50]], n);
    case 'capsule': return lathe(arc(40, 10, 90, 0, Math.max(1, Math.round(n / 4)))
        .concat(arc(40, -10, 0, -90, Math.max(1, Math.round(n / 4)))), n);
    case 'wedge': return {v: [-50, -50, 50, 50, -50, 50, 50, -50, -50, -50, -50, -50, 50, 50, -50, -50, 50, -50],
        f: [[0, 1, 4, 5], [3, 2, 1, 0], [2, 3, 5, 4], [1, 2, 4], [3, 0, 5]]};
    case 'torus': {
        const mesh = {v: [], f: []};
        const around = Math.round(n * 1.25);
        const m = Math.max(3, Math.round(n / 2));
        for (let i = 0; i < around; i++) {
            const a = i / around * Math.PI * 2;
            for (let j = 0; j < m; j++) {
                const b = j / m * Math.PI * 2;
                const r = 36 + (Math.cos(b) * 14);
                push(mesh, [Math.cos(a) * r, Math.sin(a) * r, Math.sin(b) * 14]);
            }
        }
        for (let i = 0; i < around; i++) {
            for (let j = 0; j < m; j++) {
                const i2 = (i + 1) % around;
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
        else seen.set(key, [a, b, k]);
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
    border.forEach(([a, b, k]) => addFace(next, [a, b, twin.get(b), twin.get(a)], colorOf(mesh, k)));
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
            addFace(next, [a, f[j], inner[j], inner[i]], colorOf(mesh, n));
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
            addFace(next, face, colorOf(mesh, k));
            return;
        }
        const c = push(next, centerOf(mesh, f));
        f.forEach((a, i) => {
            const before = f[(i + f.length - 1) % f.length];
            made.add(next.f.length);
            addFace(next, [a, middle.get(edgeKey(a, f[(i + 1) % f.length])), c, middle.get(edgeKey(before, a))],
                colorOf(mesh, k));
        });
    });
    return {mesh: next, faces: made};
};

/** Faces on each side of every edge. */
const edgeFaces = mesh => {
    const map = new Map();
    mesh.f.forEach((f, k) => f.forEach((a, i) => {
        const e = edgeKey(a, f[(i + 1) % f.length]);
        if (!map.has(e)) map.set(e, []);
        map.get(e).push(k);
    }));
    return map;
};

/** The strip of four-sided faces that crosses an edge: its rungs ([p, q], p always on the same side) and faces. */
const strip = (mesh, key) => {
    const byEdge = edgeFaces(mesh);
    if (!byEdge.has(key)) return null;
    const rungs = new Map(); // edge -> [p, q]
    const faces = new Set();
    const walk = (a, b) => {
        let [p, q] = [a, b];
        let from = -1;
        for (;;) {
            const e = edgeKey(p, q);
            if (!rungs.has(e)) rungs.set(e, [p, q]);
            const here = from;
            const face = byEdge.get(e).find(k => k !== here && !faces.has(k) && mesh.f[k].length === 4);
            if (typeof face !== 'number') return;
            faces.add(face);
            const f = mesh.f[face];
            const i = f.indexOf(p);
            [p, q] = f[(i + 1) % 4] === q ? [f[(i + 3) % 4], f[(i + 2) % 4]] : [f[(i + 1) % 4], f[(i + 2) % 4]];
            from = face;
        }
    };
    const [a, b] = edgeOf(key);
    walk(a, b);
    walk(a, b);
    return {rungs, faces};
};

/**
 * Cut a strip of four-sided faces, starting from one edge.
 * @param {object} mesh the mesh
 * @param {string} key the edge
 * @param {number} at where a single cut goes, 0 to 1 along the edge
 * @param {number} cuts how many cuts (more than one are spread evenly)
 * @return {?{mesh: object, edges: Set}} the new mesh and the new ring
 */
const loopCut = (mesh, key, at = 0.5, cuts = 1) => {
    const ring = strip(mesh, key);
    if (!ring) return null;
    const next = {v: mesh.v.slice(), f: []};
    const made = new Map(); // edge -> {p, list}
    ring.rungs.forEach(([p, q], e) => {
        const list = [];
        for (let i = 1; i <= cuts; i++) {
            const t = cuts === 1 ? at : i / (cuts + 1);
            list.push(push(next, add(scale(point(mesh, p), 1 - t), scale(point(mesh, q), t))));
        }
        made.set(e, {p, list});
    });
    /** New points between two corners, in that order. */
    const between = (p, q) => {
        const m = made.get(edgeKey(p, q));
        if (!m) return [];
        return m.p === p ? m.list : m.list.slice().reverse();
    };
    const edges = new Set();
    mesh.f.forEach((f, k) => {
        if (ring.faces.has(k)) {
            const i = [0, 1].find(n => made.has(edgeKey(f[n], f[n + 1])) &&
                made.has(edgeKey(f[n + 2], f[(n + 3) % 4])));
            const [p, q, r, o] = [f[i], f[i + 1], f[i + 2], f[(i + 3) % 4]];
            const near = [p, ...between(p, q), q];
            const far = [o, ...between(o, r), r];
            for (let n = 0; n < near.length - 1; n++) {
                addFace(next, [near[n], near[n + 1], far[n + 1], far[n]], colorOf(mesh, k));
                if (n) edges.add(edgeKey(near[n], far[n]));
            }
            return;
        }
        // The ring ended here: keep the face whole, with the extra points on its edge
        const face = [];
        f.forEach((p, n) => face.push(p, ...between(p, f[(n + 1) % f.length])));
        addFace(next, face, colorOf(mesh, k));
    });
    return {mesh: next, edges};
};

/** The line of edges an edge belongs to, all the way round if it can ("a,b" keys). */
const loopOf = (mesh, key) => {
    const byEdge = edgeFaces(mesh);
    if (!byEdge.has(key)) return new Set();
    const around = new Map(); // point -> its edges
    byEdge.forEach((faces, e) => edgeOf(e).forEach(i => {
        if (!around.has(i)) around.set(i, []);
        around.get(i).push(e);
    }));
    const open = e => byEdge.get(e).length === 1;
    const found = new Set([key]);
    const step = (e, i) => {
        const others = around.get(i).filter(x => x !== e);
        const mine = byEdge.get(e);
        if (open(e)) return others.find(open); // along the rim
        const across = others.filter(x => !byEdge.get(x).some(k => mine.includes(k)));
        if (around.get(i).length === 4) return across.length === 1 ? across[0] : null;
        // Around a lid (a face with many corners, like the end of a cylinder)
        const lid = mine.find(k => mesh.f[k].length > 4);
        return typeof lid === 'number' ? others.find(x => byEdge.get(x).includes(lid)) : null;
    };
    edgeOf(key).forEach(start => {
        let e = key;
        let i = start;
        for (;;) {
            e = step(e, i);
            if (!e || found.has(e)) return;
            found.add(e);
            i = edgeOf(e).find(x => x !== i); // eslint-disable-line no-loop-func
        }
    });
    return found;
};

/** Put directed edges [a, b] in order. Returns the closed rings, or null if some don't close. */
const ringsOf = edges => {
    const next = new Map();
    for (const [a, b] of edges) {
        if (next.has(a)) return null;
        next.set(a, b);
    }
    const rings = [];
    while (next.size) {
        const start = next.keys().next().value;
        const ring = [];
        let i = start;
        while (next.has(i)) {
            ring.push(i);
            const to = next.get(i);
            next.delete(i);
            i = to;
        }
        if (i !== start) return null;
        rings.push(ring);
    }
    return rings;
};

/**
 * Join two groups of faces with a tube (a hole through a solid, or a bridge between two parts of the
 * mesh), or close the gap between two open rims.
 */
const bridge = (mesh, mode, picked) => {
    let base = mesh;
    let edges;
    if (mode === 'face') {
        const faces = Array.from(picked).filter(k => mesh.f[k]);
        edges = outline(mesh, faces);
        base = {v: mesh.v, f: []};
        mesh.f.forEach((f, k) => {
            if (!picked.has(k)) addFace(base, f.slice(), colorOf(mesh, k));
        });
    } else {
        const points = pointsOf(mesh, mode, picked);
        const all = new Set(mode === 'edge' ? picked : edgesOf(mesh).filter(k => edgeOf(k).every(i => points.has(i))));
        edges = outline(mesh, mesh.f.map((f, k) => k)).filter(([a, b]) => all.has(edgeKey(a, b)))
            .map(([a, b]) => [b, a]); // the new walls run the other way
    }
    const rings = ringsOf(edges);
    if (!rings || rings.length !== 2) return null;
    const one = rings[0];
    let two = rings[1].slice().reverse();
    const [n, m] = [one.length, two.length];
    const p = i => point(mesh, i);
    const gap = (i, j) => length(sub(p(i), p(j)));
    // Turn the second ring so matching points are as close as possible
    let best = Infinity;
    let turn = 0;
    for (let t = 0; t < m; t++) {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += gap(one[i], two[(t + Math.round(i * m / n)) % m]);
        if (sum < best - 1e-6) {
            best = sum;
            turn = t;
        }
    }
    two = two.slice(turn).concat(two.slice(0, turn));
    const next = copy(base);
    const faces = new Set();
    const wall = f => {
        faces.add(next.f.length);
        addFace(next, f);
    };
    if (n === m) {
        for (let i = 0; i < n; i++) wall([one[i], one[(i + 1) % n], two[(i + 1) % n], two[i]]);
    } else {
        let i = 0;
        let j = 0;
        while (i < n || j < m) {
            if (j >= m || (i < n && (i + 1) / n <= (j + 1) / m)) {
                wall([one[i % n], one[(i + 1) % n], two[j % m]]);
                i++;
            } else {
                wall([one[i % n], two[(j + 1) % m], two[j % m]]);
                j++;
            }
        }
    }
    const t = tidy(next);
    return {mesh: t.mesh, faces: new Set(t.faces.map((k, i) => (faces.has(k) ? i : -1)).filter(i => i >= 0))};
};

/** Delete faces, or everything touching some points or edges. */
const remove = (mesh, mode, picked) => {
    const gone = k => {
        const f = mesh.f[k];
        if (mode === 'face') return picked.has(k);
        if (mode === 'vertex') return f.some(i => picked.has(i));
        return f.some((a, i) => picked.has(edgeKey(a, f[(i + 1) % f.length])));
    };
    return keepFaces(mesh, (f, k) => !gone(k));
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
    return tidy(withColors({v: mesh.v, f: mesh.f.map(f => f.map(i => to[i]))}, mesh)).mesh;
};

/** Turn faces inside out (all of them when nothing is picked). */
const flip = (mesh, picked) => withColors({
    v: mesh.v.slice(),
    f: mesh.f.map((f, k) => (!picked || !picked.size || picked.has(k) ? f.slice().reverse() : f.slice()))
}, mesh);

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
    const next = withColors({v: mesh.v.slice(), f: mesh.f}, mesh);
    points.forEach(i => {
        const p = fn(point(mesh, i));
        next.v[i * 3] = round(p[0]);
        next.v[(i * 3) + 1] = round(p[1]);
        next.v[(i * 3) + 2] = round(p[2]);
    });
    return next;
};

/** How much each point follows a soft move: 1 for the picked ones, fading to 0 at `reach`. */
const softWeights = (mesh, points, reach) => {
    const weights = new Map();
    points.forEach(i => weights.set(i, 1));
    if (!(reach > 0)) return weights;
    const from = Array.from(points).map(i => point(mesh, i));
    for (let i = 0; i < count(mesh); i++) {
        if (weights.has(i)) continue;
        const p = point(mesh, i);
        let best = Infinity;
        for (const q of from) {
            const d = ((p[0] - q[0]) ** 2) + ((p[1] - q[1]) ** 2) + ((p[2] - q[2]) ** 2);
            if (d < best) best = d;
        }
        const t = 1 - (Math.sqrt(best) / reach);
        if (t > 0) weights.set(i, t * t * (3 - (2 * t)));
    }
    return weights;
};

/**
 * Move points by their weights.
 * @param {object} mesh the mesh
 * @param {Map<number, number>} weights how much each point follows (0 to 1)
 * @param {function(number[]): number[]} fn old position to new position
 * @param {number[]} stuck axes whose middle points stay on the middle (0 = x, 1 = y, 2 = z)
 * @return {object} the new mesh
 */
const moveWeighted = (mesh, weights, fn, stuck = []) => {
    const next = withColors({v: mesh.v.slice(), f: mesh.f}, mesh);
    weights.forEach((w, i) => {
        const p = point(mesh, i);
        const q = fn(p);
        for (let a = 0; a < 3; a++) {
            if (Math.abs(p[a]) < 0.01 && stuck.includes(a)) continue;
            next.v[(i * 3) + a] = round(p[a] + ((q[a] - p[a]) * w));
        }
    });
    return next;
};

/**
 * Change how some faces look: `{c}` color, `{t}` texture, `{m}` material (null: back to the part's).
 * @param {object} mesh the mesh
 * @param {Set<number>} faces which faces
 * @param {object} patch what changes
 * @return {object} the new mesh
 */
const dress = (mesh, faces, patch) => {
    const c = mesh.f.map((f, k) => {
        if (!faces.has(k)) return colorOf(mesh, k);
        const look = Object.assign({}, lookOf(colorOf(mesh, k)), patch);
        Object.keys(look).forEach(key => {
            if (look[key] === null || look[key] === undefined) delete look[key];
        });
        const keys = Object.keys(look);
        if (!keys.length) return null;
        return keys.length === 1 && look.c ? look.c : look;
    });
    const next = {v: mesh.v, f: mesh.f};
    if (c.some(Boolean)) next.c = c;
    return next;
};

/** Color some faces (null: back to the part's color). */
const paint = (mesh, faces, color) => dress(mesh, faces, {c: color});

/** Build a mesh from loose triangles (imported models): shared corners become one point. */
/** A mesh from triangle corners; `colors` (one per triangle, or none) paints the faces. */
const fromTriangles = (positions, colors) => {
    const f = [];
    for (let i = 0; i < positions.length / 3; i += 3) f.push([i, i + 1, i + 2]);
    const mesh = {v: Array.from(positions, round), f};
    if (colors && colors.some(Boolean)) mesh.c = colors.slice(0, f.length);
    return weld(mesh, 0.02);
};

/** Corner positions and normals for drawing. flat = one normal per face, else rounded shading. */
const toTriangles = (mesh, rounded) => {
    const position = [];
    const normal = [];
    const face = [];
    const at = []; // which point each corner is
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
            at.push(i);
            position.push(mesh.v[i * 3], mesh.v[(i * 3) + 1], mesh.v[(i * 3) + 2]);
            normal.push(...(rounded ? normalize(shared[i]) : normals[k]));
        });
    }));
    return {position, normal, face, at};
};

export {
    addFace,
    average,
    bridge,
    centerOf,
    colorOf,
    dress,
    faceColor,
    lookOf,
    convertSelection,
    count,
    edgeFaces,
    edgeKey,
    edgeOf,
    edgesOf,
    extrudeEdges,
    extrudeFaces,
    fill,
    flip,
    fromTriangles,
    insetFaces,
    keepFaces,
    loopCut,
    loopOf,
    mergePoints,
    moveWeighted,
    outline,
    paint,
    point,
    pointsOf,
    primitive,
    push,
    remove,
    ringsOf,
    smooth,
    softWeights,
    strip,
    subdivide,
    tidy,
    toTriangles,
    transform,
    weld,
    withColors
};

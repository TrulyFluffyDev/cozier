/**
 * Modifiers: live effects on a part. The mesh you edit stays simple, and each effect in the list changes
 * the result of the one above it. Nothing is permanent until you apply it.
 *
 * Stored on a part as `mods: [{id, type, on, ...settings}]`.
 */
import {add, apply, dot, faceNormal, normalize, rad, rotation, scale, sub, triangulate} from './math';
import {addFace, average, centerOf, colorOf, count, edgeFaces, edgeKey, edgeOf, keepFaces, outline, point,
    primitive, push, tidy, transform} from './poly';
import {bevelEdges, sharpEdges} from './bevel';
import {combine} from './boolean';

const MAX_FACES = 20000;
const AXES = ['x', 'y', 'z'];

const everyPoint = mesh => Array.from({length: count(mesh)}, (_, i) => i);

/* ---------- Effects ---------- */

/** Split every face that crosses a plane (at = position along an axis). */
const slice = (mesh, axis, at) => {
    const side = i => {
        const d = mesh.v[(i * 3) + axis] - at;
        return Math.abs(d) < 0.01 ? 0 : d;
    };
    const next = {v: mesh.v.slice(), f: []};
    const cuts = new Map();
    const cut = (a, b) => {
        const key = edgeKey(a, b);
        if (!cuts.has(key)) {
            const t = side(a) / (side(a) - side(b));
            const p = add(point(mesh, a), scale(sub(point(mesh, b), point(mesh, a)), t));
            p[axis] = at;
            cuts.set(key, push(next, p));
        }
        return cuts.get(key);
    };
    const crosses = f => f.some(i => side(i) > 0) && f.some(i => side(i) < 0);
    mesh.f.forEach((f, k) => {
        const color = colorOf(mesh, k);
        // A face with notches can fall apart into several pieces: cut it as triangles
        const turns = f.filter((a, i) => side(a) === 0 || side(a) * side(f[(i + 1) % f.length]) < 0).length;
        const list = crosses(f) && turns > 2 ? triangulate(mesh.v, f, faceNormal(mesh.v, f)) : [f];
        list.forEach(g => {
            if (!crosses(g)) {
                addFace(next, g.slice(), color);
                return;
            }
            const parts = [[], []];
            g.forEach((a, i) => {
                const b = g[(i + 1) % g.length];
                if (side(a) >= 0) parts[0].push(a);
                if (side(a) <= 0) parts[1].push(a);
                if (side(a) * side(b) < 0) parts.forEach(p => p.push(cut(a, b)));
            });
            parts.forEach(p => addFace(next, p, color));
        });
    });
    return next;
};

/** Keep only one side of the middle, open along the cut (for mirroring). */
const halve = (mesh, axis, other) => {
    const way = other ? -1 : 1;
    const next = slice(mesh, axis, 0);
    const at = i => next.v[(i * 3) + axis] * way;
    return keepFaces(next, f => f.every(i => at(i) > -0.01) && f.some(i => at(i) > 0.01));
};

const mirror = (mesh, m) => AXES.reduce((from, a, axis) => {
    if (!m[a]) return from;
    const half = halve(from, axis, m.other);
    const next = {v: half.v.slice(), f: half.f.slice()};
    if (half.c) next.c = half.c.slice();
    const twin = everyPoint(half).map(i => {
        const p = point(half, i);
        if (Math.abs(p[axis]) < 0.01) {
            next.v[(i * 3) + axis] = 0;
            return i;
        }
        p[axis] = -p[axis];
        return push(next, p);
    });
    half.f.forEach((f, k) => addFace(next, f.map(i => twin[i]).reverse(), colorOf(half, k)));
    return next;
}, mesh);

const boxOf = mesh => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    mesh.v.forEach((v, i) => {
        min[i % 3] = Math.min(min[i % 3], v);
        max[i % 3] = Math.max(max[i % 3], v);
    });
    return {min, size: sub(max, min)};
};

const array = (mesh, m) => {
    const n = Math.max(1, Math.min(Math.round(m.count), 100, Math.floor(MAX_FACES / (mesh.f.length || 1))));
    const {size} = boxOf(mesh);
    const axis = AXES.indexOf(m.axis);
    const [a, b] = [(axis + 1) % 3, (axis + 2) % 3];
    const next = {v: [], f: []};
    for (let k = 0; k < n; k++) {
        const base = count(next);
        const [c, s] = [Math.cos(rad(k * 360 / n)), Math.sin(rad(k * 360 / n))];
        everyPoint(mesh).forEach(i => {
            const p = point(mesh, i);
            if (m.shape === 'circle') {
                const [pa, pb] = [p[a] + m.radius, p[b]];
                p[a] = (pa * c) - (pb * s);
                p[b] = (pa * s) + (pb * c);
                push(next, p);
            } else {
                push(next, p.map((v, j) => v + (m[AXES[j]] / 100 * size[j] * k)));
            }
        });
        mesh.f.forEach((f, j) => addFace(next, f.map(i => i + base), colorOf(mesh, j)));
    }
    return next;
};

/** Give a surface thickness: a second skin inside it (or outside, when negative), closed at the rims. */
const thickness = (mesh, m) => {
    if (!m.amount) return mesh;
    const around = new Map();
    mesh.f.forEach(f => {
        const n = faceNormal(mesh.v, f);
        f.forEach(i => {
            if (!around.has(i)) around.set(i, []);
            if (!around.get(i).some(o => dot(o, n) > 0.999)) around.get(i).push(n);
        });
    });
    const next = {v: mesh.v.slice(), f: []};
    const twin = everyPoint(mesh).map(i => {
        const list = around.get(i) || [[0, 1, 0]];
        const n = normalize(list.reduce(add, [0, 0, 0]));
        const lean = list.reduce((s, v) => s + dot(v, n), 0) / list.length;
        return push(next, add(point(mesh, i), scale(n, -m.amount / Math.max(0.35, lean))));
    });
    const out = m.amount > 0; // the original is the outside
    mesh.f.forEach((f, k) => {
        const inner = f.map(i => twin[i]);
        addFace(next, out ? f.slice() : f.slice().reverse(), colorOf(mesh, k));
        addFace(next, out ? inner.reverse() : inner, colorOf(mesh, k));
    });
    outline(mesh, mesh.f.map((f, k) => k)).forEach(([a, b, k]) => {
        const wall = [b, a, twin[a], twin[b]];
        addFace(next, out ? wall : wall.reverse(), colorOf(mesh, k));
    });
    return next;
};

/** Bend, twist or taper along an axis. The low end stays where it is. */
const deform = (mesh, m) => {
    const axis = AXES.indexOf(m.axis);
    const [a, b] = [(axis + 1) % 3, (axis + 2) % 3];
    const {min, size} = boxOf(mesh);
    const l = size[axis] || 1;
    const mid = min.map((v, i) => v + (size[i] / 2));
    const full = rad(m.amount);
    // Cut into bands first, so even a plain box can bend
    const n = m.kind === 'taper' ? 1 : Math.min(24, Math.ceil(Math.abs(m.amount) / 12));
    let cut = mesh;
    for (let i = 1; i < n && cut.f.length < MAX_FACES; i++) cut = slice(cut, axis, min[axis] + (l * i / n));
    return transform(cut, everyPoint(cut), p => {
        const t = (p[axis] - min[axis]) / l;
        const q = p.slice();
        const [u, v] = [p[a] - mid[a], p[b] - mid[b]];
        if (m.kind === 'taper') {
            const k = 1 + (((Math.max(0, m.amount) / 100) - 1) * t);
            q[a] = mid[a] + (u * k);
            q[b] = mid[b] + (v * k);
        } else if (m.kind === 'twist') {
            const [c, s] = [Math.cos(full * t), Math.sin(full * t)];
            q[a] = mid[a] + (u * c) - (v * s);
            q[b] = mid[b] + (u * s) + (v * c);
        } else if (Math.abs(full) > 1e-3) {
            const r = l / full; // the middle line keeps its length
            q[a] = mid[a] + r - ((r - u) * Math.cos(full * t));
            q[axis] = min[axis] + ((r - u) * Math.sin(full * t));
        }
        return q;
    });
};

/** Catmull-Clark subdivision: every face becomes four, and corners round off. Edges in `hard` stay. */
const smoothOnce = (mesh, hard) => {
    const byEdge = edgeFaces(mesh);
    const next = {v: mesh.v.slice(), f: []};
    const centers = mesh.f.map(f => centerOf(mesh, f));
    const middles = new Map();
    const edges = new Map(); // point -> its edges
    const faces = new Map(); // point -> its face centers
    const stay = new Set();
    byEdge.forEach((list, key) => {
        const [a, b] = edgeOf(key);
        const fixed = hard.has(key) || list.length !== 2;
        const mid = average([point(mesh, a), point(mesh, b)]);
        const i = push(next, fixed ? mid : average([mid, average(list.map(k => centers[k]))]));
        middles.set(key, i);
        [[a, b], [b, a]].forEach(([p, q]) => {
            if (!edges.has(p)) edges.set(p, []);
            edges.get(p).push({q, mid, fixed});
            if (hard.has(key)) stay.add(edgeKey(p, i));
        });
    });
    mesh.f.forEach((f, k) => f.forEach(i => {
        if (!faces.has(i)) faces.set(i, []);
        faces.get(i).push(centers[k]);
    }));
    edges.forEach((list, i) => {
        const p = point(mesh, i);
        const rims = list.filter(e => e.fixed);
        let at = p;
        if (rims.length === 2) {
            at = add(scale(p, 0.75), scale(add(point(mesh, rims[0].q), point(mesh, rims[1].q)), 0.125));
        } else if (rims.length < 2) {
            const n = list.length;
            at = scale(add(add(average(faces.get(i)), scale(average(list.map(e => e.mid)), 2)), scale(p, n - 3)), 1 / n);
        }
        for (let a = 0; a < 3; a++) next.v[(i * 3) + a] = Math.round(at[a] * 1000) / 1000;
    });
    mesh.f.forEach((f, k) => {
        const c = push(next, centers[k]);
        f.forEach((a, i) => {
            const before = f[(i + f.length - 1) % f.length];
            addFace(next, [a, middles.get(edgeKey(a, f[(i + 1) % f.length])), c, middles.get(edgeKey(before, a))],
                colorOf(mesh, k));
        });
    });
    return {mesh: next, hard: stay};
};

const smooth = (mesh, m) => {
    let now = {mesh, hard: m.keep ? sharpEdges(mesh, m.angle) : new Set()};
    for (let i = 0; i < Math.min(3, m.levels) && now.mesh.f.length * 4 <= MAX_FACES; i++) {
        now = smoothOnce(now.mesh, now.hard);
    }
    return now.mesh;
};

const bevel = (mesh, m) => bevelEdges(mesh, sharpEdges(mesh, Math.max(1, m.angle)), m.width,
    Math.max(1, Math.min(6, Math.round(m.segments)))).mesh;

const EFFECTS = {mirror, array, thickness, bevel, deform, smooth};

/* ---------- The list ---------- */

/** In the order that usually works best: new ones are added at this place in the list. */
const KINDS = {
    mirror: {name: 'Mirror', make: {x: true, y: false, z: false, other: false}},
    array: {name: 'Array', make: {shape: 'line', count: 3, x: 110, y: 0, z: 0, axis: 'y', radius: 150}},
    thickness: {name: 'Solidify', make: {amount: 10}},
    boolean: {name: 'Boolean', make: {op: 'cut', with: ''}},
    bevel: {name: 'Bevel', make: {width: 6, segments: 2, angle: 30}},
    deform: {name: 'Simple Deform', make: {kind: 'bend', axis: 'y', amount: 45}},
    smooth: {name: 'Subdivision Surface', make: {levels: 2, keep: false, angle: 50}}
};
const ORDER = Object.keys(KINDS);

let nextId = 1;
const makeModifier = type => Object.assign({id: `m${Date.now().toString(36)}${(nextId++).toString(36)}`,
    type,
    on: true}, KINDS[type].make);

const addModifier = (mods, mod) => {
    const list = (mods || []).slice();
    let at = list.length;
    while (at > 0 && ORDER.indexOf(list[at - 1].type) > ORDER.indexOf(mod.type)) at--;
    list.splice(at, 0, mod);
    return list;
};

/** Parts only used to cut or join others: a ghost while modeling, and not there at all in the game. */
const helpersOf = model => {
    const found = new Set();
    model.parts.forEach(p => (p.mods || []).forEach(m => {
        if (m.type === 'boolean' && m.on && m.with && m.with !== p.id) found.add(m.with);
    }));
    return found;
};

const placed = p => [p.x, p.y, p.z, p.yaw, p.pitch, p.roll, p.sx, p.sy, p.sz];

/** A part's mesh seen from another part's own space. */
const seenFrom = (mesh, from, to) => {
    const there = rotation(from.yaw, from.pitch, from.roll);
    const r = rotation(to.yaw, to.pitch, to.roll);
    const back = [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]];
    const size = [to.sx, to.sy, to.sz].map(v => Math.max(0.01, v) / 100);
    return transform(mesh, everyPoint(mesh), p => {
        const world = add(apply(there, [p[0] * from.sx / 100, p[1] * from.sy / 100, p[2] * from.sz / 100]),
            [from.x, from.y, from.z]);
        return apply(back, sub(world, [to.x, to.y, to.z])).map((v, i) => v / size[i]);
    });
};

const shapes = new Map();
const IMAGE_SIDE = {v: [-50, -50, 0, 50, -50, 0, 50, 50, 0, -50, 50, 0], f: [[0, 1, 2, 3]]};
const plainMesh = part => {
    if (part.kind === 'poly') return part.mesh;
    if (part.kind === 'mesh') return part.hull && part.hull.f.length ? part.hull : null;
    if (part.kind === 'image') return IMAGE_SIDE;
    if (!shapes.has(part.shape)) shapes.set(part.shape, primitive(part.shape));
    return shapes.get(part.shape);
};

const done = new WeakMap(); // mesh -> its last few results, so nothing is worked out twice
const KEPT = 4;

/**
 * A part's mesh with its modifiers applied (the same object until something changes).
 * @param {object} part the part
 * @param {?object} model the model it belongs to (cutting needs the other parts)
 * @param {Array<string>} busy parts being worked out already (two parts can't cut each other)
 * @return {?object} the mesh
 */
const meshWith = (part, model, busy = []) => {
    const base = plainMesh(part);
    const mods = (part.mods || []).filter(m => m.on);
    if (!base || !mods.length) return base;
    const deps = mods.filter(m => m.type === 'boolean').map(m => {
        const other = model && model.parts.find(p => p.id === m.with);
        if (!other || other.id === part.id || busy.includes(other.id)) return null;
        return {part: other, mesh: meshWith(other, model, busy.concat(part.id))};
    });
    const key = JSON.stringify([mods, deps.length ? placed(part) : 0,
        deps.map(d => d && [placed(d.part), d.part.color])]);
    if (!done.has(base)) done.set(base, []);
    const known = done.get(base);
    const old = known.find(r => r.key === key && r.deps.every((m, i) => m === (deps[i] && deps[i].mesh)));
    if (old) return old.out;
    let out = base;
    let n = 0;
    mods.forEach(m => {
        if (m.type === 'boolean') {
            const d = deps[n++];
            if (d && d.mesh) out = combine(out, seenFrom(d.mesh, d.part, part), m.op, d.part.color);
        } else if (EFFECTS[m.type] && out.f.length) {
            out = EFFECTS[m.type](out, m);
        }
    });
    out = tidy(out).mesh;
    known.unshift({key, deps: deps.map(d => d && d.mesh), out});
    known.length = Math.min(known.length, KEPT);
    return out;
};

/** Axes that mirror: points on the middle stay there while you drag. */
const mirrorAxes = part => {
    const found = [];
    (part.mods || []).forEach(m => {
        if (m.type === 'mirror' && m.on) AXES.forEach((a, i) => m[a] && found.push(i));
    });
    return found;
};

export {KINDS, addModifier, halve, helpersOf, makeModifier, meshWith, mirrorAxes, seenFrom};

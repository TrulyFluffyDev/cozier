/**
 * More mesh tools, next to the basic ones in poly.js: dissolve, connect, separate, decimate and selecting.
 * Like there, nothing changes the mesh it gets.
 */
import {cross, dot, faceNormal, length, normalize, sub, triangulate} from './math';
import {addFace, colorOf, convertSelection, count, edgeFaces, edgeKey, edgeOf, keepFaces, outline, point, pointsOf,
    push, ringsOf, tidy} from './poly';

/** Groups of faces connected through the given edges: [[face, ...], ...]. */
const groupsOver = (mesh, edges) => {
    const parent = mesh.f.map((f, k) => k);
    const top = k => {
        while (parent[k] !== k) k = parent[k];
        return k;
    };
    const faces = edgeFaces(mesh);
    edges.forEach(key => {
        const list = faces.get(key) || [];
        for (let i = 1; i < list.length; i++) parent[top(list[i])] = top(list[0]);
    });
    const groups = new Map();
    parent.forEach((p, k) => {
        const t = top(k);
        if (!groups.has(t)) groups.set(t, []);
        groups.get(t).push(k);
    });
    return Array.from(groups.values());
};

/**
 * Take edges (or points) away but keep the surface: the faces around them become one.
 * @param {object} mesh the mesh
 * @param {string} mode what is picked
 * @param {Set} picked the points, edges or faces
 * @return {{mesh: object, faces: Set}} result (throws nothing: faces that can't melt together stay)
 */
const dissolve = (mesh, mode, picked) => {
    let edges = picked;
    if (mode === 'face') {
        const all = edgeFaces(mesh);
        edges = new Set(Array.from(all.keys()).filter(k => all.get(k).length > 1 && all.get(k).every(f => picked.has(f))));
    } else if (mode === 'vertex') {
        edges = new Set(Array.from(edgeFaces(mesh).keys()).filter(k => edgeOf(k).some(i => picked.has(i))));
    }
    const next = {v: mesh.v.slice(), f: []};
    const made = new Set();
    groupsOver(mesh, edges).forEach(group => {
        const rings = group.length > 1 ? ringsOf(outline(mesh, group)) : null;
        if (!rings || rings.length !== 1) {
            group.forEach(k => addFace(next, mesh.f[k].slice(), colorOf(mesh, k)));
            return;
        }
        made.add(next.f.length);
        addFace(next, rings[0], colorOf(mesh, group[0]));
    });
    // Points left in the middle of a straight line between two faces are no use
    const uses = new Map();
    next.f.forEach(f => f.forEach(i => uses.set(i, (uses.get(i) || 0) + 1)));
    const straight = i => next.f.every(f => {
        const at = f.indexOf(i);
        if (at < 0) return true;
        const a = normalize(sub(point(next, i), point(next, f[(at + f.length - 1) % f.length])));
        const b = normalize(sub(point(next, f[(at + 1) % f.length]), point(next, i)));
        return f.length > 3 && dot(a, b) > 0.9999;
    });
    const touched = new Set();
    edges.forEach(k => edgeOf(k).forEach(i => touched.add(i)));
    touched.forEach(i => {
        if (uses.get(i) === 2 && straight(i)) next.f = next.f.map(f => f.filter(j => j !== i));
    });
    const t = tidy(next);
    return {mesh: t.mesh, faces: new Set(t.faces.map((k, i) => (made.has(k) ? i : -1)).filter(i => i >= 0))};
};

/** Cut every face that has two picked points which aren't next to each other. */
const connect = (mesh, points) => {
    const next = {v: mesh.v.slice(), f: []};
    const edges = new Set();
    mesh.f.forEach((f, k) => {
        const on = f.map((v, i) => (points.has(v) ? i : -1)).filter(i => i >= 0);
        const [a, b] = on;
        if (on.length !== 2 || b - a === 1 || b - a === f.length - 1) {
            addFace(next, f.slice(), colorOf(mesh, k));
            return;
        }
        edges.add(edgeKey(f[a], f[b]));
        addFace(next, f.slice(a, b + 1), colorOf(mesh, k));
        addFace(next, f.slice(b).concat(f.slice(0, a + 1)), colorOf(mesh, k));
    });
    return edges.size ? {mesh: next, edges} : null;
};

/** Cut a mesh in two: the picked faces, and the rest. */
const separate = (mesh, faces) => ({
    picked: keepFaces(mesh, (f, k) => faces.has(k)),
    rest: keepFaces(mesh, (f, k) => !faces.has(k))
});

/** A second copy of some faces, in the same place. */
const duplicateFaces = (mesh, faces) => {
    const next = {v: mesh.v.slice(), f: []};
    mesh.f.forEach((f, k) => addFace(next, f.slice(), colorOf(mesh, k)));
    const twin = new Map();
    const made = new Set();
    faces.forEach(k => {
        made.add(next.f.length);
        addFace(next, mesh.f[k].map(i => {
            if (!twin.has(i)) twin.set(i, push(next, point(mesh, i)));
            return twin.get(i);
        }), colorOf(mesh, k));
    });
    return {mesh: next, faces: made};
};

/* ---------- Selecting ---------- */

/** Every point you can reach from some points by walking along edges (`steps` edges far at most). */
const reach = (mesh, points, steps = Infinity) => {
    const found = new Set(points);
    for (let n = 0; n < steps; n++) {
        const before = found.size;
        const start = new Set(found);
        mesh.f.forEach(f => f.forEach((a, i) => {
            const b = f[(i + 1) % f.length];
            if (start.has(a)) found.add(b);
            if (start.has(b)) found.add(a);
        }));
        if (found.size === before) break;
    }
    return found;
};

/** Let go of everything at the rim of the selection. */
const shrink = (mesh, mode, picked) => {
    const points = pointsOf(mesh, mode, picked);
    const inside = new Set(points);
    mesh.f.forEach((f, k) => {
        const whole = mode === 'face' ? picked.has(k) : f.every(i => points.has(i));
        if (!whole) f.forEach(i => inside.delete(i));
    });
    if (mode !== 'face') return convertSelection(mesh, inside, mode);
    return new Set(Array.from(picked).filter(k => mesh.f[k].some(i => inside.has(i))));
};

/* ---------- Repairing and simplifying ---------- */

const volume = (mesh, faces) => faces.reduce((sum, k) => {
    const f = mesh.f[k];
    const a = point(mesh, f[0]);
    for (let i = 1; i < f.length - 1; i++) sum += dot(a, cross(point(mesh, f[i]), point(mesh, f[i + 1])));
    return sum;
}, 0);

/** Turn faces around until all of them look outside. */
const outward = mesh => {
    const next = {v: mesh.v.slice(), f: mesh.f.map(f => f.slice())};
    if (mesh.c) next.c = mesh.c.slice();
    const faces = edgeFaces(mesh);
    const seen = new Set();
    mesh.f.forEach((f, start) => {
        if (seen.has(start)) return;
        seen.add(start);
        const group = [start];
        for (let n = 0; n < group.length; n++) {
            const g = next.f[group[n]];
            g.forEach((a, i) => {
                const b = g[(i + 1) % g.length];
                (faces.get(edgeKey(a, b)) || []).forEach(k => {
                    if (seen.has(k)) return;
                    seen.add(k);
                    group.push(k);
                    const h = next.f[k];
                    // Neighbours run along a shared edge in opposite directions
                    if (h[(h.indexOf(a) + 1) % h.length] === b) h.reverse();
                });
            });
        }
        if (volume(next, group) < 0) group.forEach(k => next.f[k].reverse());
    });
    return next;
};

/**
 * Fewer, larger triangles in about the same shape: short edges on flat places disappear first.
 * @param {object} mesh the mesh
 * @param {number} keep how much stays (0 to 1)
 * @return {object} the simpler mesh
 */
const decimate = (mesh, keep) => {
    const tris = [];
    mesh.f.forEach((f, k) => triangulate(mesh.v, f, faceNormal(mesh.v, f)).forEach(t => tris.push({t, c: colorOf(mesh, k)})));
    const goal = Math.max(4, Math.round(tris.length * keep));
    const v = mesh.v.slice();
    const at = i => [v[i * 3], v[(i * 3) + 1], v[(i * 3) + 2]];
    const around = Array.from({length: count(mesh)}, () => new Set());
    tris.forEach((x, k) => x.t.forEach(i => around[i].add(k)));
    const normalOf = t => {
        const n = cross(sub(at(t[1]), at(t[0])), sub(at(t[2]), at(t[0])));
        const l = length(n);
        return l > 1e-9 ? n.map(a => a / l) : null;
    };
    const cost = (a, b) => {
        const shared = [];
        const normals = [];
        around[a].forEach(k => {
            normals.push(normalOf(tris[k].t) || [0, 1, 0]);
            if (tris[k].t.includes(b)) shared.push(normals[normals.length - 1]);
        });
        // How far the surface turns at the point that disappears
        let bend = shared.length === 2 ? 0 : 2;
        normals.forEach(n => {
            bend = Math.max(bend, Math.min(...shared.map(s => 1 - dot(n, s)), 2));
        });
        return length(sub(at(a), at(b))) * (bend + 0.002);
    };
    const costs = new Map(); // 'a>b': a disappears into b
    const rate = (a, b) => costs.set(`${a}>${b}`, cost(a, b));
    tris.forEach(x => x.t.forEach((a, i) => {
        const b = x.t[(i + 1) % 3];
        rate(a, b);
        rate(b, a);
    }));
    let left = tris.length;
    /** Point a disappears into b. */
    const collapse = (a, b, faces) => {
        faces.forEach(k => {
            const x = tris[k];
            if (x.t.includes(b)) {
                x.t.forEach(i => around[i].delete(k));
                x.gone = true;
                left--;
            } else {
                x.t = x.t.map(i => (i === a ? b : i));
                around[b].add(k);
            }
        });
        around[a].clear();
        const near = new Set();
        around[b].forEach(k => tris[k].t.forEach(i => near.add(i)));
        near.forEach(i => around[i].forEach(k => tris[k].t.forEach(j => j !== i && rate(i, j))));
    };
    while (left > goal && costs.size) { // eslint-disable-line no-unmodified-loop-condition
        let best = null;
        let low = Infinity;
        costs.forEach((c, key) => {
            if (c < low) {
                low = c;
                best = key;
            }
        });
        if (!best) break;
        costs.delete(best);
        const [a, b] = best.split('>').map(Number);
        const mine = Array.from(around[a]);
        if (!mine.some(k => tris[k].t.includes(b))) continue;
        const moved = mine.filter(k => !tris[k].t.includes(b));
        const bad = moved.some(k => {
            const before = normalOf(tris[k].t);
            const after = normalOf(tris[k].t.map(i => (i === a ? b : i)));
            return !after || (before && dot(before, after) < 0.2);
        });
        if (!bad) collapse(a, b, mine);
    }
    const next = {v, f: []};
    tris.forEach(x => !x.gone && addFace(next, x.t, x.c));
    return tidy(next).mesh;
};

export {connect, decimate, dissolve, duplicateFaces, outward, reach, separate, shrink};

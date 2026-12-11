/**
 * Cut, join and overlap of two closed meshes.
 *
 * Faces are split where they cross the other mesh, then each piece is kept or dropped depending on
 * whether it is inside the other one. Pieces of the same face are put back together at the end, so a
 * hole through a wall doesn't leave the wall in splinters.
 */
import {add, cross, dot, faceNormal, length, normalize, scale, sub, triangulate} from './math';
import {addFace, centerOf, colorOf, edgeKey, outline, point, push, ringsOf, tidy} from './poly';

const THIN = 1e-4;

const boundsOf = pts => {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    pts.forEach(p => {
        for (let a = 0; a < 3; a++) {
            box[a] = Math.min(box[a], p[a]);
            box[a + 3] = Math.max(box[a + 3], p[a]);
        }
    });
    return box;
};
const meet = (a, b) => [0, 1, 2].every(i => a[i] <= b[i + 3] + THIN && b[i] <= a[i + 3] + THIN);

/** A mesh as flat convex pieces that remember which face they came from. */
const piecesOf = mesh => {
    const list = [];
    mesh.f.forEach((f, k) => {
        const n = faceNormal(mesh.v, f);
        const at = centerOf(mesh, f);
        const flat = f.every((i, j) => {
            const [p, q, r] = [i, f[(j + 1) % f.length], f[(j + 2) % f.length]].map(x => point(mesh, x));
            return Math.abs(dot(sub(p, at), n)) < THIN && dot(cross(sub(q, p), sub(r, q)), n) >= -THIN;
        });
        (flat ? [f] : triangulate(mesh.v, f, n)).forEach(g => {
            const pts = g.map(i => point(mesh, i));
            const normal = flat ? n : faceNormal(mesh.v, g);
            if (length(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]))) < 1e-9 && g.length === 3) return;
            list.push({pts, n: normal, d: dot(normal, pts[0]), face: k, box: boundsOf(pts)});
        });
    });
    return list;
};

/** Split a piece by a plane: [front, back], either can be null. */
const split = (piece, n, d) => {
    const side = piece.pts.map(p => {
        const s = dot(p, n) - d;
        return Math.abs(s) < THIN ? 0 : s;
    });
    if (!side.some(s => s > 0)) return [null, piece];
    if (!side.some(s => s < 0)) return [piece, null];
    const front = [];
    const back = [];
    piece.pts.forEach((p, i) => {
        const j = (i + 1) % piece.pts.length;
        if (side[i] >= 0) front.push(p);
        if (side[i] <= 0) back.push(p);
        if (side[i] * side[j] < 0) {
            const t = side[i] / (side[i] - side[j]);
            const q = add(p, scale(sub(piece.pts[j], p), t));
            front.push(q);
            back.push(q);
        }
    });
    return [front, back].map(pts => (pts.length < 3 ? null : Object.assign({}, piece, {pts, box: boundsOf(pts)})));
};

const splitAll = (pieces, others, reach) => {
    const out = [];
    pieces.forEach(piece => {
        if (!meet(piece.box, reach)) {
            out.push(piece);
            return;
        }
        let parts = [piece];
        others.forEach(o => {
            if (!meet(piece.box, o.box)) return;
            const s = o.pts.map(p => dot(p, piece.n) - piece.d);
            const flat = s.every(v => Math.abs(v) < THIN);
            if (!flat && (s.every(v => v > -THIN) || s.every(v => v < THIN))) return; // doesn't cross this face
            const planes = flat ? o.pts.map((p, i) => {
                const n = normalize(cross(sub(o.pts[(i + 1) % o.pts.length], p), o.n));
                return [n, dot(n, p)];
            }) : [[o.n, o.d]];
            planes.forEach(([n, d]) => {
                const next = [];
                parts.forEach(p => {
                    if (meet(p.box, o.box)) next.push(...split(p, n, d).filter(Boolean));
                    else next.push(p);
                });
                parts = next;
            });
        });
        out.push(...parts);
    });
    return out;
};

const WAYS = [[0.577, 0.411, 0.705], [-0.291, 0.827, 0.481], [0.713, -0.532, 0.457], [0.103, 0.31, -0.945]]
    .map(normalize);

/** Where a piece is compared with a closed mesh: 'in', 'out', or on its surface ('same' / 'against'). */
const placeOf = (piece, others, reach) => {
    const c = scale(piece.pts.reduce(add, [0, 0, 0]), 1 / piece.pts.length);
    if (!meet([...c, ...c], reach)) return 'out';
    const on = others.find(o => Math.abs(dot(c, o.n) - o.d) < THIN * 5 && Math.abs(dot(o.n, piece.n)) > 0.999 &&
        o.pts.every((p, i) => dot(cross(sub(o.pts[(i + 1) % o.pts.length], p), sub(c, p)), o.n) > -THIN));
    if (on) return dot(on.n, piece.n) > 0 ? 'same' : 'against';
    for (const way of WAYS) {
        let hits = 0;
        let clean = true;
        for (const o of others) {
            const down = dot(way, o.n);
            if (Math.abs(down) < 1e-9) continue;
            const t = (o.d - dot(c, o.n)) / down;
            if (t <= 0) continue;
            const p = add(c, scale(way, t));
            let least = Infinity;
            o.pts.forEach((a, i) => {
                const e = sub(o.pts[(i + 1) % o.pts.length], a);
                least = Math.min(least, dot(cross(e, sub(p, a)), o.n) / (length(e) || 1));
            });
            if (Math.abs(least) < 1e-6) clean = false; // through an edge: can't tell, look another way
            else if (least > 0) hits++;
        }
        if (clean) return hits % 2 ? 'in' : 'out';
    }
    return 'out';
};

/** Numbers points, giving (nearly) equal ones the same number. */
const numbering = mesh => {
    const cells = new Map();
    const size = 0.01;
    return p => {
        const c = p.map(v => Math.round(v / size));
        for (let x = -1; x <= 1; x++) {
            for (let y = -1; y <= 1; y++) {
                for (let z = -1; z <= 1; z++) {
                    const i = cells.get(`${c[0] + x},${c[1] + y},${c[2] + z}`);
                    if (typeof i === 'number' && length(sub(point(mesh, i), p)) < size) return i;
                }
            }
        }
        const i = push(mesh, p);
        cells.set(c.join(), i);
        return i;
    };
};

/** Where an edge passes through another piece's corner, it needs that corner too. */
const closeGaps = (mesh, faces) => {
    const used = Array.from(new Set([].concat(...faces)));
    const cache = new Map();
    const inside = (a, b) => {
        const key = edgeKey(a, b);
        if (!cache.has(key)) {
            const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
            const p = point(mesh, lo);
            const way = sub(point(mesh, hi), p);
            const l = length(way);
            const box = boundsOf([p, point(mesh, hi)]);
            const found = [];
            used.forEach(i => {
                if (i === lo || i === hi) return;
                const q = point(mesh, i);
                if (!meet([...q, ...q], box)) return;
                const t = dot(sub(q, p), way) / (l * l);
                if (t <= 0 || t >= 1) return;
                if (length(sub(q, add(p, scale(way, t)))) < 0.008) found.push([t, i]);
            });
            cache.set(key, found.sort((x, y) => x[0] - y[0]).map(x => x[1]));
        }
        const list = cache.get(key);
        return a < b ? list : list.slice().reverse();
    };
    return faces.map(f => {
        const g = [];
        f.forEach((a, i) => g.push(a, ...inside(a, f[(i + 1) % f.length])));
        return g;
    });
};

const touches = (ring, f) => f.some((a, i) => {
    const at = ring.indexOf(f[(i + 1) % f.length]);
    return at >= 0 && ring[(at + 1) % ring.length] === a;
});

/** Put pieces of one face back together, as long as the result is a face with a single rim. */
const rejoin = pieces => {
    if (pieces.length < 2 || pieces.length > 300) return pieces;
    const holder = {f: pieces};
    const left = new Set(pieces.keys());
    const out = [];
    while (left.size) {
        const start = left.values().next().value;
        left.delete(start);
        const group = [start];
        let ring = pieces[start];
        let grew = true;
        while (grew) {
            grew = false;
            for (const k of left) {
                if (!touches(ring, pieces[k])) continue;
                const rings = ringsOf(outline(holder, group.concat(k)));
                if (!rings || rings.length !== 1) continue;
                group.push(k);
                ring = rings[0];
                left.delete(k);
                grew = true;
            }
        }
        out.push(ring);
    }
    return out;
};

/** Remove points that only sit in the middle of a straight line. */
const dropStraight = mesh => {
    const at = new Map();
    mesh.f.forEach((f, k) => f.forEach(i => {
        if (!at.has(i)) at.set(i, []);
        at.get(i).push(k);
    }));
    at.forEach((faces, i) => {
        if (faces.length > 2) return;
        const pairs = faces.map(k => {
            const f = mesh.f[k];
            const n = f.indexOf(i);
            return [f[(n + f.length - 1) % f.length], f[(n + 1) % f.length]];
        });
        if (faces.some(k => mesh.f[k].length < 4)) return;
        if (!pairs.every(p => edgeKey(...p) === edgeKey(...pairs[0]))) return;
        const [a, b] = pairs[0].map(x => point(mesh, x));
        const p = point(mesh, i);
        if (length(cross(normalize(sub(p, a)), normalize(sub(b, p)))) > 1e-3) return;
        faces.forEach(k => mesh.f[k].splice(mesh.f[k].indexOf(i), 1));
    });
    return tidy(mesh).mesh;
};

const KEEP = {
    cut: [['out', 'against'], ['in']],
    join: [['out', 'same'], ['out']],
    overlap: [['in', 'same'], ['in']]
};

/**
 * Combine two closed meshes.
 * @param {object} a the mesh
 * @param {object} b the other mesh, in the same space
 * @param {string} op 'cut' (a without b), 'join' (both) or 'overlap' (only where both are)
 * @param {?string} color color for the faces that come from b
 * @return {object} the new mesh
 */
const combine = (a, b, op, color) => {
    const [pa, pb] = [piecesOf(a), piecesOf(b)];
    if (!pa.length || !pb.length) return a;
    const boxOf = list => boundsOf([].concat(...list.map(p => [p.box.slice(0, 3), p.box.slice(3)])));
    const [ba, bb] = [boxOf(pa), boxOf(pb)];
    const mesh = {v: [], f: []};
    const number = numbering(mesh);
    const kept = []; // {from, face, pts}
    [[pa, pb, bb], [pb, pa, ba]].forEach(([mine, others, reach], from) => {
        splitAll(mine, others, reach).forEach(p => {
            if (!KEEP[op][from].includes(placeOf(p, others, reach))) return;
            const f = p.pts.map(number).filter((i, n, all) => i !== all[(n + 1) % all.length]);
            if (new Set(f).size < 3) return;
            kept.push({id: `${from}|${p.face}`, from, face: p.face, f: from && op === 'cut' ? f.reverse() : f});
        });
    });
    const closed = closeGaps(mesh, kept.map(k => k.f));
    const groups = new Map();
    kept.forEach((k, i) => {
        if (!groups.has(k.id)) groups.set(k.id, {from: k.from, face: k.face, list: []});
        groups.get(k.id).list.push(closed[i]);
    });
    groups.forEach(g => {
        const own = g.from ? colorOf(b, g.face) || color : colorOf(a, g.face);
        rejoin(g.list).forEach(f => addFace(mesh, f, own));
    });
    return dropStraight(tidy(mesh).mesh);
};

export {combine};

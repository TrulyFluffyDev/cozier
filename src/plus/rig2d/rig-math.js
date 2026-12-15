/**
 * 2D rig math, the way cut-out animation tools do it: a skeleton of bones, shapes of the costume that follow a bone
 * (or bend between neighbouring bones), poses that turn, move and stretch bones, and IK that reaches for a point.
 *
 * Coordinates are "costume coordinates": SVG units with the origin at the costume's rotation center and y pointing
 * down, like the SVG. Angles are degrees, clockwise. A bone: {id, name, parent, x, y, angle, length}; a root bone's
 * x/y/angle are in costume coordinates, a child's are in its parent's frame (x along the parent).
 * A pose: {boneId: {r, x, y, s}}: extra turn, move (in the parent's frame) and size on top of the rest pose.
 */

/* ---------- Matrices: [a, b, c, d, e, f], x' = a x + c y + e, y' = b x + d y + f (SVG order) ---------- */

const IDENTITY = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
    (m[0] * n[0]) + (m[2] * n[1]),
    (m[1] * n[0]) + (m[3] * n[1]),
    (m[0] * n[2]) + (m[2] * n[3]),
    (m[1] * n[2]) + (m[3] * n[3]),
    (m[0] * n[4]) + (m[2] * n[5]) + m[4],
    (m[1] * n[4]) + (m[3] * n[5]) + m[5]
];
const inv = m => {
    const det = (m[0] * m[3]) - (m[1] * m[2]);
    if (!det) return IDENTITY.slice();
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
        ((m[2] * m[5]) - (m[3] * m[4])) / det, ((m[1] * m[4]) - (m[0] * m[5])) / det];
};
const apply = (m, x, y) => [(m[0] * x) + (m[2] * y) + m[4], (m[1] * x) + (m[3] * y) + m[5]];
const translate = (x, y) => [1, 0, 0, 1, x, y];
const rotate = deg => {
    const r = deg * Math.PI / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return [c, s, -s, c, 0, 0];
};
const scale = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];
const round = n => Math.round(n * 1000) / 1000;
const matrixText = m => `matrix(${m.map(round).join(' ')})`;

/** Read an SVG transform attribute. */
const parseTransform = text => {
    let m = IDENTITY.slice();
    if (!text) return m;
    const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
    let found;
    while ((found = re.exec(text))) {
        const v = found[2].split(/[\s,]+/).filter(Boolean)
            .map(Number);
        let t = IDENTITY;
        switch (found[1]) {
        case 'matrix': if (v.length === 6) t = v; break;
        case 'translate': t = translate(v[0] || 0, v[1] || 0); break;
        case 'scale': t = scale(v[0] === undefined ? 1 : v[0], v[1] === undefined ? v[0] : v[1]); break;
        case 'rotate':
            t = v.length >= 3 ? mul(mul(translate(v[1], v[2]), rotate(v[0])), translate(-v[1], -v[2])) :
                rotate(v[0] || 0);
            break;
        case 'skewX': t = [1, 0, Math.tan((v[0] || 0) * Math.PI / 180), 1, 0, 0]; break;
        case 'skewY': t = [1, Math.tan((v[0] || 0) * Math.PI / 180), 0, 1, 0, 0]; break;
        }
        m = mul(m, t);
    }
    return m;
};

/* ---------- Rig data ---------- */

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const newId = () => `b${Date.now().toString(36)}${Math.random().toString(36)
    .slice(2, 6)}`;

const normalizeBone = raw => ({
    id: raw && typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    name: raw && raw.name ? String(raw.name) : 'bone',
    parent: raw && typeof raw.parent === 'string' && raw.parent ? raw.parent : null,
    x: num(raw && raw.x, 0),
    y: num(raw && raw.y, 0),
    angle: num(raw && raw.angle, 0),
    length: Math.max(1, num(raw && raw.length, 60))
});

const normalizeBoneMove = raw => {
    const q = {};
    if (!raw || typeof raw !== 'object') return q;
    ['r', 'x', 'y'].forEach(k => {
        if (Number.isFinite(Number(raw[k])) && Number(raw[k]) !== 0) q[k] = Number(raw[k]);
    });
    if (Number.isFinite(Number(raw.s)) && Number(raw.s) !== 1) q.s = Number(raw.s);
    return q;
};

const normalizePose = raw => {
    const pose = {};
    if (!raw || typeof raw !== 'object') return pose;
    Object.keys(raw).forEach(id => {
        const q = normalizeBoneMove(raw[id]);
        if (Object.keys(q).length) pose[id] = q;
    });
    return pose;
};

/** A rig, cleaned up: bones (parents that exist, no loops), poses and what each costume binds. */
const normalizeRig = raw => {
    const bones = (raw && Array.isArray(raw.bones) ? raw.bones : []).filter(b => b && typeof b === 'object')
        .map(normalizeBone);
    const ids = new Set();
    const unique = bones.filter(b => !ids.has(b.id) && ids.add(b.id));
    const byId = new Map(unique.map(b => [b.id, b]));
    unique.forEach(b => {
        if (b.parent && !byId.has(b.parent)) b.parent = null;
        // break loops
        const seen = new Set([b.id]);
        let p = b.parent;
        while (p) {
            if (seen.has(p)) {
                b.parent = null;
                break;
            }
            seen.add(p);
            p = byId.get(p).parent;
        }
    });
    const poses = {};
    Object.entries((raw && raw.poses) || {}).forEach(([name, pose]) => {
        poses[name] = normalizePose(pose);
    });
    const costumes = {};
    Object.entries((raw && raw.costumes) || {}).forEach(([name, c]) => {
        const parts = {};
        Object.entries((c && c.parts) || {}).forEach(([id, p]) => {
            if (p && byId.has(p.bone)) parts[id] = {bone: p.bone, bend: !!p.bend};
        });
        costumes[name] = {parts};
    });
    return {bones: unique, poses, costumes};
};

const boneNamed = (rig, name) => {
    if (!rig) return null;
    const v = String(name);
    return rig.bones.find(b => b.name === v) || rig.bones.find(b => b.id === v) ||
        rig.bones.find(b => b.name.toLowerCase() === v.toLowerCase()) || null;
};

const childrenOf = (rig, id) => rig.bones.filter(b => b.parent === id);

/* ---------- Bones in the world ---------- */

const ZERO = {};

/**
 * Where every bone is, in costume coordinates.
 * @param {object} rig the rig
 * @param {object} [pose] the pose (nothing = rest)
 * @return {object} by id: {m, x, y, tipX, tipY, angle}
 */
const worldOf = (rig, pose) => {
    const out = {};
    const byId = new Map(rig.bones.map(b => [b.id, b]));
    const visit = (b, depth) => {
        if (out[b.id]) return out[b.id];
        const parent = b.parent && byId.get(b.parent);
        const p = parent && depth < 64 ? visit(parent, depth + 1) : null;
        const q = (pose && pose[b.id]) || ZERO;
        let m = mul(p ? p.m : IDENTITY, translate(b.x + (q.x || 0), b.y + (q.y || 0)));
        m = mul(m, rotate(b.angle + (q.r || 0)));
        const s = q.s === undefined ? 1 : q.s;
        if (s !== 1) m = mul(m, scale(s));
        const o = apply(m, 0, 0);
        const tip = apply(m, b.length, 0);
        out[b.id] = {m,
            x: o[0],
            y: o[1],
            tipX: tip[0],
            tipY: tip[1],
            angle: Math.atan2(tip[1] - o[1], tip[0] - o[0]) * 180 / Math.PI};
        return out[b.id];
    };
    rig.bones.forEach(b => visit(b, 0));
    return out;
};

/** For each bone: the matrix that takes the rest pose to the pose. */
const deformsOf = (rig, pose, rest = worldOf(rig)) => {
    const posed = worldOf(rig, pose);
    const out = {};
    rig.bones.forEach(b => {
        out[b.id] = mul(posed[b.id].m, inv(rest[b.id].m));
    });
    return out;
};

/** Turn a point given in the parent's world frame into a bone's local x/y. */
const localPoint = (rig, bone, x, y, pose) => {
    if (!bone.parent) return [x, y];
    const w = worldOf(rig, pose)[bone.parent];
    return w ? apply(inv(w.m), x, y) : [x, y];
};

const segDistance = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = (dx * dx) + (dy * dy);
    const t = len ? Math.max(0, Math.min(1, (((px - ax) * dx) + ((py - ay) * dy)) / len)) : 0;
    return Math.hypot(px - (ax + (t * dx)), py - (ay + (t * dy)));
};

/** Bones a bending shape listens to: its bone, the bone before it and the ones after it. */
const bendBones = (rig, id) => {
    const bone = rig.bones.find(b => b.id === id);
    if (!bone) return [];
    return [id].concat(bone.parent ? [bone.parent] : [], childrenOf(rig, id).map(b => b.id));
};

/** How much each bone moves a point: nearer bones more, smoothly across joints. Sums to 1. */
const weightsAt = (rest, ids, x, y) => {
    const w = ids.map(id => {
        const b = rest[id];
        const d = segDistance(x, y, b.x, b.y, b.tipX, b.tipY);
        return 1 / Math.pow(d + 1, 4);
    });
    const sum = w.reduce((a, v) => a + v, 0) || 1;
    return w.map(v => v / sum);
};

const blend = (deforms, ids, weights) => {
    const m = [0, 0, 0, 0, 0, 0];
    ids.forEach((id, i) => {
        const d = deforms[id];
        for (let k = 0; k < 6; k++) m[k] += d[k] * weights[i];
    });
    return m;
};

/* ---------- Poses ---------- */

const wrap = a => {
    let v = a % 360;
    if (v > 180) v -= 360;
    if (v <= -180) v += 360;
    return v;
};

const isRestPose = pose => !pose || !Object.keys(pose).some(id => Object.keys(pose[id] || {}).length);

const poseKey = pose => (isRestPose(pose) ? '' : Object.keys(pose).sort()
    .map(id => {
        const q = pose[id];
        return `${id}:${Math.round((q.r || 0) * 4)},${Math.round(q.x || 0)},${Math.round(q.y || 0)},` +
            `${Math.round((q.s === undefined ? 1 : q.s) * 100)}`;
    })
    .join(';'));

/** In between two poses; turns take the short way round. */
const lerpPose = (a, b, t) => {
    const out = {};
    const ids = new Set(Object.keys(a || {}).concat(Object.keys(b || {})));
    ids.forEach(id => {
        const p = (a && a[id]) || ZERO;
        const q = (b && b[id]) || ZERO;
        const r0 = p.r || 0;
        const move = normalizeBoneMove({
            r: r0 + (wrap((q.r || 0) - r0) * t),
            x: (p.x || 0) + (((q.x || 0) - (p.x || 0)) * t),
            y: (p.y || 0) + (((q.y || 0) - (p.y || 0)) * t),
            s: (p.s === undefined ? 1 : p.s) + (((q.s === undefined ? 1 : q.s) - (p.s === undefined ? 1 : p.s)) * t)
        });
        if (Object.keys(move).length) out[id] = move;
    });
    return out;
};

const withMove = (pose, id, patch) => {
    const next = Object.assign({}, pose);
    const q = normalizeBoneMove(Object.assign({}, next[id], patch));
    if (Object.keys(q).length) next[id] = q;
    else delete next[id];
    return next;
};

/**
 * Reach: turn a chain of bones so the tip of one gets to a point (cyclic coordinate descent).
 * @param {object} rig the rig
 * @param {object} pose the pose to start from
 * @param {string} id the bone whose tip reaches
 * @param {number} x where to, costume coordinates
 * @param {number} y where to
 * @param {number} chain how many bones turn: 1 = just this one, 2 = and its parent...
 * @return {object} the new pose
 */
const reach = (rig, pose, id, x, y, chain = 2) => {
    const byId = new Map(rig.bones.map(b => [b.id, b]));
    const ids = [];
    for (let b = byId.get(id); b && ids.length < Math.max(1, chain); b = b.parent && byId.get(b.parent)) ids.push(b.id);
    if (!ids.length) return pose;
    let next = Object.assign({}, pose);
    for (let it = 0; it < 16; it++) {
        for (const j of ids) {
            const w = worldOf(rig, next);
            const tip = w[id];
            const o = w[j];
            const a1 = Math.atan2(tip.tipY - o.y, tip.tipX - o.x);
            const a2 = Math.atan2(y - o.y, x - o.x);
            const delta = wrap((a2 - a1) * 180 / Math.PI);
            if (Math.abs(delta) > 1e-4) next = withMove(next, j, {r: wrap(((next[j] && next[j].r) || 0) + delta)});
        }
        const end = worldOf(rig, next)[id];
        if (Math.hypot(end.tipX - x, end.tipY - y) < 0.25) break;
    }
    return next;
};

/* ---------- Path data ---------- */

/** Read path data into absolute M/L/C/Q/Z commands (arcs become lines, H/V/S/T are spelled out). */
const parsePath = d => {
    const tokens = String(d || '').match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
    const out = [];
    let i = 0;
    let cmd = null;
    let x = 0;
    let y = 0;
    let sx = 0;
    let sy = 0;
    let lastC = null; // last cubic control point, for S
    let lastQ = null; // last quadratic control point, for T
    const n = () => Number(tokens[i++]);
    const isNum = () => i < tokens.length && !/[a-z]/i.test(tokens[i]);
    while (i < tokens.length) {
        if (/[a-z]/i.test(tokens[i])) cmd = tokens[i++];
        else if (!cmd) break;
        const rel = cmd === cmd.toLowerCase();
        const C = cmd.toUpperCase();
        const ox = rel ? x : 0;
        const oy = rel ? y : 0;
        if (C === 'Z') {
            out.push({c: 'Z', p: []});
            x = sx;
            y = sy;
            lastC = lastQ = null;
            cmd = null;
            continue;
        }
        if (!isNum()) break;
        if (C === 'M') {
            x = n() + ox;
            y = n() + oy;
            sx = x;
            sy = y;
            out.push({c: 'M', p: [x, y]});
            cmd = rel ? 'l' : 'L';
            lastC = lastQ = null;
        } else if (C === 'L' || C === 'H' || C === 'V') {
            if (C === 'L') {
                x = n() + ox;
                y = n() + oy;
            } else if (C === 'H') {
                x = n() + ox;
            } else {
                y = n() + oy;
            }
            out.push({c: 'L', p: [x, y]});
            lastC = lastQ = null;
        } else if (C === 'C' || C === 'S') {
            let x1;
            let y1;
            if (C === 'C') {
                x1 = n() + ox;
                y1 = n() + oy;
            } else {
                x1 = lastC ? (2 * x) - lastC[0] : x;
                y1 = lastC ? (2 * y) - lastC[1] : y;
            }
            const x2 = n() + ox;
            const y2 = n() + oy;
            x = n() + ox;
            y = n() + oy;
            out.push({c: 'C', p: [x1, y1, x2, y2, x, y]});
            lastC = [x2, y2];
            lastQ = null;
        } else if (C === 'Q' || C === 'T') {
            let x1;
            let y1;
            if (C === 'Q') {
                x1 = n() + ox;
                y1 = n() + oy;
            } else {
                x1 = lastQ ? (2 * x) - lastQ[0] : x;
                y1 = lastQ ? (2 * y) - lastQ[1] : y;
            }
            x = n() + ox;
            y = n() + oy;
            out.push({c: 'Q', p: [x1, y1, x, y]});
            lastQ = [x1, y1];
            lastC = null;
        } else if (C === 'A') {
            i += 5;
            x = n() + ox;
            y = n() + oy;
            out.push({c: 'L', p: [x, y]});
            lastC = lastQ = null;
        } else {
            break;
        }
    }
    return out;
};

const pathText = cmds => cmds.map(s => s.c + s.p.map(round).join(' ')).join('');

/** Move every point of a path. */
const mapPath = (cmds, fn) => cmds.map(s => {
    const p = [];
    for (let k = 0; k < s.p.length; k += 2) p.push(...fn(s.p[k], s.p[k + 1]));
    return {c: s.c, p};
});

/**
 * Cut long segments into short ones (same shape), so a bending shape has points along it to bend with.
 * step is the longest piece wanted; a segment is cut into at most 24 pieces.
 */
const subdivide = (cmds, step) => {
    const out = [];
    let x = 0;
    let y = 0;
    let sx = 0;
    let sy = 0;
    const count = len => Math.max(1, Math.min(24, Math.ceil(len / step)));
    const line = (tx, ty) => {
        const n = count(Math.hypot(tx - x, ty - y));
        for (let i = 1; i <= n; i++) out.push({c: 'L', p: [x + ((tx - x) * i / n), y + ((ty - y) * i / n)]});
    };
    cmds.forEach(s => {
        const p = s.p;
        if (s.c === 'M') {
            out.push(s);
            [x, y] = p;
            [sx, sy] = p;
        } else if (s.c === 'L') {
            line(p[0], p[1]);
            [x, y] = p;
        } else if (s.c === 'Z') {
            if (Math.hypot(sx - x, sy - y) > step) line(sx, sy);
            out.push(s);
            x = sx;
            y = sy;
        } else if (s.c === 'C' || s.c === 'Q') {
            // control points as a cubic, then cut it at equal steps of t
            const c = s.c === 'C' ? [x, y].concat(p) : [x, y, x + ((2 / 3) * (p[0] - x)), y + ((2 / 3) * (p[1] - y)),
                p[2] + ((2 / 3) * (p[0] - p[2])), p[3] + ((2 / 3) * (p[1] - p[3])), p[2], p[3]];
            const len = Math.hypot(c[2] - c[0], c[3] - c[1]) + Math.hypot(c[4] - c[2], c[5] - c[3]) +
                Math.hypot(c[6] - c[4], c[7] - c[5]);
            const n = count(len);
            let rest = c;
            for (let i = 0; i < n; i++) {
                const t = 1 / (n - i);
                const lerp = (a, b) => [a[0] + ((b[0] - a[0]) * t), a[1] + ((b[1] - a[1]) * t)];
                const p0 = [rest[0], rest[1]];
                const p1 = [rest[2], rest[3]];
                const p2 = [rest[4], rest[5]];
                const p3 = [rest[6], rest[7]];
                const a = lerp(p0, p1);
                const b = lerp(p1, p2);
                const cc = lerp(p2, p3);
                const ab = lerp(a, b);
                const bc = lerp(b, cc);
                const m = lerp(ab, bc);
                out.push({c: 'C', p: [a[0], a[1], ab[0], ab[1], m[0], m[1]]});
                rest = [m[0], m[1], bc[0], bc[1], cc[0], cc[1], p3[0], p3[1]];
            }
            x = p[p.length - 2];
            y = p[p.length - 1];
        } else {
            out.push(s);
        }
    });
    return out;
};

/* ---------- Posing an SVG ---------- */

const SKIP = ['defs', 'title', 'desc', 'metadata', 'style', 'script'];
const tagOf = el => (el.localName || el.nodeName || '').toLowerCase();
const kids = el => Array.from(el.children || []).filter(c => !SKIP.includes(tagOf(c)));

/** The shapes you can bind: the top-level items of the drawing (inside any single wrapping groups). */
const partsOf = svg => {
    let box = svg;
    for (let guard = 0; guard < 16; guard++) {
        const list = kids(box);
        if (list.length === 1 && tagOf(list[0]) === 'g' && kids(list[0]).length) box = list[0];
        else break;
    }
    return box === svg && !kids(svg).length ? [] : kids(box);
};

/** The transform from an element's own coordinates to the drawing's, without the element's own transform. */
const parentMatrix = (el, root) => {
    const chain = [];
    for (let p = el.parentNode; p && p !== root && p.nodeType === 1; p = p.parentNode) chain.unshift(p);
    return chain.reduce((m, p) => mul(m, parseTransform(p.getAttribute('transform'))), IDENTITY.slice());
};

const findById = (root, id) => {
    const safe = String(id).replace(/["\\]/g, '\\$&');
    return root.querySelector(`[id="${safe}"]`);
};

const BENDABLE = ['path', 'polygon', 'polyline'];

/**
 * Pose a drawing in place. Works on a live (shown) SVG too: what's changed is remembered in `memo` and put back
 * before the next pose.
 * @param {Element} svg the root <svg>
 * @param {object} rig the rig
 * @param {object} binding {parts: {elementId: {bone, bend}}}
 * @param {object} pose the pose
 * @param {Array<number>} origin the rotation center, SVG coordinates
 * @param {Map} [memo] originals of what was changed, for posing the same element again
 */
const poseSvg = (svg, rig, binding, pose, origin, memo = new Map()) => {
    memo.forEach((value, el) => {
        Object.keys(value).forEach(attr => {
            if (value[attr] === null) el.removeAttribute(attr);
            else el.setAttribute(attr, value[attr]);
        });
    });
    memo.clear();
    if (!binding || isRestPose(pose) || !rig.bones.length) return;
    const remember = (el, attr) => {
        const value = memo.get(el) || {};
        if (!(attr in value)) value[attr] = el.getAttribute(attr);
        memo.set(el, value);
    };
    const rest = worldOf(rig);
    const deforms = deformsOf(rig, pose, rest);
    const [ox, oy] = origin;
    const toSvg = m => mul(mul(translate(ox, oy), m), translate(-ox, -oy));
    const rigid = (el, m) => {
        const P = parentMatrix(el, svg);
        const E = parseTransform(el.getAttribute('transform'));
        remember(el, 'transform');
        el.setAttribute('transform', matrixText(mul(mul(mul(inv(P), toSvg(m)), P), E)));
    };
    const bend = (el, ids) => {
        const C = mul(parentMatrix(el, svg), parseTransform(el.getAttribute('transform')));
        // pieces about 4 costume units long, in the shape's own units
        const step = 4 / (Math.sqrt(Math.abs((C[0] * C[3]) - (C[1] * C[2]))) || 1);
        const back = inv(C);
        const move = (x, y) => {
            const [sx, sy] = apply(C, x, y);
            const qx = sx - ox;
            const qy = sy - oy;
            const m = blend(deforms, ids, weightsAt(rest, ids, qx, qy));
            const [rx, ry] = apply(m, qx, qy);
            return apply(back, rx + ox, ry + oy);
        };
        const tag = tagOf(el);
        if (tag === 'path') {
            remember(el, 'd');
            el.setAttribute('d', pathText(mapPath(subdivide(parsePath(el.getAttribute('d')), step), move)));
        } else {
            remember(el, 'points');
            const v = (el.getAttribute('points') || '').trim()
                .split(/[\s,]+/)
                .map(Number);
            const cmds = [];
            for (let k = 0; k + 1 < v.length; k += 2) cmds.push({c: cmds.length ? 'L' : 'M', p: [v[k], v[k + 1]]});
            if (tag === 'polygon') cmds.push({c: 'Z', p: []});
            const pts = [];
            mapPath(subdivide(cmds, step), move).forEach(c => {
                if (c.p.length) pts.push(c.p.map(round).join(','));
            });
            el.setAttribute('points', pts.join(' '));
        }
    };
    Object.keys(binding.parts || {}).forEach(id => {
        const part = binding.parts[id];
        const el = findById(svg, id);
        if (!el || !deforms[part.bone]) return;
        if (!part.bend) {
            rigid(el, deforms[part.bone]);
            return;
        }
        const ids = bendBones(rig, part.bone);
        const shapes = BENDABLE.includes(tagOf(el)) ? [el] : Array.from(el.querySelectorAll(BENDABLE.join(',')));
        if (!shapes.length) {
            rigid(el, deforms[part.bone]);
            return;
        }
        shapes.forEach(s => bend(s, ids));
        // Anything else inside (text, pictures, circles) follows the bone
        if (!BENDABLE.includes(tagOf(el))) {
            Array.from(el.querySelectorAll('text, image, rect, circle, ellipse, line, use'))
                .forEach(s => rigid(s, deforms[part.bone]));
        }
    });
};

const viewBoxOf = svg => {
    const v = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if (v.length === 4 && v.every(Number.isFinite)) return v;
    return [0, 0, parseFloat(svg.getAttribute('width')) || 480, parseFloat(svg.getAttribute('height')) || 360];
};

/**
 * A costume's SVG text, posed, with room around it so turned parts aren't cut off.
 * @param {string} text the SVG
 * @param {object} rig the rig
 * @param {object} binding the costume's binding
 * @param {object} pose the pose
 * @param {Array<number>} origin the rotation center, SVG coordinates
 * @return {string} the posed SVG
 */
const posedSvgText = (text, rig, binding, pose, origin) => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || tagOf(svg) !== 'svg') return text;
    poseSvg(svg, rig, binding, pose, origin);
    const [x, y, w, h] = viewBoxOf(svg);
    const m = Math.ceil(Math.max(w, h) * 0.5);
    svg.setAttribute('viewBox', [x - m, y - m, w + (2 * m), h + (2 * m)].map(round).join(' '));
    svg.setAttribute('width', String(round(w + (2 * m))));
    svg.setAttribute('height', String(round(h + (2 * m))));
    return new XMLSerializer().serializeToString(doc);
};

export {
    IDENTITY, apply, bendBones, boneNamed, childrenOf, deformsOf, inv, isRestPose, lerpPose, localPoint, matrixText,
    mul, newId, normalizeBone, normalizePose, normalizeRig, parsePath, parseTransform, partsOf, pathText, poseKey,
    poseSvg, posedSvgText, reach, rotate, scale, subdivide, translate, viewBoxOf, weightsAt, withMove, worldOf, wrap
};

/**
 * Moving a model's parts: joints, animations and ready-made moves.
 *
 * Any model can be animated. Each part turns around its joint, and takes the parts hanging from it along:
 * `part.joint = {parent: partId or '', x, y, z}` (the place it turns around, in the model's own space) and
 * `part.role` says what it is ('head', 'armL'...), so ready-made moves know what to do with it.
 *
 * Animations live in the model: `model.anims = [{id, name, len, loop, keys: {partId: [key, ...]}}]` where a key is
 * `{t, r: [x, y, z] degrees, p: [x, y, z] units, s: [x, y, z] percent, e: easing to the next key}`.
 * The special part id `ROOT` moves the whole model. At rest everything is r 0, p 0, s 100.
 *
 * A model can also have bones (bones.js): `model.bones`, joints without a shape that parts follow or bend with. They
 * have `joint` and `role` like parts, and animations move them in the same way. Any of them can have
 * `limit = {x: [from, to], y, z}` degrees, and `reach = {n, bend, k}`: then the `n` bones above it bend so it gets
 * to its own place in the model (IK).
 */
import {add, anglesOf, apply, inverse, length, mul, rotation, scale, scaled, sub} from './math';
import {bendChain, turnBetween} from './ik';

const ROOT = '_root';
const REST = {r: [0, 0, 0], p: [0, 0, 0], s: [100, 100, 100]};
const copyPose = k => ({r: k.r.slice(), p: k.p.slice(), s: k.s.slice()});

const EASINGS = {
    smooth: t => (1 - Math.cos(Math.PI * t)) / 2,
    linear: t => t,
    in: t => t * t,
    out: t => 1 - ((1 - t) * (1 - t)),
    back: t => 1 + (2.7 * ((t - 1) ** 3)) + (1.7 * ((t - 1) ** 2)),
    bounce: t => {
        const n = 7.5625;
        if (t < 1 / 2.75) return n * t * t;
        if (t < 2 / 2.75) return (n * ((t - (1.5 / 2.75)) ** 2)) + 0.75;
        if (t < 2.5 / 2.75) return (n * ((t - (2.25 / 2.75)) ** 2)) + 0.9375;
        return (n * ((t - (2.625 / 2.75)) ** 2)) + 0.984375;
    },
    // Anime-style timing: very fast out of the start, slow into the pose (a strike), and a pull back before moving
    snap: t => (t >= 1 ? 1 : 1 - (2 ** (-10 * t))),
    windup: t => (2.7 * t * t * t) - (1.7 * t * t),
    wobble: t => (t <= 0 || t >= 1 ? t : ((2 ** (-10 * t)) * Math.sin(((t * 10) - 0.75) * (2 * Math.PI / 3))) + 1),
    hold: () => 0
};
const EASING_NAMES = {smooth: 'Smooth',
    linear: 'Even',
    in: 'Start slow',
    out: 'End slow',
    back: 'Overshoot',
    bounce: 'Bounce',
    snap: 'Snap (fast, then settles)',
    windup: 'Wind up (pulls back first)',
    wobble: 'Wobble',
    hold: 'Jump (no in-between)'};

const mix = (a, b, k) => {
    const one = (u, v) => u.map((x, i) => x + ((v[i] - x) * k));
    return {r: one(a.r, b.r), p: one(a.p, b.p), s: one(a.s, b.s)};
};

/** Where one part is at a moment of an animation. */
const sampleKeys = (keys, t, len, loop) => {
    if (!keys || !keys.length) return REST;
    let i = -1;
    while (i + 1 < keys.length && keys[i + 1].t <= t + 1e-6) i++;
    const last = keys[keys.length - 1];
    let a = keys[i];
    let b = keys[i + 1];
    let from = a ? a.t : 0;
    let to = b ? b.t : 0;
    if (!a) { // before the first key
        if (!loop || keys.length < 2 || last.t >= len) return b;
        a = last;
        from = last.t - len;
    }
    if (!b) { // after the last one: a loop goes on to the first key again
        if (!loop || keys.length < 2 || last.t >= len) return a;
        b = keys[0];
        to = len + b.t;
    }
    if (to - from < 1e-6) return b;
    return mix(a, b, (EASINGS[a.e] || EASINGS.smooth)((t - from) / (to - from)));
};

/** The whole pose at a moment: {partId: {r, p, s}}. */
const sample = (anim, t) => {
    const pose = {};
    Object.keys(anim.keys).forEach(id => {
        pose[id] = sampleKeys(anim.keys[id], t, anim.len, anim.loop);
    });
    return pose;
};

/** Between two poses (parts missing in one are at rest there). */
const mixPoses = (a, b, k) => {
    if (k >= 1) return b;
    if (k <= 0) return a;
    const pose = {};
    Object.keys(Object.assign({}, a, b)).forEach(id => {
        pose[id] = mix(a[id] || REST, b[id] || REST, k);
    });
    return pose;
};

const jointOf = part => part.joint || {parent: '', x: part.x, y: part.y, z: part.z};

/** Everything that can be moved: the bones, then the parts. */
const jointsOf = model => (model.bones ? model.bones.concat(model.parts) : model.parts);

/** A bone or part by its name, or by what it is ("Left hand" or "handL"). */
const findJoint = (model, name) => {
    const wanted = String(name).toLowerCase();
    const all = jointsOf(model);
    return all.find(p => p.name.toLowerCase() === wanted) ||
        all.find(p => (p.role || '').toLowerCase() === wanted) || null;
};

const limited = (joint, pose) => {
    if (!joint.limit) return pose;
    return {r: pose.r.map((v, i) => {
        const range = joint.limit['xyz'[i]];
        return range ? Math.max(range[0], Math.min(range[1], v)) : v;
    }),
    p: pose.p,
    s: pose.s};
};

/** The joint of the whole model: the middle of its feet. */
const rootJoint = model => {
    const c = model.center || [0, 0, 0];
    const size = model.size || [100, 100, 100];
    return [c[0], c[1] - (size[1] / 2), c[2]];
};

const localMove = (pose, pivot) => {
    const m = scaled(rotation(pose.r[1], pose.r[0], pose.r[2]), pose.s[0] / 100, pose.s[1] / 100, pose.s[2] / 100);
    return {m, t: sub(add(pivot, pose.p), apply(m, pivot))};
};
/** How a pose moves the model as a whole. */
const rootMove = (model, pose) => localMove(pose[ROOT] || REST, rootJoint(model));
const compose = (a, b) => ({m: mul(a.m, b.m), t: add(apply(a.m, b.t), a.t)});
const undo = a => {
    const m = inverse(a.m);
    return {m, t: scale(apply(m, a.t), -1)};
};
const moved = (move, [x, y, z]) => add(apply(move.m, [x, y, z]), move.t);
const placeOf = joint => {
    const {x, y, z} = jointOf(joint);
    return [x, y, z];
};

/* ---------- Reaching ---------- */

const WAYS = {forward: [0, 0, -1], back: [0, 0, 1], left: [-1, 0, 0], right: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0]};

/** Knees go forward and elbows back. */
const naturalBend = joint => {
    if (/^(foot|shin|leg)/.test(joint.role || '')) return WAYS.forward;
    return /^(hand|fore|arm)/.test(joint.role || '') ? WAYS.back : null;
};

/** The bones that bend for one that reaches, the top one first. */
const chainOf = (model, joint) => {
    const all = jointsOf(model);
    const chain = [];
    let id = jointOf(joint).parent;
    while (id && chain.length < ((joint.reach && joint.reach.n) || 2)) {
        const up = all.find(j => j.id === id); // eslint-disable-line no-loop-func
        if (!up || up === joint || chain.includes(up)) break;
        chain.unshift(up);
        id = jointOf(up).parent;
    }
    return chain;
};

/** New moves for a bone that reaches and the ones above it: [[id, move]]. */
const reachFor = (model, joint, moves, root) => {
    const chain = chainOf(model, joint);
    if (!chain.length) return [];
    const at = placeOf(joint);
    const own = moves.get(joint.id);
    const points = chain.map(j => moved(moves.get(j.id), placeOf(j)));
    const end = moved(moves.get(chain[chain.length - 1].id), at);
    const k = joint.reach.k === undefined ? 1 : joint.reach.k / 100;
    const target = add(end, scale(sub(moved(own, at), end), k));
    const chosen = WAYS[joint.reach.bend];
    const above = moves.get(jointOf(chain[0]).parent) || root;
    const hint = chosen || naturalBend(joint);
    const bent = bendChain(points.concat([end]), target, hint && apply(above.m, hint), !!chosen);
    const solved = chain.map((j, i) => {
        const next = points[i + 1] || end;
        const before = sub(next, points[i]);
        const after = sub(bent[i + 1], bent[i]);
        const {m} = moves.get(j.id);
        const turned = length(before) > 1e-6 ? mul(turnBetween(before, after), m) : m;
        return [j.id, {m: turned, t: sub(bent[i], apply(turned, placeOf(j)))}];
    });
    // It doesn't come off when it can't get there
    return solved.concat([[joint.id, {m: own.m, t: sub(bent[chain.length], apply(own.m, at))}]]);
};

/**
 * How each part moves away from its place in the model.
 * @param {object} model the model
 * @param {object} pose {partId: {r, p, s}}
 * @return {Map<string, {m: number[], t: number[]}>} new place = m * old place + t, for every part
 */
const movesOf = (model, pose) => {
    const joints = jointsOf(model);
    const byId = new Map(joints.map(p => [p.id, p]));
    const root = rootMove(model, pose);
    const solved = new Map();
    let moves;
    const visit = (part, trail) => {
        if (moves.has(part.id)) return moves.get(part.id);
        const joint = jointOf(part);
        const parent = joint.parent && !trail.includes(joint.parent) ? byId.get(joint.parent) : null;
        // What reaches stays at its place in the model, whatever the bones above it do
        const above = parent && !part.reach ? visit(parent, trail.concat(part.id)) : root;
        const own = pose[part.id];
        const move = solved.get(part.id) ||
            (own ? compose(above, localMove(limited(part, own), [joint.x, joint.y, joint.z])) : above);
        moves.set(part.id, move);
        return move;
    };
    const run = () => {
        moves = new Map();
        joints.forEach(p => visit(p, []));
    };
    run();
    joints.filter(j => j.reach).forEach(j => {
        reachFor(model, j, moves, root).forEach(([id, move]) => solved.set(id, move));
        run();
    });
    return moves;
};

/** How what's above a bone or part is moved: its own pose comes on top of this. */
const baseMove = (model, joint, pose, moves = movesOf(model, pose)) =>
    (!joint.reach && moves.get(jointOf(joint).parent)) || rootMove(model, pose);

/** The same turn written so it's closest to how it was before (so keys in between don't spin around). */
const nearest = (turn, before) => {
    const close = list => list.map((v, i) => v + (Math.round((before[i] - v) / 360) * 360));
    const a = close(turn);
    const b = close([180 - turn[0], turn[1] + 180, turn[2] + 180]);
    const far = list => list.reduce((sum, v, i) => sum + Math.abs(v - before[i]), 0);
    return (far(b) < far(a) ? b : a).map(v => Math.round(v * 10) / 10);
};

/**
 * What a joint does by itself, from where it is and where what's above it is.
 * @param {object} move how it's moved
 * @param {object} above how what's above it is moved
 * @param {number[]} at the joint's place
 * @param {object} before its pose a moment earlier
 * @return {{r: number[], p: number[], s: number[]}} its pose
 */
const ownPose = (move, above, at, before = REST) => {
    const {m, t} = compose(undo(above), move);
    const size = [0, 1, 2].map(i => Math.hypot(m[i], m[i + 3], m[i + 6]) || 1);
    const turn = m.map((v, i) => v / size[i % 3]);
    const p = sub(add(apply(m, at), t), at);
    return {r: nearest(anglesOf(turn), before.r),
        p: p.map(v => Math.round(v * 100) / 100),
        s: size.map(v => (Math.abs(v - 1) < 0.005 ? 100 : Math.round(v * 1000) / 10))};
};

const numbersOf = k => k.r.concat(k.p.map(v => v * 4), k.s);
const onLine = (first, last, between) => {
    const [a, b] = [numbersOf(first), numbersOf(last)];
    return between.every(k => {
        const f = (k.t - first.t) / (last.t - first.t);
        return numbersOf(k).every((v, n) => Math.abs(a[n] + ((b[n] - a[n]) * f) - v) < 0.6);
    });
};

/** Leave out keys that lie on the line between the ones around them. */
const thinKeys = keys => {
    const out = [keys[0]];
    let from = 0;
    for (let i = 2; i < keys.length; i++) {
        if (onLine(keys[from], keys[i], keys.slice(from + 1, i))) continue;
        from = i - 1;
        out.push(keys[from]);
    }
    if (keys.length > 1) out.push(keys[keys.length - 1]);
    const still = out.every(k => numbersOf(k).every((v, n) => Math.abs(v - numbersOf(out[0])[n]) < 0.3));
    return still ? [out[0]] : out;
};

/**
 * Make an animation look the same after a bone started or stopped reaching.
 * @param {object} anim the animation
 * @param {object} from the model it was made for
 * @param {object} to the model now
 * @param {string[]} ids what gets new keys, the top ones first
 * @return {object} the new animation
 */
const rebase = (anim, from, to, ids) => {
    const above = new Set(ids);
    ids.forEach(id => {
        const joint = jointsOf(from).find(j => j.id === id);
        if (joint) chainOf(from, Object.assign({}, joint, {reach: {n: 99}})).forEach(j => above.add(j.id));
    });
    if (!Array.from(above).some(id => anim.keys[id])) return anim;
    const steps = Math.max(8, Math.min(60, Math.ceil(anim.len * 15)));
    const times = Array.from({length: steps + 1}, (_, i) => Math.round(anim.len * i / steps * 1000) / 1000);
    const made = {};
    ids.forEach(id => {
        made[id] = [];
    });
    const targets = jointsOf(to);
    times.forEach(t => {
        // The end of a loop is its start again, unless a key says otherwise
        const pose = sample(anim, t);
        const moves = movesOf(from, pose);
        ids.forEach(id => {
            const joint = targets.find(j => j.id === id);
            const list = made[id];
            list.push(Object.assign({t, e: 'linear'}, ownPose(moves.get(id), baseMove(to, joint, pose, moves),
                placeOf(joint), list[list.length - 1])));
        });
    });
    const keys = Object.assign({}, anim.keys);
    ids.forEach(id => {
        keys[id] = thinKeys(made[id]);
        if (keys[id].length === 1 && keys[id][0].r.concat(keys[id][0].p).every(v => Math.abs(v) < 0.1)) delete keys[id];
    });
    return Object.assign({}, anim, {keys});
};

/* ---------- Joints ---------- */

const ROLES = {
    '': 'Nothing special',
    'hips': 'Hips',
    'torso': 'Body',
    'head': 'Head',
    'armL': 'Left arm',
    'armR': 'Right arm',
    'foreL': 'Left forearm',
    'foreR': 'Right forearm',
    'handL': 'Left hand',
    'handR': 'Right hand',
    'legL': 'Left leg',
    'legR': 'Right leg',
    'shinL': 'Left shin',
    'shinR': 'Right shin',
    'footL': 'Left foot',
    'footR': 'Right foot',
    'legBL': 'Back left leg',
    'legBR': 'Back right leg',
    'tail': 'Tail'
};

/** What each part hangs from: the first of these the model has. */
const HANGS = {
    torso: ['hips'],
    head: ['torso', 'hips'],
    armL: ['torso', 'hips'],
    armR: ['torso', 'hips'],
    foreL: ['armL'],
    foreR: ['armR'],
    handL: ['foreL', 'armL'],
    handR: ['foreR', 'armR'],
    legL: ['hips', 'torso'],
    legR: ['hips', 'torso'],
    legBL: ['hips', 'torso'],
    legBR: ['hips', 'torso'],
    shinL: ['legL'],
    shinR: ['legR'],
    footL: ['shinL', 'legL'],
    footR: ['shinR', 'legR'],
    tail: ['hips', 'torso']
};

/** Guess what a part is from its name (and its side: models look away from you, so left is -x). */
const guessRole = part => {
    const name = part.name.toLowerCase();
    let side = part.x <= 0 ? 'L' : 'R';
    if (/left|(^|[^a-z])l([^a-z]|$)/.test(name)) side = 'L';
    else if (/right|(^|[^a-z])r([^a-z]|$)/.test(name)) side = 'R';
    if (/fore ?arm|lower ?arm|elbow/.test(name)) return `fore${side}`;
    if (/hand|fist|glove|claw/.test(name)) return `hand${side}`;
    if (/arm|shoulder/.test(name)) return `arm${side}`;
    if (/shin|calf|knee|lower ?leg/.test(name)) return `shin${side}`;
    if (/foot|feet|shoe|boot/.test(name)) return `foot${side}`;
    if (/(back|hind|rear).*leg|leg.*(back|hind|rear)/.test(name)) return `legB${side}`;
    if (/leg|thigh/.test(name)) return `leg${side}`;
    if (/tail/.test(name)) return 'tail';
    if (/hip|pelvis|waist/.test(name)) return 'hips';
    if (/^head/.test(name)) return 'head';
    if (/body|torso|chest/.test(name)) return 'torso';
    return '';
};

/**
 * Connect a model's parts: works out what each one is, what it hangs from and where it turns.
 * @param {object} model the model
 * @param {Map<string, {min: number[], max: number[]}>} boxes where each part is, in the model's space
 * @return {object[]} the parts with joints
 */
const connect = (model, boxes) => {
    const taken = new Set();
    const roles = new Map();
    model.parts.forEach(p => {
        const role = p.role || guessRole(p);
        if (!role || taken.has(role)) return;
        taken.add(role);
        roles.set(p.id, role);
    });
    const idOf = role => {
        const found = model.parts.find(p => roles.get(p.id) === role);
        return found ? found.id : '';
    };
    const middle = id => {
        const b = boxes.get(id);
        return b ? [0, 1, 2].map(a => (b.min[a] + b.max[a]) / 2) : [0, 0, 0];
    };
    const main = idOf('hips') || idOf('torso');
    return model.parts.map(p => {
        const role = roles.get(p.id) || '';
        const b = boxes.get(p.id);
        const at = middle(p.id);
        let parent = '';
        if (role) {
            parent = (HANGS[role] || []).map(idOf).find(Boolean) || (p.id === main ? '' : main);
        } else if (roles.size) {
            // Hair, eyes, a hat, a backpack: goes with whatever it sits on
            let best = Infinity;
            roles.forEach((r, id) => {
                const o = boxes.get(id);
                if (!o || id === p.id) return;
                const gap = [0, 1, 2].reduce((sum, a) => sum + (Math.max(0, o.min[a] - at[a], at[a] - o.max[a]) ** 2), 0);
                const far = gap + (Math.hypot(...sub(middle(id), at)) * 0.01);
                if (far < best) {
                    best = far;
                    parent = id;
                }
            });
        }
        let joint = at.slice();
        if (b) {
            if (/^(arm|leg|fore|shin|hand|foot)/.test(role)) joint = [at[0], b.max[1], at[2]];
            else if (role === 'head' || role === 'torso') joint = [at[0], b.min[1], at[2]];
            else if (role === 'tail') joint = [at[0], at[1], b.min[2]];
            // Arms turn a little below the top, inside the shoulder
            if (/^(arm|leg)/.test(role)) joint[1] -= Math.min(6, (b.max[1] - b.min[1]) * 0.12);
        }
        joint = joint.map(v => Math.round(v * 10) / 10);
        return Object.assign({}, p, {role, joint: {parent, x: joint[0], y: joint[1], z: joint[2]}});
    });
};

/* ---------- Ready-made moves ---------- */

// Each track is a list of [time, rotation?, position?, size?, easing?]. Limbs hang down, so a positive x turn
// swings them forward and a positive z turn swings them to the left. A body stands up: negative x leans forward.
const swing = (len, a, b, more) => [[0, [a, 0, 0]], [len / 2, [b, 0, 0]]].concat(more || []);

/* eslint-disable object-property-newline */
const PRESETS = {
    idle: {name: 'Idle', group: 'Character', len: 2.4, loop: true, tracks: {
        _root: [[0], [1.2, null, null, [100, 98.6, 100]]],
        head: [[0, [1, 0, 0]], [1.2, [-2, 0, 0]]],
        armL: [[0, [0, 0, 5]], [1.2, [3, 0, 8]]],
        armR: [[0, [0, 0, -5]], [1.2, [3, 0, -8]]],
        tail: [[0, [0, -10, 0]], [1.2, [0, 10, 0]]]
    }},
    walk: {name: 'Walk', group: 'Character', len: 0.8, loop: true, tracks: {
        _root: [[0], [0.2, null, [0, 3, 0]], [0.4], [0.6, null, [0, 3, 0]]],
        torso: [[0, [-3, 5, 0]], [0.4, [-3, -5, 0]]],
        legL: swing(0.8, 32, -28),
        legR: swing(0.8, -28, 32),
        shinL: [[0, [-6, 0, 0]], [0.2, [0, 0, 0]], [0.4, [-10, 0, 0]], [0.6, [-48, 0, 0]]],
        shinR: [[0, [-10, 0, 0]], [0.2, [-48, 0, 0]], [0.4, [-6, 0, 0]], [0.6, [0, 0, 0]]],
        armL: [[0, [-26, 0, 4]], [0.4, [26, 0, 4]]],
        armR: [[0, [26, 0, -4]], [0.4, [-26, 0, -4]]],
        foreL: [[0, [8, 0, 0]], [0.4, [24, 0, 0]]],
        foreR: [[0, [24, 0, 0]], [0.4, [8, 0, 0]]],
        legBL: swing(0.8, -26, 26),
        legBR: swing(0.8, 26, -26),
        tail: [[0, [0, -14, 0]], [0.4, [0, 14, 0]]]
    }},
    run: {name: 'Run', group: 'Character', len: 0.5, loop: true, tracks: {
        _root: [[0, [-9, 0, 0]], [0.125, [-9, 0, 0], [0, 8, 0]], [0.25, [-9, 0, 0]], [0.375, [-9, 0, 0], [0, 8, 0]]],
        torso: [[0, [-6, 9, 0]], [0.25, [-6, -9, 0]]],
        head: [[0, [9, 0, 0]]],
        legL: swing(0.5, 55, -40),
        legR: swing(0.5, -40, 55),
        shinL: [[0, [-20, 0, 0]], [0.125, [-8, 0, 0]], [0.25, [-40, 0, 0]], [0.375, [-95, 0, 0]]],
        shinR: [[0, [-40, 0, 0]], [0.125, [-95, 0, 0]], [0.25, [-20, 0, 0]], [0.375, [-8, 0, 0]]],
        armL: [[0, [-50, 0, 6]], [0.25, [45, 0, 6]]],
        armR: [[0, [45, 0, -6]], [0.25, [-50, 0, -6]]],
        foreL: [[0, [75, 0, 0]], [0.25, [85, 0, 0]]],
        foreR: [[0, [85, 0, 0]], [0.25, [75, 0, 0]]],
        legBL: swing(0.5, -45, 45),
        legBR: swing(0.5, 45, -45),
        tail: [[0, [20, -8, 0]], [0.25, [20, 8, 0]]]
    }},
    jump: {name: 'Jump', group: 'Character', len: 0.5, loop: false, tracks: {
        _root: [[0, null, null, [108, 86, 108], 'out'], [0.12, null, null, [94, 110, 94]], [0.5]],
        armL: [[0, [-25, 0, 8], null, null, 'out'], [0.18, [150, 0, 22]], [0.5, [120, 0, 35]]],
        armR: [[0, [-25, 0, -8], null, null, 'out'], [0.18, [150, 0, -22]], [0.5, [120, 0, -35]]],
        legL: [[0, [20, 0, 0]], [0.5, [38, 0, 0]]],
        legR: [[0, [20, 0, 0]], [0.5, [-12, 0, 0]]],
        shinL: [[0, [-35, 0, 0]], [0.5, [-60, 0, 0]]],
        shinR: [[0, [-35, 0, 0]], [0.5, [-25, 0, 0]]]
    }},
    fall: {name: 'Fall', group: 'Character', len: 0.6, loop: true, tracks: {
        armL: [[0, [40, 0, 110]], [0.3, [20, 0, 130]]],
        armR: [[0, [20, 0, -130]], [0.3, [40, 0, -110]]],
        legL: [[0, [22, 0, 6]], [0.3, [8, 0, 8]]],
        legR: [[0, [-8, 0, -6]], [0.3, [10, 0, -8]]],
        shinL: [[0, [-40, 0, 0]]],
        shinR: [[0, [-30, 0, 0]]]
    }},
    attack: {name: 'Attack', group: 'Character', len: 0.45, loop: false, tracks: {
        torso: [[0], [0.12, [4, 24, 0], null, null, 'in'], [0.22, [-12, -26, 0], null, null, 'out'], [0.45]],
        armR: [[0], [0.12, [165, 0, -20], null, null, 'in'], [0.22, [25, -10, 18], null, null, 'out'], [0.45]],
        foreR: [[0], [0.12, [45, 0, 0]], [0.22, [5, 0, 0]], [0.45]],
        armL: [[0], [0.12, [-20, 0, 14]], [0.45]]
    }},
    punch: {name: 'Punch', group: 'Character', len: 0.35, loop: false, tracks: {
        torso: [[0], [0.08, [0, 16, 0], null, null, 'in'], [0.16, [-6, -28, 0], null, null, 'out'], [0.35]],
        armR: [[0], [0.08, [-30, 0, -14], null, null, 'in'], [0.16, [92, -8, 0], null, null, 'out'], [0.35]],
        foreR: [[0], [0.08, [110, 0, 0], null, null, 'in'], [0.16, [2, 0, 0], null, null, 'out'], [0.35]],
        armL: [[0], [0.16, [45, 0, 8]], [0.35]],
        foreL: [[0], [0.16, [95, 0, 0]], [0.35]]
    }},
    aim: {name: 'Aim', group: 'Character', len: 1, loop: true, tracks: {
        armR: [[0, [88, 0, 4]], [0.5, [86, 0, 4]]],
        armL: [[0, [82, 30, 0]], [0.5, [80, 30, 0]]],
        foreL: [[0, [10, 25, 0]]]
    }},
    wave: {name: 'Wave', group: 'Character', len: 0.7, loop: true, tracks: {
        armR: [[0, [10, 0, -150]], [0.35, [10, 0, -165]]],
        foreR: [[0, [0, 0, -25]], [0.35, [0, 0, 30]]],
        head: [[0, [0, 0, 6]], [0.35, [0, 0, 2]]]
    }},
    dance: {name: 'Dance', group: 'Character', len: 1, loop: true, tracks: {
        _root: [[0, [0, -12, 0]], [0.25, null, [0, 7, 0]], [0.5, [0, 12, 0]], [0.75, null, [0, 7, 0]]],
        torso: [[0, [0, 0, 9]], [0.5, [0, 0, -9]]],
        head: [[0, [0, 0, -10]], [0.5, [0, 0, 10]]],
        armL: [[0, [60, 0, 70]], [0.5, [20, 0, 135]]],
        armR: [[0, [20, 0, -135]], [0.5, [60, 0, -70]]],
        legL: [[0, [0, 0, 4]], [0.5, [28, 0, 10]]],
        legR: [[0, [28, 0, -10]], [0.5, [0, 0, -4]]],
        shinL: [[0], [0.5, [-40, 0, 0]]],
        shinR: [[0, [-40, 0, 0]], [0.5]]
    }},
    crouch: {name: 'Crouch', group: 'Character', len: 1.6, loop: true, tracks: {
        _root: [[0, null, [0, -22, 0]], [0.8, null, [0, -23.5, 0]]],
        torso: [[0, [-24, 0, 0]]],
        head: [[0, [20, 0, 0]]],
        legL: [[0, [72, 0, 6]]],
        legR: [[0, [40, 0, -6]]],
        shinL: [[0, [-95, 0, 0]]],
        shinR: [[0, [-88, 0, 0]]],
        armL: [[0, [25, 0, 10]]],
        armR: [[0, [25, 0, -10]]]
    }},
    sit: {name: 'Sit', group: 'Character', len: 2.4, loop: true, tracks: {
        _root: [[0, null, [0, -34, 0]], [1.2, null, [0, -34.8, 0]]],
        legL: [[0, [86, 0, 6]]],
        legR: [[0, [86, 0, -6]]],
        shinL: [[0, [-84, 0, 0]]],
        shinR: [[0, [-84, 0, 0]]],
        armL: [[0, [30, 0, -4]]],
        armR: [[0, [30, 0, 4]]]
    }},
    hurt: {name: 'Hurt', group: 'Character', len: 0.35, loop: false, tracks: {
        _root: [[0, null, null, null, 'out'], [0.08, [14, 0, 0], [0, 0, 5]], [0.35]],
        head: [[0], [0.08, [18, 0, 0]], [0.35]],
        armL: [[0], [0.08, [-20, 0, 40]], [0.35]],
        armR: [[0], [0.08, [-20, 0, -40]], [0.35]]
    }},
    die: {name: 'Fall over', group: 'Character', len: 0.9, loop: false, tracks: {
        _root: [[0, null, null, null, 'in'], [0.5, [86, 0, 0], [0, 8, 0], null, 'bounce'], [0.9, [90, 0, 0], [0, 8, 0]]],
        armL: [[0], [0.5, [30, 0, 80]]],
        armR: [[0], [0.5, [30, 0, -80]]],
        legL: [[0], [0.5, [10, 0, 8]]],
        legR: [[0], [0.5, [-6, 0, -10]]]
    }},
    shoot: {name: 'Shoot', group: 'Character', len: 0.3, loop: false, tracks: {
        torso: [[0, [0, -18, 0], null, null, 'snap'], [0.04, [-6, -14, 0]], [0.3, [0, -18, 0]]],
        head: [[0, [0, 14, 0]]],
        armR: [[0, [86, 0, 6], null, null, 'snap'], [0.04, [104, 0, 6]], [0.3, [86, 0, 6]]],
        foreR: [[0, [8, 0, 0], null, null, 'snap'], [0.04, [24, 0, 0]], [0.3, [8, 0, 0]]],
        armL: [[0, [80, 32, 0]], [0.3, [80, 32, 0]]],
        foreL: [[0, [14, 25, 0]]]
    }},
    cast: {name: 'Cast', group: 'Character', len: 0.7, loop: false, tracks: {
        _root: [[0, null, null, null, 'windup'], [0.25, null, [0, 6, 0], null, 'snap'], [0.7]],
        torso: [[0, null, null, null, 'windup'], [0.22, [10, 30, 0], null, null, 'snap'], [0.34, [-14, -24, 0]], [0.7]],
        armR: [[0, null, null, null, 'windup'], [0.22, [150, 0, -30], null, null, 'snap'], [0.34, [70, 0, 10]], [0.7]],
        armL: [[0], [0.22, [40, 0, 50], null, null, 'snap'], [0.34, [90, 0, 20]], [0.7]],
        head: [[0], [0.22, [-12, 0, 0]], [0.34, [6, 0, 0]], [0.7]]
    }},
    dash: {name: 'Dash', group: 'Character', len: 0.35, loop: false, tracks: {
        _root: [[0, null, null, null, 'snap'], [0.06, [-28, 0, 0], [0, -6, 0]], [0.25, [-24, 0, 0], [0, -5, 0]], [0.35]],
        armL: [[0, null, null, null, 'snap'], [0.06, [-60, 0, 20]], [0.35]],
        armR: [[0, null, null, null, 'snap'], [0.06, [-60, 0, -20]], [0.35]],
        legL: [[0, null, null, null, 'snap'], [0.06, [50, 0, 0]], [0.35]],
        legR: [[0, null, null, null, 'snap'], [0.06, [-35, 0, 0]], [0.35]],
        shinL: [[0], [0.06, [-70, 0, 0]], [0.35]],
        shinR: [[0], [0.06, [-20, 0, 0]], [0.35]]
    }},
    victory: {name: 'Victory', group: 'Character', len: 1.6, loop: false, tracks: {
        _root: [[0, null, null, null, 'windup'], [0.3, null, [0, -8, 0], null, 'snap'], [0.55, [0, 180, 0], [0, 14, 0], null, 'bounce'],
            [0.9, [0, 360, 0]], [1.6, [0, 360, 0]]],
        armR: [[0], [0.3, [-20, 0, -20], null, null, 'snap'], [0.55, [170, 0, -10], null, null, 'wobble'], [1.6, [165, 0, -14]]],
        armL: [[0], [0.3, [-20, 0, 20]], [0.9, [30, 0, 60], null, null, 'wobble'], [1.6, [25, 0, 55]]],
        head: [[0], [0.3, [14, 0, 0]], [0.9, [-14, 0, 8]], [1.6, [-12, 0, 8]]],
        legL: [[0], [0.3, [40, 0, 0]], [0.55, [20, 0, 0]], [0.9]],
        legR: [[0], [0.3, [40, 0, 0]], [0.55, [-10, 0, 0]], [0.9]],
        shinL: [[0], [0.3, [-70, 0, 0]], [0.55, [-50, 0, 0]], [0.9]],
        shinR: [[0], [0.3, [-70, 0, 0]], [0.55, [-20, 0, 0]], [0.9]]
    }},
    bob: {name: 'Float', group: 'Anything', len: 2, loop: true, tracks: {_root: [[0], [1, null, [0, 14, 0]]]}},
    spin: {name: 'Spin', group: 'Anything', len: 2, loop: true, tracks: {
        _root: [[0, [0, 0, 0], null, null, 'linear'], [2, [0, 360, 0], null, null, 'linear']]}},
    pulse: {name: 'Pulse', group: 'Anything', len: 0.8, loop: true, tracks: {
        _root: [[0], [0.4, null, null, [112, 112, 112]]]}},
    hop: {name: 'Hop', group: 'Anything', len: 0.6, loop: true, tracks: {
        _root: [[0, null, null, [112, 84, 112], 'out'], [0.12, null, [0, 4, 0], [94, 108, 94], 'out'],
            [0.32, null, [0, 34, 0], null, 'in'], [0.52, null, null, [96, 106, 96]]]}},
    shake: {name: 'Shake', group: 'Anything', len: 0.3, loop: false, tracks: {
        _root: [[0], [0.05, null, [-6, 0, 0]], [0.1, null, [6, 0, 0]], [0.15, null, [-5, 0, 0]], [0.2, null, [4, 0, 0]],
            [0.3]]}},
    sway: {name: 'Sway', group: 'Anything', len: 2.6, loop: true, tracks: {
        _root: [[0, [0, 0, -6]], [1.3, [0, 0, 6]]]}},
    recoil: {name: 'Kick back', group: 'Anything', len: 0.22, loop: false, tracks: {
        _root: [[0, null, null, null, 'out'], [0.04, [9, 0, 0], [0, 2, 14], null, 'out'], [0.22]]}},
    popin: {name: 'Pop in', group: 'Anything', len: 0.4, loop: false, tracks: {
        _root: [[0, null, null, [1, 1, 1], 'back'], [0.4]]}},
    popout: {name: 'Shrink away', group: 'Anything', len: 0.3, loop: false, tracks: {
        _root: [[0, null, null, null, 'in'], [0.3, null, null, [1, 1, 1]]]}}
};

/* eslint-enable object-property-newline */

const keyFrom = ([t, r, p, s, e]) => ({t,
    r: (r || REST.r).slice(),
    p: (p || REST.p).slice(),
    s: (s || REST.s).slice(),
    e: e || 'smooth'});

let nextId = 1;
const animId = () => `a${Date.now().toString(36)}${(nextId++).toString(36)}`;

const uniqueName = (anims, name) => {
    const names = new Set((anims || []).map(a => a.name.toLowerCase()));
    let n = name;
    for (let i = 2; names.has(n.toLowerCase()); i++) n = `${name} ${i}`;
    return n;
};

/**
 * The moves are made for arms that hang down. Arms of a model with bones often stick out to the sides: bring them down
 * first, and everything below them turns along.
 */
const hangArms = (model, keys) => {
    const down = new Map(); // bone id -> the turn it got
    const still = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const visit = bone => {
        if (down.has(bone.id)) return down.get(bone.id);
        down.set(bone.id, still); // in case they hang from each other
        const up = model.bones.find(b => b.id === bone.joint.parent);
        const above = up ? visit(up) : still;
        let turn = above;
        if (/^arm/.test(bone.role || '')) {
            const way = sub(bone.tip, placeOf(bone));
            if (length(way) > 1e-6 && way[1] / length(way) > -0.9) turn = turnBetween(way, [0, -1, 0]);
        }
        down.set(bone.id, turn);
        if (turn === still) return turn;
        if (!keys[bone.id] && turn !== above) keys[bone.id] = [keyFrom([0])];
        let before = REST.r;
        (keys[bone.id] || []).forEach(key => {
            const own = rotation(key.r[1], key.r[0], key.r[2]);
            key.r = nearest(anglesOf(mul(mul(inverse(above), own), turn)), before);
            before = key.r;
        });
        return turn;
    };
    (model.bones || []).forEach(visit);
};

/**
 * A ready-made move for this model. Distances follow its height (the moves are made for one 180 tall).
 * @param {object} model the model
 * @param {string} kind key of PRESETS
 * @return {object} the animation, ready to change
 */
const makePreset = (model, kind) => {
    const reaching = jointsOf(model).filter(b => b.reach);
    if (reaching.length) {
        // Made as if nothing reaches, then hands and feet get keys for where that brings them
        const still = list => list && list.map(b => (b.reach ? Object.assign({}, b, {reach: null}) : b));
        const plain = Object.assign({}, model, {bones: still(model.bones), parts: still(model.parts)});
        return rebase(makePreset(plain, kind), plain, model, reaching.map(b => b.id));
    }
    const preset = PRESETS[kind];
    const joints = jointsOf(model);
    const k = preset.group === 'Character' ? Math.max(0.2, ((model.size && model.size[1]) || 180) / 180) : 1;
    const keys = {};
    Object.keys(preset.tracks).forEach(role => {
        const id = role === ROOT ? ROOT : (joints.find(p => p.role === role) || {}).id;
        if (!id) return;
        keys[id] = preset.tracks[role].map(keyFrom);
        keys[id].forEach(key => {
            key.p = key.p.map(v => Math.round(v * k * 10) / 10);
        });
    });
    if (preset.group === 'Character') hangArms(model, keys);
    return {id: animId(), name: uniqueName(model.anims, kind), len: preset.len, loop: preset.loop, keys};
};

const emptyAnim = model => ({id: animId(), name: uniqueName(model.anims, 'animation'), len: 1, loop: true, keys: {}});

const findAnim = (model, name) => {
    const wanted = String(name).toLowerCase();
    return ((model && model.anims) || []).find(a => a.name.toLowerCase() === wanted) || null;
};

/* ---------- Changing keys (always returns a new animation) ---------- */

const NEAR = 0.012;

/** Set a part's pose at a time, making a key there if there isn't one. */
const setKey = (anim, id, t, patch) => {
    const keys = (anim.keys[id] || []).slice();
    const at = keys.findIndex(k => Math.abs(k.t - t) < NEAR);
    if (at >= 0) keys[at] = Object.assign({}, keys[at], patch);
    else keys.push(Object.assign({t, e: 'smooth'}, copyPose(sampleKeys(keys, t, anim.len, anim.loop)), patch));
    keys.sort((a, b) => a.t - b.t);
    return Object.assign({}, anim, {keys: Object.assign({}, anim.keys, {[id]: keys})});
};

/** Change or remove (patch null) every key of some parts at a time. */
const changeKeys = (anim, ids, t, patch) => {
    const keys = Object.assign({}, anim.keys);
    ids.forEach(id => {
        if (!keys[id]) return;
        const hit = k => Math.abs(k.t - t) < NEAR;
        let list = keys[id];
        if (patch && typeof patch.t === 'number') {
            // Moving onto another key replaces it
            list = list.filter(k => hit(k) || Math.abs(k.t - patch.t) >= NEAR);
        }
        list = patch ? list.map(k => (hit(k) ? Object.assign({}, k, patch) : k)) : list.filter(k => !hit(k));
        if (list.length) keys[id] = list.sort((a, b) => a.t - b.t);
        else delete keys[id];
    });
    return Object.assign({}, anim, {keys});
};

const OTHER_SIDE = role => (/L$/.test(role) ? role.replace(/L$/, 'R') : role.replace(/R$/, 'L'));

/** The same pose with left and right swapped. */
const mirrorPose = (model, pose) => {
    const joints = jointsOf(model);
    const next = {};
    Object.keys(pose).forEach(id => {
        const part = joints.find(p => p.id === id);
        const twin = part && part.role && joints.find(p => p.role === OTHER_SIDE(part.role));
        const k = pose[id];
        next[twin ? twin.id : id] = {r: [k.r[0], -k.r[1], -k.r[2]], p: [-k.p[0], k.p[1], k.p[2]], s: k.s.slice()};
    });
    return next;
};

/** Stretch an animation to a new length. */
const stretch = (anim, len) => {
    const k = len / anim.len;
    const keys = {};
    Object.keys(anim.keys).forEach(id => {
        keys[id] = anim.keys[id].map(key => Object.assign({}, key, {t: Math.round(key.t * k * 1000) / 1000}));
    });
    return Object.assign({}, anim, {len, keys});
};

/** An animation of one model, made to fit another: parts are matched by what they are, or by their name. */
const retarget = (anim, from, to) => {
    const keys = {};
    const k = ((to.size && to.size[1]) || 100) / ((from.size && from.size[1]) || 100);
    Object.keys(anim.keys).forEach(id => {
        const part = jointsOf(from).find(p => p.id === id);
        const all = jointsOf(to);
        const twin = part && ((part.role && all.find(p => p.role === part.role)) ||
            all.find(p => p.name.toLowerCase() === part.name.toLowerCase()));
        const next = id === ROOT ? ROOT : twin && twin.id;
        if (!next) return;
        keys[next] = anim.keys[id].map(key => Object.assign({}, key, {p: key.p.map(v => Math.round(v * k * 10) / 10)}));
    });
    return Object.assign({}, anim, {id: animId(), keys});
};

export {
    EASINGS,
    EASING_NAMES,
    PRESETS,
    REST,
    ROLES,
    ROOT,
    animId,
    baseMove,
    chainOf,
    changeKeys,
    connect,
    copyPose,
    emptyAnim,
    findAnim,
    findJoint,
    guessRole,
    jointOf,
    jointsOf,
    makePreset,
    mirrorPose,
    mixPoses,
    movesOf,
    nearest,
    ownPose,
    rebase,
    retarget,
    rootJoint,
    rootMove,
    sample,
    setKey,
    stretch,
    thinKeys,
    uniqueName
};

/**
 * The bones of a model (its rig): making them, changing them, and what follows them. No three.js here.
 *
 * `model.bones = [{id, name, role, joint: {parent, x, y, z}, tip: [x, y, z]}]`: a bone goes from its joint to its tip, in
 * the model's own space, and hangs from another bone (or from nothing). Also possible on a bone:
 * - `joined`: it starts where its parent ends, and stays there
 * - `still`: it doesn't bend any part (a bone to control others with)
 * - `limit` and `reach`: see rig.js
 * - `of` and `node`: it's from an imported file: the part, and what the bone is called in its .glb
 *
 * A part follows one bone when its `joint.parent` is that bone, or bends with all of them with
 * `part.skin = {soft, w}` (skin.js). All functions here return a new model.
 */
import {add, apply, inverse, length, normalize, rotation, scale, scaled, sub} from './math';
import {animId, chainOf, guessRole, jointOf, jointsOf, rebase} from './rig';
import {autoWeights, pointsOf} from './skin';
import {meshWith} from './modifiers';

const round = v => Math.round(v * 100) / 100;
const headOf = b => [b.joint.x, b.joint.y, b.joint.z];
const jointAt = (parent, [x, y, z]) => ({parent: parent || '', x: round(x), y: round(y), z: round(z)});
const lengthOf = b => length(sub(b.tip, headOf(b)));

const makeBone = (name, parent, head, tip, more) => Object.assign({id: `b${animId()}`,
    name,
    role: '',
    joint: jointAt(parent, head),
    tip: tip.map(round)}, more);

const swapWord = word => {
    const to = /left/i.test(word) ? 'right' : 'left';
    if (word === word.toUpperCase()) return to.toUpperCase();
    return word[0] === word[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to;
};

/** The name of the same thing on the other side: "Left arm", "arm.L", "hand_l". */
const swapSide = name => {
    const words = name.replace(/left|right/gi, swapWord);
    if (words !== name) return words;
    return name.replace(/([._\- ])([lLrR])$/, (m, gap, s) => gap + {l: 'r', r: 'l', L: 'R', R: 'L'}[s]);
};
const swapRole = role => (role || '').replace(/[LR]$/, s => (s === 'L' ? 'R' : 'L'));

/** The bone on the other side, or the bone itself when it's in the middle. */
const twinOf = (bones, bone) => {
    const name = swapSide(bone.name);
    if (name !== bone.name) {
        const twin = bones.find(b => b.name === name);
        if (twin) return twin;
    }
    const role = swapRole(bone.role);
    return (role && role !== bone.role && bones.find(b => b.role === role)) || bone;
};

const uniqueBone = (bones, name) => {
    const names = new Set(bones.map(b => b.name.toLowerCase()));
    let n = name;
    for (let i = 2; names.has(n.toLowerCase()); i++) n = `${name} ${i}`;
    return n;
};

/* ---------- Changing them ---------- */

const bonesOf = model => model.bones || [];
const below = (bones, id) => {
    const found = [];
    const visit = up => bones.forEach(b => {
        if (b.joint.parent !== up || found.includes(b.id) || b.id === id) return;
        found.push(b.id);
        visit(b.id);
    });
    visit(id);
    return found;
};

/** Change some bones: `{id: patch}`. Bones joined to their parent's end stay there. */
const patchBones = (model, patches) => {
    const bones = bonesOf(model).map(b => (patches[b.id] ? Object.assign({}, b, patches[b.id]) : b));
    const byId = new Map(bones.map(b => [b.id, b]));
    return Object.assign({}, model, {bones: bones.map(b => {
        const up = b.joined && byId.get(b.joint.parent);
        if (!up || headOf(b).every((v, i) => v === up.tip[i])) return b;
        return Object.assign({}, b, {joint: jointAt(b.joint.parent, up.tip)});
    })});
};

/**
 * Move one end of a bone, or all of it.
 * @param {object} model the model
 * @param {string} id the bone
 * @param {string} end 'head', 'tip' or 'body' (all of it, with everything below it)
 * @param {number[]} by how far
 * @return {object} the model
 */
const moveBone = (model, id, end, by) => {
    const bones = bonesOf(model);
    const bone = bones.find(b => b.id === id);
    if (!bone) return model;
    const patches = {};
    const shift = (b, head, tip) => {
        patches[b.id] = {joint: head ? jointAt(b.joint.parent, add(headOf(b), by)) : b.joint,
            tip: tip ? add(b.tip, by).map(round) : b.tip};
    };
    shift(bone, end !== 'tip', end !== 'head');
    if (end === 'body') {
        below(bones, id).forEach(x => shift(bones.find(b => b.id === x), true, true));
    }
    // The end it's joined to comes along
    const up = end !== 'tip' && bone.joined && bones.find(b => b.id === bone.joint.parent);
    if (up) patches[up.id] = {tip: add(up.tip, by).map(round)};
    return patchBones(model, patches);
};

/** Turn (or stretch) a bone and everything below it around its start. `m` is row-major 3x3. */
const turnBone = (model, id, m) => {
    const bones = bonesOf(model);
    const bone = bones.find(b => b.id === id);
    const at = headOf(bone);
    const turned = p => add(at, apply(m, sub(p, at)));
    const patches = {[id]: {tip: turned(bone.tip).map(round)}};
    below(bones, id).forEach(x => {
        const b = bones.find(y => y.id === x);
        patches[x] = {joint: jointAt(b.joint.parent, turned(headOf(b))), tip: turned(b.tip).map(round)};
    });
    return patchBones(model, patches);
};

/** A new bone at the end of another one, or standing in the middle of the model. */
const addBone = (model, parentId) => {
    const bones = bonesOf(model);
    const parent = bones.find(b => b.id === parentId);
    const size = model.size || [100, 100, 100];
    const c = model.center || [0, 0, 0];
    const bone = parent ?
        makeBone(uniqueBone(bones, 'Bone'), parent.id, parent.tip,
            add(parent.tip, scale(normalize(sub(parent.tip, headOf(parent))), lengthOf(parent) * 0.8)), {joined: true}) :
        makeBone(uniqueBone(bones, 'Bone'), '', [c[0], c[1] - (size[1] / 2), c[2]], c);
    return {model: Object.assign({}, model, {bones: bones.concat(bone)}), id: bone.id};
};

/** Cut a bone into pieces, one after the other. */
const splitBone = (model, id, pieces) => {
    const bones = bonesOf(model);
    const bone = bones.find(b => b.id === id);
    const step = scale(sub(bone.tip, headOf(bone)), 1 / pieces);
    const at = i => add(headOf(bone), scale(step, i));
    let all = [Object.assign({}, bone, {tip: at(1).map(round)})];
    for (let i = 1; i < pieces; i++) {
        all = all.concat(makeBone(uniqueBone(bones.concat(all), bone.name), all[i - 1].id, at(i), at(i + 1), {joined: true}));
    }
    const last = all[pieces - 1].id;
    return Object.assign({}, model, {bones: [].concat(...bones.map(b => {
        if (b.id === id) return all;
        return b.joint.parent === id ? Object.assign({}, b, {joint: Object.assign({}, b.joint, {parent: last})}) : b;
    }))});
};

const dropKeys = (anims, ids) => anims && anims.map(a => {
    if (!ids.some(id => a.keys[id])) return a;
    const keys = Object.assign({}, a.keys);
    ids.forEach(id => delete keys[id]);
    return Object.assign({}, a, {keys});
});

/** Remove bones. What hung from them hangs from what's above now. */
const removeBones = (model, ids) => {
    const bones = bonesOf(model);
    const parentOf = id => {
        const bone = bones.find(b => b.id === id);
        const parent = bone ? bone.joint.parent : '';
        return ids.includes(parent) ? parentOf(parent) : parent;
    };
    const rehang = p => {
        if (!p.joint || !ids.includes(p.joint.parent)) return p;
        const joint = Object.assign({}, p.joint, {parent: parentOf(p.joint.parent)});
        return Object.assign({}, p, {joint}, p.joined ? {joined: false} : null);
    };
    const left = bones.filter(b => !ids.includes(b.id)).map(rehang);
    const parts = model.parts.map(rehang).map(p => {
        if (!p.skin) return p;
        const {skin, ...rest} = p;
        if (!left.length) return rest;
        if (!skin.w) return p;
        const w = Object.assign({}, skin.w);
        ids.forEach(id => delete w[id]);
        return Object.assign({}, p, {skin: Object.assign({}, skin, {w})});
    });
    const next = Object.assign({}, model, {bones: left, parts});
    if (!left.length) delete next.bones;
    if (next.anims) next.anims = dropKeys(next.anims, ids);
    return next;
};

/** Copy bones to the other side of the middle (x = 0). Doing it again updates the copies. */
const mirrorBones = (model, ids) => {
    let bones = bonesOf(model);
    const flip = ([x, y, z]) => [-x, y, z];
    const mirrorRange = r => r && [-r[1], -r[0]];
    const chosen = bones.filter(b => ids.includes(b.id) && Math.abs(b.joint.x) + Math.abs(b.tip[0]) > 0.5);
    const twins = new Map();
    chosen.forEach(b => {
        const twin = twinOf(bones, b);
        twins.set(b.id, twin === b ? `b${animId()}` : twin.id);
    });
    chosen.forEach(b => {
        const named = swapSide(b.name);
        const known = bones.find(x => x.id === twins.get(b.id));
        const up = bones.find(x => x.id === b.joint.parent);
        const parent = twins.get(b.joint.parent) || (up ? twinOf(bones, up).id : '');
        const made = Object.assign({}, b, {id: twins.get(b.id),
            name: known ? known.name : uniqueBone(bones, named === b.name ? `${b.name} mirror` : named),
            role: swapRole(b.role),
            joint: jointAt(parent, flip(headOf(b))),
            tip: flip(b.tip)});
        if (b.limit) made.limit = {x: b.limit.x, y: mirrorRange(b.limit.y), z: mirrorRange(b.limit.z)};
        if (b.reach) {
            const bend = {left: 'right', right: 'left'}[b.reach.bend] || b.reach.bend;
            made.reach = Object.assign({}, b.reach, {bend});
        }
        delete made.of;
        delete made.node;
        bones = known ? bones.map(x => (x === known ? made : x)) : bones.concat(made);
    });
    return Object.assign({}, model, {bones});
};

/** Change a bone, or a part. */
const patchJoint = (model, id, patch) => (bonesOf(model).some(b => b.id === id) ? patchBones(model, {[id]: patch}) :
    Object.assign({}, model, {parts: model.parts.map(p => (p.id === id ? Object.assign({}, p, patch) : p))}));

/** Let a bone (or part) reach, or stop it, with every animation still looking the same. */
const setReach = (model, id, reach) => {
    const next = patchJoint(model, id, {reach});
    const joint = jointsOf(model).find(j => j.id === id);
    if (!!joint.reach === !!reach || !model.anims) return next;
    const chain = chainOf(model, Object.assign({}, joint, {reach: reach || joint.reach})).map(j => j.id);
    next.anims = model.anims.map(a => rebase(a, model, next, reach ? [id] : chain.concat(id)));
    return next;
};

/** How something placed by these numbers sits in the model: p -> m * p + t. */
const placeMatrix = p => ({m: scaled(rotation(p.yaw, p.pitch, p.roll), p.sx / 100, p.sy / 100, p.sz / 100), t: [p.x, p.y, p.z]});

/** Bones that came with an imported part go where the part goes. */
const followParts = (bones, before, after) => {
    const moves = new Map();
    after.forEach(p => {
        const old = before.find(x => x.id === p.id);
        if (!old || !bones.some(b => b.of === p.id)) return;
        const [a, b] = [placeMatrix(old), placeMatrix(p)];
        if (a.m.concat(a.t).every((v, i) => v === b.m.concat(b.t)[i])) return;
        const back = inverse(a.m);
        moves.set(p.id, v => add(apply(b.m, apply(back, sub(v, a.t))), b.t));
    });
    const left = bones.filter(b => !b.of || after.some(p => p.id === b.of));
    if (!moves.size && left.length === bones.length) return bones;
    return left.map(b => {
        const move = moves.get(b.of);
        return move ? Object.assign({}, b, {joint: jointAt(b.joint.parent, move(headOf(b))), tip: move(b.tip).map(round)}) : b;
    });
};

/* ---------- What follows what ---------- */

/** The points of a part, in the model's space. */
const partPoints = (part, model) => pointsOf(part, part.kind === 'mesh' ? part.hull : meshWith(part, model));

/**
 * Attach parts to the bones: a part that's all on one bone follows it, anything bigger bends with the bones.
 * @param {object} model the model
 * @param {string[]} ids the parts
 * @param {number} [soft] how soft it bends, 0 to 100
 * @return {object} the model
 */
const attachParts = (model, ids, soft = 50) => {
    const bones = bonesOf(model);
    if (!bones.length) return model;
    const own = new Set(bones.map(b => b.of).filter(Boolean));
    return Object.assign({}, model, {parts: model.parts.map(p => {
        if (!ids.includes(p.id) || own.has(p.id)) return p;
        const {skin, ...rest} = p;
        const follow = bone => Object.assign(rest, {joint: Object.assign({}, jointOf(p), {parent: bone.id})});
        const points = partPoints(p, model);
        const {index, weight} = autoWeights(points, bones, 0);
        const share = new Map();
        for (let i = 0; i < weight.length; i++) share.set(index[i], (share.get(index[i]) || 0) + weight[i]);
        const total = points.length / 3 || 1;
        const role = p.role || guessRole(p);
        const named = role && bones.find(b => b.role === role);
        const [most, much] = Array.from(share).reduce((a, b) => (b[1] > a[1] ? b : a), [0, 0]);
        if (named && model.parts.length > 2) return follow(named);
        if (much / total > 0.85 || p.kind === 'shape') return follow(bones[most]);
        return Object.assign(rest, {skin: {soft: skin ? skin.soft : soft}});
    })});
};

/** Let a part bend with the bones ('skin'), follow one (its id), or neither (''). */
const bindPart = (model, id, to) => Object.assign({}, model, {parts: model.parts.map(p => {
    if (p.id !== id) return p;
    const {skin, ...rest} = p;
    if (to === 'skin') return Object.assign(rest, {skin: skin || {soft: 50}, joint: Object.assign({}, jointOf(p), {parent: ''})});
    return Object.assign(rest, {joint: Object.assign({}, jointOf(p), {parent: to})});
})});

/* ---------- Ready-made rigs ---------- */

const average = list => [0, 1, 2].map(a => list.reduce((n, p) => n + p[a], 0) / list.length);

/** Find where things are on a model by looking at its points. */
const measureBody = (model, ids) => {
    const points = [];
    const parts = model.parts.filter(p => !p.hidden && (!ids || !ids.length || ids.includes(p.id)));
    parts.forEach(p => {
        const flat = partPoints(p, model);
        for (let i = 0; i < flat.length; i += 3) points.push([flat[i], flat[i + 1], flat[i + 2]]);
    });
    if (!points.length) points.push([-50, -50, -50], [50, 50, 50]);
    const min = [0, 1, 2].map(a => points.reduce((n, p) => Math.min(n, p[a]), Infinity));
    const max = [0, 1, 2].map(a => points.reduce((n, p) => Math.max(n, p[a]), -Infinity));
    const size = sub(max, min);
    /** The middle of the points in a box given in parts of the whole (0 to 1), or a fallback. */
    const middle = (test, fallback) => {
        const found = points.filter(p => test(p.map((v, a) => (v - min[a]) / (size[a] || 1))));
        return found.length ? average(found) : fallback;
    };
    const at = (x, y, z) => [min[0] + (size[0] * x), min[1] + (size[1] * y), min[2] + (size[2] * z)];
    return {min, max, size, middle, at};
};

const person = body => {
    const {size, middle, at, min} = body;
    const cx = middle(([, y]) => y > 0.85, at(0.5, 0.9, 0.5))[0];
    const cz = middle(([, y]) => y > 0.5 && y < 0.8, at(0.5, 0.6, 0.5))[2];
    const up = y => min[1] + (size[1] * y);
    const bones = [];
    const put = (name, role, parent, head, tip, joined) => {
        const b = makeBone(name, parent, head, tip, {role, joined});
        bones.push(b);
        return b.id;
    };
    const hips = put('Hips', 'hips', '', [cx, up(0.5), cz], [cx, up(0.58), cz], false);
    const torso = put('Body', 'torso', hips, [cx, up(0.58), cz], [cx, up(0.82), cz], true);
    put('Head', 'head', torso, [cx, up(0.84), cz], [cx, up(1), cz], false);
    [['Left', 'L', -1], ['Right', 'R', 1]].forEach(([side, s, k]) => {
        const here = x => (k < 0 ? 1 - x : x); // 0.5 in the middle, 1 at this side's outside
        // The furthest points on this side are the hand, whichever way the arms are held
        const wide = middle(([x, y]) => here(x) > 0.96 && y > 0.3 && y < 0.95, [cx + (k * size[0] * 0.48), up(0.45), cz]);
        const shoulder = [cx + (k * size[1] * 0.1), up(0.79), cz];
        const hanging = Math.abs(wide[0] - cx) < size[1] * 0.28;
        const hand = hanging ? [wide[0] - (k * size[1] * 0.02), up(0.42), wide[2]] : wide;
        if (hanging) shoulder[0] = cx + ((wide[0] - cx) * 0.75);
        const along = f => add(shoulder, scale(sub(hand, shoulder), f));
        const arm = put(`${side} arm`, `arm${s}`, torso, shoulder, along(0.45), false);
        const fore = put(`${side} forearm`, `fore${s}`, arm, along(0.45), along(0.85), true);
        put(`${side} hand`, `hand${s}`, fore, along(0.85), hand, true);
        const foot = middle(([x, y]) => here(x) > 0.5 && y < 0.08, [cx + (k * size[1] * 0.07), up(0), cz]);
        const ankle = [foot[0], up(0.05), middle(([x, y]) => here(x) > 0.5 && y > 0.08 && y < 0.2, foot)[2]];
        const hip = [cx + ((foot[0] - cx) * 0.85), up(0.49), cz];
        const knee = add(scale(add(hip, ankle), 0.5), [0, 0, -size[1] * 0.008]);
        const leg = put(`${side} leg`, `leg${s}`, hips, hip, knee, false);
        const shin = put(`${side} shin`, `shin${s}`, leg, knee, ankle, true);
        put(`${side} foot`, `foot${s}`, shin, ankle, [foot[0], up(0.01), ankle[2] - (size[1] * 0.08)], true);
    });
    return bones;
};

const animal = body => {
    const {size, middle, at} = body;
    const bones = [];
    const put = (name, role, parent, head, tip, joined) => {
        const b = makeBone(name, parent, head, tip, {role, joined});
        bones.push(b);
        return b.id;
    };
    const cx = at(0.5, 0, 0)[0];
    const legAt = (right, back) => middle(([x, y, z]) => y < 0.08 && (right ? x > 0.5 : x < 0.5) && (back ? z > 0.5 : z < 0.5),
        at(right ? 0.75 : 0.25, 0, back ? 0.8 : 0.25));
    const top = middle(([,, z]) => z > 0.3 && z < 0.7, at(0.5, 0.6, 0.5))[1];
    const front = legAt(false, false)[2];
    const rear = legAt(false, true)[2];
    const hips = put('Hips', 'hips', '', [cx, top, rear], [cx, top, (front + rear) / 2], false);
    const torso = put('Body', 'torso', hips, [cx, top, (front + rear) / 2], [cx, top, front], true);
    const head = middle(([, y, z]) => z < 0.2 && y > 0.4, at(0.5, 0.85, 0.08));
    const neck = put('Neck', '', torso, [cx, top, front], [cx, (top + head[1]) / 2, (front + head[2]) / 2], true);
    put('Head', 'head', neck, [cx, (top + head[1]) / 2, (front + head[2]) / 2], [cx, head[1], at(0, 0, 0)[2]], true);
    const tail = middle(([, y, z]) => z > 0.95 && y > 0.2, null);
    if (tail && tail[2] - rear > size[2] * 0.08) put('Tail', 'tail', hips, [cx, top, rear + (size[2] * 0.04)], [cx, tail[1], tail[2]], false);
    [['Left', 'L', false], ['Right', 'R', true]].forEach(([side, s, right]) => {
        [['front', '', torso, false], ['back', 'B', hips, true]].forEach(([place, letter, parent, back]) => {
            const foot = legAt(right, back);
            const hip = [foot[0], top - (size[1] * 0.08), foot[2]];
            const knee = [foot[0], (hip[1] + foot[1]) / 2, foot[2]];
            const leg = put(`${side} ${place} leg`, `leg${letter}${s}`, parent, hip, knee, false);
            put(`${side} ${place} shin`, '', leg, knee, foot, true);
        });
    });
    return bones;
};

/** Bones in a row along the longest side: tails, ropes, snakes, hair, flags. */
const chain = (body, pieces = 5) => {
    const long = body.size.indexOf(Math.max(...body.size));
    const c = body.at(0.5, 0.5, 0.5);
    const at = i => {
        const p = c.slice();
        // Standing up it starts at the bottom, lying down at the back
        const f = i / pieces;
        p[long] = long === 2 ? body.max[2] - (body.size[2] * f) : body.min[long] + (body.size[long] * f);
        return p;
    };
    const bones = [];
    for (let i = 0; i < pieces; i++) {
        bones.push(makeBone(`Chain ${i + 1}`, i ? bones[i - 1].id : '', at(i), at(i + 1), {joined: i > 0}));
    }
    return bones;
};

const RIGS = {person: ['Person', person], animal: ['Animal on four legs', animal], chain: ['Chain (tail, rope, snake)', chain]};

/** Animations made before there were bones: what moved the arm now moves the arm's bone, and that takes the rest along. */
const handOver = (anim, parts, bones) => {
    const keys = Object.assign({}, anim.keys);
    bones.forEach(b => {
        const part = b.role && parts.find(p => keys[p.id] && (p.role || guessRole(p)) === b.role);
        if (!part) return;
        keys[b.id] = keys[part.id];
        delete keys[part.id];
    });
    return Object.assign({}, anim, {keys});
};

/** Put a ready-made rig in a model (or in the picked parts), sized to fit, and attach the parts to it. */
const addRig = (model, kind, ids, more) => {
    const made = RIGS[kind][1](measureBody(model, ids), more);
    const before = bonesOf(model);
    made.forEach(b => {
        b.name = uniqueBone(before, b.name);
    });
    const next = Object.assign({}, model, {bones: before.concat(made)});
    const free = model.parts.filter(p => (ids && ids.length ? ids.includes(p.id) : !p.skin &&
        !before.some(b => p.joint && p.joint.parent === b.id))).map(p => p.id);
    if (model.anims) next.anims = model.anims.map(a => handOver(a, model.parts.filter(p => free.includes(p.id)), made));
    return {model: attachParts(next, free), ids: made.map(b => b.id)};
};

/** What an imported bone is, from its name in whatever program it's from. */
const roleOfBone = (name, x, names) => {
    const n = name.replace(/^.*:/, '').replace(/^(mixamorig\d*|ref[_ ]?bip\d*|bip\d*|b_+|b +|def|org|valvebiped)[_\- .]*/i, '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .toLowerCase();
    if (/finger|thumb|index|middle|ring|pinky|toe|twist|roll|shoulder|clavicle|collar|\bik\b|pole|target|end$|nub$|eye|jaw|hair|point|weapon|ribbon|skirt|cape|prop|acc(_|\b)|hat\b|bag|armature|root$|^scene/.test(n)) return '';
    let side = x <= 0 ? 'L' : 'R';
    if (/left|(^|[^a-z])l([^a-z]|$)/.test(n)) side = 'L';
    else if (/right|(^|[^a-z])r([^a-z]|$)/.test(n)) side = 'R';
    if (/fore[ _]?arm|lower[ _]?arm|elbow/.test(n)) return `fore${side}`;
    if (/hand|wrist/.test(n)) return `hand${side}`;
    if (/arm/.test(n)) return `arm${side}`;
    if (/low(er)?[ _]?leg|shin|calf|knee/.test(n)) return `shin${side}`;
    if (/foot|ankle/.test(n)) return `foot${side}`;
    if (/up(per)?[ _]?leg|thigh/.test(n)) return `leg${side}`;
    // Where the thigh is an "up leg", the "leg" is the shin
    if (/leg/.test(n)) return `${names.some(o => /up(per)?[ _]?leg|thigh/i.test(o)) ? 'shin' : 'leg'}${side}`;
    if (/hip|pelvis/.test(n)) return 'hips';
    if (/spine|chest|torso|body/.test(n)) return 'torso';
    if (/^head/.test(n)) return 'head';
    return /tail/.test(n) ? 'tail' : '';
};

/** Give imported bones their roles: the first of every kind, from the top down. */
const giveRoles = bones => {
    const taken = new Set();
    const names = bones.map(b => b.name);
    return bones.map(b => {
        const role = roleOfBone(b.name, b.joint.x, names);
        if (!role || taken.has(role)) return Object.assign({}, b, {role: ''});
        taken.add(role);
        return Object.assign({}, b, {role});
    });
};

export {
    RIGS,
    addBone,
    addRig,
    attachParts,
    below,
    bindPart,
    bonesOf,
    followParts,
    giveRoles,
    headOf,
    lengthOf,
    makeBone,
    mirrorBones,
    moveBone,
    partPoints,
    patchBones,
    patchJoint,
    placeMatrix,
    removeBones,
    setReach,
    splitBone,
    swapSide,
    turnBone,
    twinOf
};

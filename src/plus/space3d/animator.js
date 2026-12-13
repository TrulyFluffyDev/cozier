/**
 * Plays a model's animations while the project runs. What plays is kept per object (and per clone) in its runtime
 * state: `rt.anim` is the main one, `rt.over` plays once on top of it, `rt.bend` holds parts turned by blocks and
 * `rt.auto` picks standing / walking / running / jumping by itself. No three.js here: blocks use this file.
 */
import {add, apply, mul, rotation, scaled} from './math';
import {REST, findAnim, findJoint, mixPoses, movesOf, sample} from './rig';
import {getSpace, objectTargets, rt} from './state';
import {frameTime} from './physics';
import {install as installFlat} from './flat-play';
import {install as installInWorld} from './in-world';

const WHEN_DONE = 'cozier3dAnim_whenDone';
let runtimeRef = null;
const BLEND = 0.14; // seconds to glide from one animation into the next

const modelOf = target => {
    const o = target && target.cozier3d;
    return o && o.shape !== 'sprite' && o.model && o.model.parts ? o.model : null;
};

/** Where an animation is after some time, going round when it loops. */
const timeIn = (anim, t) => {
    if (!anim.loop) return Math.min(t, anim.len);
    return ((t % anim.len) + anim.len) % anim.len;
};

const layerPose = (model, layer, extra) => {
    const anim = findAnim(model, layer.name);
    if (!anim) return null;
    return sample(anim, timeIn(anim, layer.t + (extra * layer.speed)));
};

/**
 * The pose of an object right now, or null when nothing plays.
 * @param {RenderedTarget} target the object
 * @param {number} extra seconds since the last project frame
 * @return {?object} {partId: {r, p, s}}
 */
const poseOf = (target, later = 0) => {
    const r = target.cozier3dRt;
    const extra = r && r.stop > 0 ? 0 : later; // a hit stop holds the pose
    const model = modelOf(target);
    if (!r || !model || !(r.anim || r.over || r.bend || r.fade)) return null;
    let pose = (r.anim && layerPose(model, r.anim, extra)) || {};
    if (r.fade) pose = mixPoses(r.fade.pose, pose, Math.min(1, (r.fade.t + extra) / BLEND));
    if (r.over) {
        const top = layerPose(model, r.over, extra);
        const anim = findAnim(model, r.over.name);
        if (top && anim) {
            const t = r.over.t + (extra * r.over.speed);
            // Eases in and out of what plays below it
            const k = Math.min(1, t / 0.06, anim.loop ? 1 : Math.max(0, (anim.len - t) / 0.08));
            pose = Object.assign({}, pose);
            const below = {};
            Object.keys(top).forEach(id => {
                below[id] = pose[id] || REST;
            });
            Object.assign(pose, mixPoses(below, top, Math.max(0, k)));
        }
    }
    if (r.bend) {
        pose = Object.assign({}, pose);
        Object.keys(r.bend).forEach(id => {
            const under = pose[id] || REST;
            pose[id] = {r: under.r.map((v, i) => v + r.bend[id][i]), p: under.p, s: under.s};
        });
    }
    return pose;
};

/**
 * The expressions the playing animations ask for now (their expression keys), over what blocks picked.
 * @param {RenderedTarget} target the object
 * @return {?object} {set name: item index}, or null for the model's own
 */
const facesOf = target => {
    const r = target.cozier3dRt;
    const model = modelOf(target);
    if (!r || !model) return null;
    let out = r.faces || null;
    [r.anim, r.over].forEach(layer => {
        const anim = layer && findAnim(model, layer.name);
        if (!anim || !anim.faces || !anim.faces.length) return;
        const t = timeIn(anim, layer.t);
        anim.faces.forEach(k => {
            if (k.t <= t + 1e-6) out = Object.assign({}, out, {[k.set]: k.item});
        });
    });
    return out;
};

/* ---------- Playing ---------- */

const play = (target, name, {once = false, speed} = {}) => {
    const model = modelOf(target);
    const anim = findAnim(model, name);
    const r = rt(target);
    if (!anim) return null;
    if (r.anim && r.anim.name === anim.name && !once) return r.anim;
    const before = poseOf(target) || {};
    r.fade = {pose: before, t: 0};
    if (r.anim && r.anim.done) r.anim.done();
    r.anim = {name: anim.name, t: 0, speed: typeof speed === 'number' ? speed : r.animSpeed || 1};
    return r.anim;
};

const playOnTop = (target, name) => {
    const anim = findAnim(modelOf(target), name);
    if (!anim) return null;
    const r = rt(target);
    if (r.over && r.over.done) r.over.done();
    r.over = {name: anim.name, t: 0, speed: r.animSpeed || 1};
    return r.over;
};

const stop = target => {
    const r = rt(target);
    const before = poseOf(target);
    [r.anim, r.over].forEach(layer => layer && layer.done && layer.done());
    r.anim = null;
    r.over = null;
    r.bend = null;
    r.auto = null;
    r.fade = before ? {pose: before, t: 0} : null;
};

const isPlayingAnim = (target, name) => {
    const r = target.cozier3dRt;
    if (!r) return false;
    const wanted = String(name).toLowerCase();
    return [r.anim, r.over].some(layer => layer && !layer.ended && layer.name.toLowerCase() === wanted);
};

/** Standing, walking, running or in the air: whatever fits how the object moves. */
const pickByMovement = target => {
    const r = rt(target);
    const o = target.cozier3d;
    const auto = r.auto;
    const dt = frameTime();
    const from = auto.at || [o.x, o.y, o.z];
    auto.at = [o.x, o.y, o.z];
    const moved = Math.hypot(o.x - from[0], o.z - from[2]) / dt / 30;
    auto.speed = auto.speed === undefined ? moved : auto.speed + ((moved - auto.speed) * 0.4);
    const inAir = o.body === 'character' || o.body === 'dynamic' ? !r.grounded && r.air > 0.12 : false;
    let name = auto.idle;
    if (inAir) name = auto.air;
    else if (auto.speed > auto.runAt) name = auto.run;
    else if (auto.speed > 0.6) name = auto.walk;
    if (name) play(target, name);
};

/**
 * Where a part of an animated object is in the world.
 * @param {RenderedTarget} target the object
 * @param {string} partName name (or role) of the part
 * @return {?{m: number[], t: number[]}} how it's turned, and the place of its middle
 */
const partPlace = (target, partName) => {
    const model = modelOf(target);
    const o = target.cozier3d;
    if (!model) return null;
    const part = findJoint(model, partName);
    if (!part) return null;
    const move = movesOf(model, poseOf(target) || {}).get(part.id);
    const turn = rotation(o.yaw, o.pitch, o.roll);
    const c = model.center || [0, 0, 0];
    // The middle of a part, or of a bone
    const at = part.tip ? ['x', 'y', 'z'].map((a, i) => (part.joint[a] + part.tip[i]) / 2) : [part.x, part.y, part.z];
    const middle = add(apply(move.m, at), move.t);
    const size = scaled(turn, o.sx / 100, o.sy / 100, o.sz / 100);
    return {m: mul(turn, move.m), t: add(apply(size, middle.map((v, i) => v - c[i])), [o.x, o.y, o.z])};
};

/** Put an object at a place, moved by some units in that place's own directions. */
const placeAt = (o, {m, t}, [right, up, ahead]) => {
    const at = add(t, apply(m, [right, up, -ahead]));
    const deg = v => v * 180 / Math.PI;
    Object.assign(o, {x: at[0],
        y: at[1],
        z: at[2],
        pitch: deg(Math.asin(Math.max(-1, Math.min(1, -m[5])))),
        yaw: -deg(Math.atan2(m[2], m[8])),
        roll: -deg(Math.atan2(m[3], m[4]))});
};

const followHolders = runtime => {
    objectTargets(runtime).forEach(t => {
        const hold = t.cozier3dRt && t.cozier3dRt.hold;
        if (!hold) return;
        if (!runtime.targets.includes(hold.target)) {
            t.cozier3dRt.hold = null;
            return;
        }
        const world = partPlace(hold.target, hold.part);
        if (world) placeAt(t.cozier3d, world, hold.offset);
    });
};

const advance = (target, dt) => {
    const r = target.cozier3dRt;
    if (!r) return;
    if (r.auto) pickByMovement(target);
    if (r.stop > 0) {
        r.stop -= dt;
        return;
    }
    const model = modelOf(target);
    [r.anim, r.over].forEach(layer => {
        if (!layer) return;
        layer.t += dt * layer.speed;
        const anim = findAnim(model, layer.name);
        if (!anim || (layer.t >= anim.len && (!anim.loop || layer === r.over))) {
            if (!layer.ended) runtimeRef.startHats(WHEN_DONE, {ANIM: layer.name}, target);
            layer.ended = true;
            if (layer.done) {
                const done = layer.done;
                layer.done = null;
                done();
            }
        }
    });
    if (r.over && r.over.ended) r.over = null;
    if (r.fade) {
        r.fade.t += dt;
        if (r.fade.t >= BLEND) r.fade = null;
    }
};

const install = runtime => {
    runtimeRef = runtime;
    installFlat(runtime);
    installInWorld(runtime);
    runtime.on('BEFORE_EXECUTE', () => {
        if (getSpace() !== '3d') return;
        const dt = frameTime();
        const now = performance.now();
        objectTargets(runtime).forEach(t => {
            advance(t, dt);
            if (t.cozier3dRt) t.cozier3dRt.animAt = now;
        });
    });
    runtime.on('AFTER_EXECUTE', () => {
        if (getSpace() === '3d') followHolders(runtime);
    });
    runtime.on('PROJECT_STOP_ALL', () => {
        objectTargets(runtime).forEach(t => {
            const r = t.cozier3dRt;
            if (!r) return;
            stop(t);
            r.fade = null;
            Object.assign(r, {hold: null, onCam: null, lookUp: 0, looking: false});
        });
    });
};

export {facesOf, install, isPlayingAnim, modelOf, partPlace, placeAt, play, playOnTop, poseOf, stop};

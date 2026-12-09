/**
 * Small, predictable 3D physics for Cozier's 3D space.
 *
 * Bodies are boxes aligned to the world (turned with the object's direction, tilt and roll are
 * ignored), which keeps games like platformers, top-down shooters and obbies stable and easy to
 * reason about. Units: 100 = one default cube. Gravity 100% pulls at 1800 units/s².
 *
 * - solid: never moves by itself, blocks others (ground, walls, crates)
 * - dynamic: falls, bounces, slides, gets pushed by blocks
 * - character: falls and collides, moved by "move" blocks (players, enemies)
 * - zone: detects touches but blocks nothing (pickups, checkpoints, extraction zones)
 * - none: no physics at all
 */
import {getSpace, getWorld, isPlaying, objectTargets, rt} from './state';

const BASE_GRAVITY = 1800;
const SOLID = new Set(['solid', 'dynamic', 'character']);
const MOVING = new Set(['dynamic', 'character']);

let lastTime = 0;
let lastDt = 1 / 30;
let running = false;

const rad = d => d * Math.PI / 180;

const half = o => {
    // A model's box is its measured size; a plain shape is one cube (100) per 100%
    const base = o.model && o.model.parts && o.model.parts.length && o.model.size ? o.model.size : null;
    const hx = Math.abs(o.sx) / 2 * (base ? base[0] / 100 : 1);
    const hy = !base && o.shape === 'plane' ? 1 : Math.abs(o.sy) / 2 * (base ? base[1] / 100 : 1);
    const hz = Math.abs(o.sz) / 2 * (base ? base[2] / 100 : 1);
    const a = rad(o.yaw);
    const c = Math.abs(Math.cos(a));
    const s = Math.abs(Math.sin(a));
    return [(c * hx) + (s * hz), hy, (s * hx) + (c * hz)];
};

const bounds = o => {
    const h = half(o);
    return {min: [o.x - h[0], o.y - h[1], o.z - h[2]], max: [o.x + h[0], o.y + h[1], o.z + h[2]]};
};

const overlap = (a, b, margin = 0) =>
    a.min[0] < b.max[0] + margin && a.max[0] > b.min[0] - margin &&
    a.min[1] < b.max[1] + margin && a.max[1] > b.min[1] - margin &&
    a.min[2] < b.max[2] + margin && a.max[2] > b.min[2] - margin;

const isSolid = t => t.visible && SOLID.has(t.cozier3d.body);

const AXES = ['x', 'y', 'z'];

/**
 * Top of an object at a point: ramps (wedges) slope up towards their front, everything else is flat.
 * @param {object} o object data
 * @param {number} x world x
 * @param {number} z world z
 * @return {number} top y
 */
const topAt = (o, x, z) => {
    const b = bounds(o);
    if (o.shape !== 'wedge' || (o.model && o.model.parts && o.model.parts.length)) return b.max[1];
    const a = rad(o.yaw);
    // local z along the ramp (front = -z)
    const lz = (-(x - o.x) * Math.sin(a)) + ((z - o.z) * Math.cos(a));
    const hz = Math.abs(o.sz) / 2 || 1;
    const k = Math.max(0, Math.min(1, (hz - lz) / (2 * hz)));
    return b.min[1] + (Math.abs(o.sy) * k);
};

const STEP_UP = 28;

const moveAxis = (target, axis, d, others) => {
    const o = target.cozier3d;
    const key = AXES[axis];
    const steps = Math.max(1, Math.ceil(Math.abs(d) / 20));
    const step = d / steps;
    const character = o.body === 'character';
    let landed = null;
    for (let i = 0; i < steps; i++) {
        o[key] += step;
        for (const other of others) {
            const b = bounds(o);
            const ob = bounds(other.cozier3d);
            if (!overlap(b, ob)) continue;
            const h = half(o);
            const bottom = o.y - h[1];
            const top = topAt(other.cozier3d, o.x, o.z);
            if (bottom >= top - 0.01) continue; // above a ramp's surface
            if (axis === 1 && step < 0 && top < ob.max[1] + 0.01 && bottom > top - Math.abs(step) - 25) {
                o.y = top + h[1] + 0.01; // land on the surface (ramps included)
                landed = {target: other, dir: -1};
                continue;
            }
            if (axis !== 1 && character && top - bottom <= STEP_UP + (other.cozier3d.shape === 'wedge' ? 60 : 0)) {
                o.y = top + h[1] + 0.01; // walk up steps and ramps
                landed = landed || {target: other, dir: -1};
                continue;
            }
            o[key] = step > 0 ? ob.min[axis] - h[axis] - 0.01 : ob.max[axis] + h[axis] + 0.01;
            return {target: other, dir: Math.sign(step)};
        }
    }
    return landed && axis === 1 ? landed : null;
};

/**
 * Move an object, sliding along anything solid if it is a character or dynamic body.
 * @param {RenderedTarget} target object
 * @param {number} dx x change
 * @param {number} dy y change
 * @param {number} dz z change
 * @param {Runtime} runtime the runtime
 * @return {{x: ?object, y: ?object, z: ?object}} what was hit on each axis
 */
const move = (target, dx, dy, dz, runtime) => {
    const o = target.cozier3d;
    if (!o) return {};
    if (!MOVING.has(o.body) || !target.visible) {
        o.x += dx;
        o.y += dy;
        o.z += dz;
        return {};
    }
    const others = objectTargets(runtime).filter(t => t !== target && isSolid(t));
    const hit = {
        y: dy ? moveAxis(target, 1, dy, others) : null,
        x: dx ? moveAxis(target, 0, dx, others) : null,
        z: dz ? moveAxis(target, 2, dz, others) : null
    };
    if (hit.y && hit.y.dir < 0) rt(target).grounded = true;
    return hit;
};

/** How many 30fps frames the last step took (so speeds feel the same at any frame rate). */
const frameScale = () => lastDt * 30;

const step = runtime => {
    const now = performance.now();
    lastDt = lastTime ? Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000)) : 1 / 30;
    lastTime = now;
    if (getSpace() !== '3d') return;
    const objects = objectTargets(runtime);
    const active = running || isPlaying();
    if (active) {
        const g = BASE_GRAVITY * getWorld().gravity / 100;
        const dt = lastDt;
        objects.forEach(t => {
            const o = t.cozier3d;
            if (!MOVING.has(o.body) || !t.visible) return;
            const r = rt(t);
            r.vy -= g * dt;
            r.grounded = false;
            const hit = move(t, r.vx * dt, r.vy * dt, r.vz * dt, runtime);
            const bounce = Math.max(0, Math.min(100, o.bounce)) / 100;
            if (hit.y) r.vy = (Math.abs(r.vy) > 200 ? -r.vy * bounce : 0);
            if (hit.x) r.vx = -r.vx * bounce;
            if (hit.z) r.vz = -r.vz * bounce;
            if (r.grounded) {
                const f = Math.max(0, 1 - (Math.max(0, o.friction) / 100 * 10 * dt));
                r.vx *= f;
                r.vz *= f;
            } else {
                r.vx *= 1 - (0.2 * dt);
                r.vz *= 1 - (0.2 * dt);
            }
        });
    }
    // Contacts (also while editing, so "touching?" works when clicking blocks)
    const boxes = objects.filter(t => t.visible && t.cozier3d.body !== 'none')
        .map(t => ({t, b: bounds(t.cozier3d)}));
    boxes.forEach(({t}) => rt(t).touching.clear());
    for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
            if (overlap(boxes[i].b, boxes[j].b, 1.5)) {
                rt(boxes[i].t).touching.add(boxes[j].t);
                rt(boxes[j].t).touching.add(boxes[i].t);
            }
        }
    }
};

const touching = (target, name) => {
    if (!target.cozier3d) return false;
    const set = rt(target).touching;
    if (name === '_any_') return set.size > 0;
    for (const other of set) {
        if (other.sprite.name === name) return true;
    }
    return false;
};

/**
 * Cast a ray and return the nearest object it hits.
 * @param {Runtime} runtime the runtime
 * @param {number[]} from start point
 * @param {number[]} dir unit direction
 * @param {number} maxDist how far to look
 * @param {?RenderedTarget} skip target to ignore
 * @return {?{target: RenderedTarget, distance: number}} hit
 */
const raycast = (runtime, from, dir, maxDist, skip) => {
    let best = null;
    objectTargets(runtime).forEach(t => {
        if (t === skip || !t.visible || t.cozier3d.body === 'zone') return;
        const b = bounds(t.cozier3d);
        let tmin = 0;
        let tmax = maxDist;
        for (let a = 0; a < 3; a++) {
            if (Math.abs(dir[a]) < 1e-9) {
                if (from[a] < b.min[a] || from[a] > b.max[a]) return;
            } else {
                let t1 = (b.min[a] - from[a]) / dir[a];
                let t2 = (b.max[a] - from[a]) / dir[a];
                if (t1 > t2) [t1, t2] = [t2, t1];
                tmin = Math.max(tmin, t1);
                tmax = Math.min(tmax, t2);
                if (tmin > tmax) return;
            }
        }
        if (!best || tmin < best.distance) best = {target: t, distance: tmin};
    });
    return best;
};

/** Forward unit vector for a direction (yaw) and tilt (pitch), in degrees. */
const forward = (yaw, pitch = 0) => {
    const y = rad(yaw);
    const p = rad(pitch);
    return [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
};

const install = runtime => {
    runtime.on('BEFORE_EXECUTE', () => step(runtime));
    runtime.on('PROJECT_RUN_START', () => {
        running = true;
    });
    runtime.on('PROJECT_RUN_STOP', () => {
        running = false;
    });
    runtime.on('PROJECT_STOP_ALL', () => {
        objectTargets(runtime).forEach(t => {
            const r = rt(t);
            r.vx = 0;
            r.vy = 0;
            r.vz = 0;
            r.label = null;
            r.bar = null;
        });
    });
};

export {
    install,
    move,
    touching,
    raycast,
    forward,
    frameScale,
    bounds
};

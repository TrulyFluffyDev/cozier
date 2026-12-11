/**
 * 3D physics for Cozier's 3D space.
 *
 * Collisions use each object's real shape (see collide.js) and every movement is swept, so nothing
 * passes through walls or stops short of them. Time moves in fixed steps tied to the project's frame
 * rate: the same project always plays out the same way, on any computer.
 *
 * It runs after the scripts of each frame and only while the game plays, so building a scene never
 * moves anything by itself. Units: 100 = one default cube. Gravity 100% pulls at 1800 units/s².
 *
 * - solid: never moves by itself, blocks others, carries what stands on it
 * - dynamic: falls, bounces, slides, gets pushed
 * - character: falls, walks up steps and slopes, stays upright; moved by blocks
 * - zone: detects touches but blocks nothing (pickups, checkpoints)
 * - none: just there to look at
 */
import {getSpace, getWorld, isPlaying, objectTargets, rt} from './state';
import {POINT, SKIN, colliderOf, hitboxCollider, separate, sweep, touches} from './collide';
import {cross, dot, rad} from './math';

const BASE_GRAVITY = 1800;
const MAX_SPEED = 12000;
const SOLID = new Set(['solid', 'dynamic', 'character']);
const MOVING = new Set(['dynamic', 'character']);
const STEP_HEIGHT = 25;
const MAX_SLOPE = 50;
const JUMP_GRACE = 0.1; // seconds: jumping just after leaving a ledge, or just before landing, still works
const TOUCH_MARGIN = 0.1;

let runtimeRef = null;

/** Seconds one frame of the project lasts. */
const frameTime = () => {
    const fps = runtimeRef && runtimeRef.frameLoop ? runtimeRef.frameLoop.framerate : 30;
    return 1 / (fps || 60);
};

/** How many 30fps frames one frame lasts (so speeds feel the same at any frame rate). */
const frameScale = () => frameTime() * 30;

/* ---------- Colliders (cached until the object's shape, size or turn changes) ---------- */

const collider = target => {
    const o = target.cozier3d;
    const r = rt(target);
    const k = r.colKey;
    if (k && k.yaw === o.yaw && k.pitch === o.pitch && k.roll === o.roll && k.sx === o.sx && k.sy === o.sy &&
        k.sz === o.sz && k.shape === o.shape && k.body === o.body && k.model === o.model &&
        k.rev === (o.model ? o.model.rev : 0) && k.hitbox === o.hitbox && k.flat === o.flatSize &&
        k.face === o.face) return r.col;
    r.colKey = {yaw: o.yaw,
        pitch: o.pitch,
        roll: o.roll,
        sx: o.sx,
        sy: o.sy,
        sz: o.sz,
        shape: o.shape,
        body: o.body,
        model: o.model,
        rev: o.model ? o.model.rev : 0,
        flat: o.flatSize,
        face: o.face,
        hitbox: o.hitbox}; // hitboxes are replaced, never changed in place
    r.col = colliderOf(o);
    return r.col;
};

const isSolid = t => t.visible && SOLID.has(t.cozier3d.body);
const isMover = t => t.visible && MOVING.has(t.cozier3d.body);

const from = (p, other) => [p[0] - other.cozier3d.x, p[1] - other.cozier3d.y, p[2] - other.cozier3d.z];
const posOf = o => [o.x, o.y, o.z];
const place = (o, p) => {
    o.x = p[0];
    o.y = p[1];
    o.z = p[2];
};

let frameSolids = null; // while simulating, the list of solid things is made once

/** Only the things close enough to matter for a movement of up to `reach`. */
const closeTo = (target, p, others, reach) => {
    const col = collider(target);
    const x0 = p[0] + col.min[0] - reach;
    const x1 = p[0] + col.max[0] + reach;
    const y0 = p[1] + col.min[1] - reach;
    const y1 = p[1] + col.max[1] + reach;
    const z0 = p[2] + col.min[2] - reach;
    const z1 = p[2] + col.max[2] + reach;
    const list = [];
    for (let i = 0; i < others.length; i++) {
        const t = others[i];
        const o = t.cozier3d;
        // Nothing turns or changes shape while a frame is simulated, so its collider is already fresh
        const c = frameSolids ? t.cozier3dRt.col : collider(t);
        if (x0 > o.x + c.max[0] || x1 < o.x + c.min[0] || z0 > o.z + c.max[2] || z1 < o.z + c.min[2] ||
            y0 > o.y + c.max[1] || y1 < o.y + c.min[1] || t === target) continue;
        list.push(t);
    }
    return list;
};

/** First thing in the way of a collider moving from p by delta. */
const cast = (col, p, delta, others) => {
    let best = null;
    for (const other of others) {
        const hit = sweep(col, collider(other), from(p, other), delta);
        if (hit && (!best || hit.t < best.t)) {
            best = hit;
            best.target = other;
        }
    }
    return best;
};

/** Push a collider out of anything it overlaps. Returns whether it had to. */
const unstickFrom = (col, p, others) => {
    for (let i = 0; i < 8; i++) {
        let worst = null;
        for (const other of others) {
            const e = separate(col, collider(other), from(p, other));
            if (e && (!worst || e.depth > worst.depth)) worst = e;
        }
        if (!worst) return i > 0;
        for (let a = 0; a < 3; a++) p[a] += worst.n[a] * (worst.depth + SKIN);
    }
    return true;
};

const slopeCos = o => Math.cos(rad(typeof o.maxSlope === 'number' ? o.maxSlope : MAX_SLOPE));
const stepHeight = o => (typeof o.stepHeight === 'number' ? o.stepHeight : STEP_HEIGHT);

/**
 * A rounded body resting on the edge of a floor has a slanted contact, but it is standing on that
 * floor: look at the surface just inside the edge.
 */
const onEdgeOfFloor = (hit, cos) => {
    if (hit.n[1] < 0.02 || !hit.p) return false;
    const flat = Math.hypot(hit.n[0], hit.n[2]);
    if (flat < 1e-6) return true;
    const o = hit.target.cozier3d;
    const at = [
        hit.p[0] + o.x - (hit.n[0] / flat * 0.5),
        hit.p[1] + o.y + 1.5,
        hit.p[2] + o.z - (hit.n[2] / flat * 0.5)
    ];
    const below = sweep(POINT, collider(hit.target), from(at, hit.target), [0, -3, 0]);
    return !!below && below.n[1] >= cos;
};

const isFloor = (hit, o) => {
    const cos = o.body === 'character' ? slopeCos(o) : 0.35;
    return hit.n[1] >= cos || (o.body === 'character' && onEdgeOfFloor(hit, cos));
};

const solids = runtime => frameSolids || objectTargets(runtime).filter(isSolid);
const zonesFor = (target, runtime) => objectTargets(runtime).filter(t =>
    t !== target && t.visible && t.cozier3d.body === 'zone');

/** Climb a step that is low enough: up, forward, and back down onto it. */
const climb = (col, p, rem, others, o) => {
    const high = stepHeight(o);
    const go = [rem[0], 0, rem[2]];
    const len = Math.hypot(go[0], go[2]);
    if (high <= 0 || len < 1e-6) return null;
    const up = cast(col, p, [0, high, 0], others);
    const rise = up ? high * up.t : high;
    if (rise < 0.01) return null;
    const q = [p[0], p[1] + rise, p[2]];
    const ahead = cast(col, q, go, others);
    const k = ahead ? ahead.t : 1;
    if (k * len < 1e-4) return null;
    q[0] += go[0] * k;
    q[2] += go[2] * k;
    const down = cast(col, q, [0, -(rise + 0.01), 0], others);
    if (!down || !isFloor(down, o)) return null;
    // A rounded body could inch up a tall edge bit by bit: the edge itself has to be low enough
    if (down.p && down.p[1] + down.target.cozier3d.y > p[1] + col.min[1] + high + 0.05) return null;
    q[1] -= (rise + 0.01) * down.t;
    if (q[1] < p[1] - 0.01) return null;
    return {p: q, rem: [go[0] * (1 - k), 0, go[2] * (1 - k)], hit: down};
};

/** Push a loose body out of the way. Returns whether it moved. */
const shove = (mover, push, amount, others, depth) => {
    const b = mover.cozier3d;
    const was = posOf(b);
    // eslint-disable-next-line no-use-before-define
    slide(mover, [push[0] * amount, 0, push[2] * amount], others.filter(t => t !== mover), depth + 1);
    rt(mover).awake = 1;
    return ((b.x - was[0]) * push[0]) + ((b.z - was[2]) * push[2]) > 1e-4;
};

/** Whether a movement goes into any of some surfaces. */
const intoAny = (planes, v) => planes.some(n => dot(v, n) < -1e-6);

/**
 * Move a body and slide along whatever is in the way.
 * @param {RenderedTarget} target the body
 * @param {number[]} delta movement
 * @param {RenderedTarget[]} all what can block it
 * @param {number} depth how many bodies deep a push has gone
 * @return {Array<{target: object, n: number[], floor: boolean, t: number}>} what it ran into
 */
const slide = (target, delta, all, depth = 0) => {
    const o = target.cozier3d;
    const col = collider(target);
    const p = posOf(o);
    const others = closeTo(target, p, all, (2 * Math.hypot(delta[0], delta[1], delta[2])) + stepHeight(o) + 2);
    const character = o.body === 'character';
    const planes = [];
    const hits = [];
    let rem = delta.slice();
    let done = 0;

    const tryClimb = () => {
        const over = climb(col, p, rem, others, o);
        if (!over) return false;
        for (let a = 0; a < 3; a++) p[a] = over.p[a];
        rem = over.rem;
        hits.push({target: over.hit.target, n: over.hit.n, floor: true, t: done});
        planes.length = 0;
        return true;
    };

    for (let i = 0; i < 10; i++) {
        if (dot(rem, rem) < 1e-14) break;
        const hit = cast(col, p, rem, others);
        if (!hit) {
            for (let a = 0; a < 3; a++) p[a] += rem[a];
            break;
        }
        for (let a = 0; a < 3; a++) {
            p[a] += rem[a] * hit.t;
            rem[a] *= 1 - hit.t;
        }
        done += (1 - done) * hit.t;
        const floor = isFloor(hit, o);
        const flat = Math.hypot(hit.n[0], hit.n[2]);
        const walking = Math.hypot(rem[0], rem[2]);
        let n = hit.n;

        if (character && floor && rem[1] <= 1e-9) {
            hits.push({target: hit.target, n: hit.n, floor, t: done});
            if (walking < 1e-9) break;
            if (n[1] >= slopeCos(o)) {
                // Walking follows the slope without losing speed
                rem[1] = -((n[0] * rem[0]) + (n[2] * rem[2])) / n[1];
                planes.length = 0;
                planes.push(n);
                continue;
            }
            // Standing on an edge: walk away freely, or climb over it
            rem[1] = 0;
            if ((n[0] * rem[0]) + (n[2] * rem[2]) >= -1e-9) continue;
            if (tryClimb()) continue;
            n = [n[0] / flat, 0, n[2] / flat];
        } else {
            const slope = character && n[1] > 0.02 && n[1] < slopeCos(o);
            if (character && flat > 0.5 && rt(target).grounded && rem[1] < 0.9 * walking && tryClimb()) continue;
            hits.push({target: hit.target, n: hit.n, floor, t: done});
            if (flat > 0.5 && depth < 3 && hit.target.cozier3d.body === 'dynamic') {
                const push = [-n[0] / flat, 0, -n[2] / flat];
                const amount = (rem[0] * push[0]) + (rem[2] * push[2]);
                if (amount > 1e-5 && shove(hit.target, push, amount, all, depth)) continue;
            }
            // Walking into something too steep to climb: it's a wall, don't ride up it
            if (slope && rem[1] > -1e-9) n = [n[0] / flat, 0, n[2] / flat];
        }

        const into = dot(rem, n);
        if (into < 0) rem = [rem[0] - (n[0] * into), rem[1] - (n[1] * into), rem[2] - (n[2] * into)];
        // Corners: go along the crease, or stop
        for (const other of planes) {
            if (dot(rem, other) >= -1e-9) continue;
            const along = cross(n, other);
            const l = dot(along, along);
            const k = l > 1e-9 ? dot(rem, along) / l : 0;
            rem = [along[0] * k, along[1] * k, along[2] * k];
            if (intoAny(planes, rem)) rem = [0, 0, 0];
        }
        planes.push(n);
    }
    place(o, p);
    return hits;
};

/** Things a fast mover passed through on its way count as touched. */
const crossed = (target, start, others) => {
    const o = target.cozier3d;
    const delta = [o.x - start[0], o.y - start[1], o.z - start[2]];
    if (dot(delta, delta) < 4) return;
    const col = collider(target);
    others.forEach(t => {
        if (sweep(col, collider(t), from(start, t), delta)) {
            rt(target).met.add(t);
            rt(t).met.add(target);
        }
    });
};

const note = (target, hits) => {
    const r = rt(target);
    hits.forEach(h => {
        r.met.add(h.target);
        rt(h.target).met.add(target);
        if (h.floor) r.bumpNow.floor = true;
        else if (h.n[1] < -0.5) r.bumpNow.ceiling = true;
        else r.bumpNow.wall = true;
        r.normal = h.n;
    });
};

/**
 * Move an object for a script. Characters and dynamic bodies slide along solid things;
 * everything else goes exactly where it is told.
 * @param {RenderedTarget} target object
 * @param {number} dx x change
 * @param {number} dy y change
 * @param {number} dz z change
 * @param {Runtime} runtime the runtime
 */
const move = (target, dx, dy, dz, runtime) => {
    const o = target.cozier3d;
    if (!o || !(dx || dy || dz)) return;
    const start = posOf(o);
    if (!isMover(target)) {
        place(o, [o.x + dx, o.y + dy, o.z + dz]);
        if (target.visible && o.body !== 'none') {
            crossed(target, start, objectTargets(runtime).filter(t =>
                t !== target && t.visible && t.cozier3d.body !== 'none'));
        }
        return;
    }
    note(target, slide(target, [dx, dy, dz], solids(runtime)));
    crossed(target, start, zonesFor(target, runtime));
};

/* ---------- One physics step ---------- */

/** Follow the thing it stands on (moving and turning platforms). */
const ride = (target, others) => {
    const r = rt(target);
    const g = r.ground;
    if (!g || !r.grounded) return false;
    const b = g.target.cozier3d;
    if (!b || !isSolid(g.target)) return false;
    const o = target.cozier3d;
    const turn = rad(b.yaw - g.yaw);
    let dx = b.x - g.x;
    const dy = b.y - g.y;
    let dz = b.z - g.z;
    if (turn) {
        const rx = o.x - g.x;
        const rz = o.z - g.z;
        dx += (rx * Math.cos(turn)) - (rz * Math.sin(turn)) - rx;
        dz += (rx * Math.sin(turn)) + (rz * Math.cos(turn)) - rz;
    }
    const far = (dx * dx) + (dy * dy) + (dz * dz);
    if (far < 1e-18) return false;
    // A platform that jumped far away was teleported: don't drag riders along
    if (far < 90000) slide(target, [dx, dy, dz], others.filter(t => t !== g.target));
    return true;
};

const stand = (target, hit) => {
    const b = hit.target.cozier3d;
    const r = rt(target);
    r.grounded = true;
    r.floorNormal = hit.n;
    r.ground = {target: hit.target, x: b.x, y: b.y, z: b.z, yaw: b.yaw};
};

const slowDown = (v, amount) => {
    const s = Math.hypot(v[0], v[1], v[2]);
    if (s <= amount) return [0, 0, 0];
    return v.map(c => c * (1 - (amount / s)));
};

/**
 * Change a body's speed after it ran into things.
 * @return {{v: number[], floorHit: ?object}} new speed, and the floor it ended up on
 */
const respond = (target, hits, speed, g, dt) => {
    const o = target.cozier3d;
    const character = o.body === 'character';
    let v = speed;
    let floorHit = null;
    hits.forEach(h => {
        const b = h.target;
        const toward = dot(v, h.n);
        // Speed at the moment of impact (gravity kept adding to it until the end of the step)
        const impact = toward + (Math.max(0, g) * Math.max(0, h.n[1]) * (1 - h.t) * dt);
        if (h.floor) floorHit = h;
        if (toward >= 0) return;
        const bounce = Math.max(0, Math.min(100, Math.max(o.bounce, b.cozier3d.bounce || 0))) / 100;
        if (b.cozier3d.body === 'dynamic' && !h.floor) {
            // Two loose bodies share the speed along the contact
            const br = rt(b);
            const rel = toward - dot([br.vx, br.vy, br.vz], h.n);
            if (rel < 0) {
                const j = -(1 + bounce) * rel / 2;
                br.vx -= h.n[0] * j;
                br.vy -= h.n[1] * j;
                br.vz -= h.n[2] * j;
                br.awake = 1;
                v = v.map((c, i) => c + (h.n[i] * j));
            }
            return;
        }
        const back = bounce > 0 && impact < -60 ? -impact * bounce : 0;
        if (character && h.floor && !back) {
            v = [v[0], Math.max(0, v[1]), v[2]];
            return;
        }
        v = v.map((c, i) => c + (h.n[i] * (back - toward)));
        if (back) floorHit = null;
    });
    return {v, floorHit};
};

const stepBody = (target, runtime, dt, gravity) => {
    const o = target.cozier3d;
    const r = rt(target);
    const character = o.body === 'character';
    const others = solids(runtime);
    const start = posOf(o);
    const carried = ride(target, others);
    const p = posOf(o);
    const near = closeTo(target, p, others, 1);
    if (unstickFrom(collider(target), p, near)) {
        place(o, p);
        r.awake = 1;
    }

    const g = gravity * (typeof o.gravity === 'number' ? o.gravity : 100) / 100;
    const wasGrounded = r.grounded;
    const rolls = o.shape === 'sphere' && !character;
    const friction = Math.max(0, o.friction) / 100 * 1.2 * (rolls ? 0.04 : 1);

    // Jump: also when pressed just before landing or just after walking off an edge
    let jumping = false;
    if (r.jump) {
        if (wasGrounded || (r.air <= JUMP_GRACE && !r.jumped)) {
            r.vy = r.jump.speed;
            r.jumped = true;
            r.jump = null;
            r.grounded = false;
            jumping = true;
        } else {
            r.jump.left -= dt;
            if (r.jump.left <= 0) r.jump = null;
        }
    }

    // Walking with acceleration (the "walk" block asks for it each frame)
    if (r.walk) {
        const dx = r.walk.x - r.vx;
        const dz = r.walk.z - r.vz;
        const d = Math.hypot(dx, dz);
        const most = r.walk.accel * dt;
        const k = d > most ? most / d : 1;
        r.vx += dx * k;
        r.vz += dz * k;
    }

    // Standing still on something that doesn't move: stay exactly there
    if (!carried && wasGrounded && !r.awake && g >= 0 && r.floorNormal && !r.vx && !r.vy && !r.vz) {
        const tilt = Math.hypot(r.floorNormal[0], r.floorNormal[2]) / Math.max(0.01, r.floorNormal[1]);
        if (character || friction >= tilt) {
            const under = cast(collider(target), posOf(o), [0, -0.5, 0], near);
            if (under && isFloor(under, o)) {
                o.y -= 0.5 * under.t;
                stand(target, under);
                note(target, [Object.assign(under, {floor: true})]);
                crossed(target, start, zonesFor(target, runtime));
                return;
            }
        }
    }
    r.awake = 0;

    // Exact path of constant acceleration, so jumps and bounces reach the height they should
    const vy = Math.max(-MAX_SPEED, r.vy - (g * dt));
    const delta = [r.vx * dt, (r.vy + vy) / 2 * dt, r.vz * dt];
    const hits = slide(target, delta, others);
    note(target, hits);
    const after = respond(target, hits, [r.vx, vy, r.vz], g, dt);
    let v = after.v;
    let floorHit = jumping ? null : after.floorHit;

    // Keep feet on the floor when walking down steps and slopes
    if (character && !floorHit && wasGrounded && !jumping && v[1] <= 0) {
        const reach = stepHeight(o) + 1;
        const under = cast(collider(target), posOf(o), [0, -reach, 0],
            closeTo(target, posOf(o), others, reach));
        if (under && isFloor(under, o)) {
            o.y -= reach * under.t;
            v = [v[0], 0, v[2]];
            floorHit = under;
        }
    }

    if (floorHit) {
        stand(target, floorHit);
        r.air = 0;
        r.jumped = false;
        if (!r.walk) {
            if (character) {
                const s = slowDown([v[0], 0, v[2]], friction * Math.max(0, g) * dt);
                v = [s[0], v[1], s[2]];
            } else {
                const n = floorHit.n;
                const up = dot(v, n);
                const along = slowDown(v.map((c, i) => c - (n[i] * up)), friction * Math.max(0, g) * n[1] * dt);
                v = along.map((c, i) => c + (n[i] * up));
            }
        }
    } else {
        r.grounded = false;
        r.ground = null;
        r.air = (r.air || 0) + dt;
    }
    [r.vx, r.vy, r.vz] = v.map(c => (Math.abs(c) < 1e-6 ? 0 : Math.max(-MAX_SPEED, Math.min(MAX_SPEED, c))));
    crossed(target, start, zonesFor(target, runtime));
};

/**
 * Advance the simulation by one project frame.
 * @param {Runtime} runtime the runtime
 * @param {number} dt seconds
 */
const simulate = (runtime, dt) => {
    const gravity = BASE_GRAVITY * getWorld().gravity / 100;
    const n = Math.max(1, Math.round(dt * 60));
    const movers = objectTargets(runtime).filter(isMover);
    const list = solids(runtime);
    list.forEach(collider);
    frameSolids = list;
    for (let i = 0; i < n; i++) {
        // From the bottom up, so stacks settle
        movers.sort((a, b) => a.cozier3d.y - b.cozier3d.y);
        movers.forEach(t => stepBody(t, runtime, dt / n, gravity));
    }
    frameSolids = null;
    movers.forEach(t => {
        const r = rt(t);
        r.walk = null;
        if (typeof r.lane === 'number' && t.cozier3d.z !== r.lane) { // 2.5D: stays on its line
            t.cozier3d.z = r.lane;
            r.vz = 0;
        }
    });
};

/* ---------- Questions scripts ask ---------- */

const matches = (runtime, target, name) => objectTargets(runtime).filter(t => {
    if (t === target || !t.visible) return false;
    if (name === '_any_') return t.cozier3d.body !== 'none';
    return t.sprite.name === name;
});

/** What something met this frame or the last one counts too, so quick hits are never missed. */
const touching = (target, name, runtime = runtimeRef) => {
    if (!target.cozier3d || !target.visible || !runtime) return false;
    const r = rt(target);
    return matches(runtime, target, name).some(t => r.met.has(t) || r.metBefore.has(t) ||
        touches(collider(target), collider(t), from(posOf(target.cozier3d), t), TOUCH_MARGIN));
};

/** Collider of one of an object's named hitboxes. */
const hitboxOf = (target, name) => {
    const boxes = target.cozier3d && target.cozier3d.hitboxes;
    const h = boxes && boxes[name];
    return h ? hitboxCollider(target.cozier3d, h) : null;
};

/** Objects touching a named hitbox of a target. */
const inHitbox = (target, name, who, runtime = runtimeRef) => {
    const col = hitboxOf(target, name);
    if (!col || !target.visible) return [];
    const p = posOf(target.cozier3d);
    return matches(runtime, target, who).filter(t => touches(col, collider(t), from(p, t), 0));
};

/** Whether a target is inside a named hitbox of any copy of an object. */
const hitBy = (target, name, owner, runtime = runtimeRef) => {
    if (!target.cozier3d || !target.visible) return false;
    const p = posOf(target.cozier3d);
    return matches(runtime, target, owner).some(t => {
        const col = hitboxOf(t, name);
        return !!col && touches(collider(target), col, from(p, t), 0);
    });
};

/**
 * Cast a ray and return the nearest object it hits (zones and "no physics" objects are skipped).
 * @param {Runtime} runtime the runtime
 * @param {number[]} start start point
 * @param {number[]} dir unit direction
 * @param {number} maxDist how far to look
 * @param {?RenderedTarget} skip target to ignore
 * @return {?{target: RenderedTarget, distance: number, point: number[], normal: number[]}} hit
 */
const raycast = (runtime, start, dir, maxDist, skip) => {
    const others = objectTargets(runtime).filter(t => t !== skip && isSolid(t));
    const hit = cast(POINT, start, dir.map(v => v * maxDist), others);
    if (!hit) return null;
    const distance = hit.t ? (hit.t * maxDist) + SKIN : 0;
    return {target: hit.target, distance, point: start.map((v, i) => v + (dir[i] * distance)), normal: hit.n};
};

/** Forward unit vector for a direction (yaw) and tilt (pitch), in degrees. */
const forward = (yaw, pitch = 0) => {
    const y = rad(yaw);
    const p = rad(pitch);
    return [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
};

/** Whether a target ran into a wall, ceiling or floor this frame or the last one. */
const bumped = (target, what) => {
    const r = rt(target);
    if (what === 'anything') return Object.keys(r.bump).length + Object.keys(r.bumpNow).length > 0;
    return !!(r.bump[what] || r.bumpNow[what]);
};

const jump = (target, speed) => {
    rt(target).jump = {speed, left: JUMP_GRACE};
};

/* ---------- Hooking into the VM ---------- */

/** Remember where everything is, so the picture can glide between project frames. */
const rememberPoses = runtime => {
    const now = performance.now();
    objectTargets(runtime).forEach(t => {
        const r = rt(t);
        const o = t.cozier3d;
        r.drawFrom = r.drawTo || null;
        r.drawTo = [o.x, o.y, o.z, o.yaw, o.pitch, o.roll];
        r.drawAt = now;
    });
};

const install = runtime => {
    runtimeRef = runtime;
    runtime.on('BEFORE_EXECUTE', () => {
        if (getSpace() !== '3d') return;
        objectTargets(runtime).forEach(t => {
            const r = rt(t);
            const old = r.metBefore;
            r.metBefore = r.met;
            old.clear();
            r.met = old;
            r.bump = r.bumpNow;
            r.bumpNow = {};
        });
    });
    runtime.on('AFTER_EXECUTE', () => {
        if (getSpace() !== '3d' || !isPlaying()) return;
        simulate(runtime, frameTime());
        rememberPoses(runtime);
    });
};

export {
    MAX_SLOPE,
    STEP_HEIGHT,
    bumped,
    collider,
    forward,
    frameScale,
    frameTime,
    hitBy,
    inHitbox,
    install,
    jump,
    move,
    raycast,
    simulate,
    touching
};

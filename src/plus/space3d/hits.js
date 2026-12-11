/**
 * Hitting things: what an object looks at, and telling whatever gets hit about it ("when I get hit").
 */
import {getWorld, rt} from './state';
import {forward, raycast} from './physics';

const EYES = 0.35; // how far above its middle an object looks from, in heights

/** Where an object looks from and to. Looking around with the mouse tilts the head, not the body. */
const eyesOf = target => {
    const o = target.cozier3d;
    const cam = getWorld().camera;
    const through = cam.mode === 'eyes' && target.isOriginal && cam.target === target.sprite.name;
    const up = through ? o.sy * EYES : 0;
    return {from: [o.x, o.y + up, o.z], way: forward(o.yaw, o.pitch + ((through && rt(target).lookUp) || 0))};
};

const hit = (runtime, me, other, power, [x, y, z], distance) => {
    const o = me.cozier3d;
    rt(me).struck = {name: other.sprite.name,
        distance: distance === undefined ? Math.hypot(x - o.x, y - o.y, z - o.z) : distance,
        x,
        y,
        z};
    rt(other).hit = {power, by: me.sprite.name, x, y, z};
    runtime.startHats('cozier3dPhysics_whenHit', null, other);
};

/** Hit the first thing in sight. */
const hitAhead = (runtime, me, distance, power) => {
    const {from, way} = eyesOf(me);
    const found = raycast(runtime, from, way, distance, me);
    if (found) {
        hit(runtime, me, found.target, power, found.point, found.distance);
        return;
    }
    const end = from.map((v, i) => v + (way[i] * distance));
    rt(me).struck = {name: '', distance, x: end[0], y: end[1], z: end[2]};
};

export {EYES, eyesOf, hit, hitAhead};

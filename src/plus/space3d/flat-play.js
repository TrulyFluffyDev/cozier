/**
 * What 2D sprites in the world do by themselves while the project runs: play their costumes, show the costume for
 * the side you see, and flip to the way they walk. No three.js here: blocks use this file.
 */
import {getSpace, getWorld, objectTargets} from './state';
import {frameTime} from './physics';

const wrap = deg => ((((deg + 180) % 360) + 360) % 360) - 180;

/** The camera's right-hand side, as [x, z]. */
const rightOfCamera = () => {
    const yaw = getWorld().camera.yaw * Math.PI / 180;
    return [Math.cos(yaw), Math.sin(yaw)];
};

const show = (target, i) => {
    if (i >= 0 && target.currentCostume !== i) target.setCostume(i);
};

const playCostumes = (target, r, dt) => {
    const {from, to, speed} = r.strip;
    const count = Math.abs(to - from) + 1;
    r.strip.t += dt * speed;
    const i = ((Math.floor(r.strip.t) % count) + count) % count;
    show(target, to >= from ? from + i : from - i);
};

/** Show the side the camera sees. */
const showSide = (target, r) => {
    const o = target.cozier3d;
    const cam = getWorld().camera;
    const toCamera = Math.atan2(cam.x - o.x, -(cam.z - o.z)) * 180 / Math.PI;
    const side = wrap(toCamera - o.yaw);
    const fromSide = Math.abs(side) >= 45 && Math.abs(side) <= 135;
    if (fromSide) show(target, r.sides.side); // drawn looking to the right
    else show(target, Math.abs(side) < 45 ? r.sides.front : r.sides.back);
    o.flip = fromSide && side < 0;
};

const flipToWalk = (target, r) => {
    const o = target.cozier3d;
    const from = r.flipFrom || [o.x, o.z];
    r.flipFrom = [o.x, o.z];
    const [x, z] = rightOfCamera();
    const along = ((o.x - from[0]) * x) + ((o.z - from[1]) * z);
    if (Math.abs(along) > 0.5) o.flip = along < 0;
};

const install = runtime => {
    runtime.on('BEFORE_EXECUTE', () => {
        if (getSpace() !== '3d') return;
        const dt = frameTime();
        objectTargets(runtime).forEach(t => {
            const r = t.cozier3dRt;
            if (!r || t.cozier3d.shape !== 'sprite') return;
            if (r.strip) playCostumes(t, r, dt);
            else if (r.sides) showSide(t, r);
            if (r.flipWalk && !r.sides) flipToWalk(t, r);
        });
    });
    runtime.on('PROJECT_STOP_ALL', () => objectTargets(runtime).forEach(t => {
        if (t.cozier3dRt) Object.assign(t.cozier3dRt, {strip: null, sides: null, flipWalk: false, lane: null});
    }));
};

export {install};

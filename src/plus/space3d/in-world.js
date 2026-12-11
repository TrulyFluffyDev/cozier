/**
 * Makes ordinary Scratch code work on sprites that stand in the 3D world.
 *
 * A sprite's x, y, size and direction normally belong to the 2D stage, where 3D objects aren't drawn. Here they
 * become another way to read and write the object's place in the world, so Motion, Looks, Sensing, clones and
 * extensions that move sprites all work: x is to the right, y is up, and depth (z) stays what it is.
 *
 * - 2D sprites in the world: x, y, size, direction (with the rotation style), bouncing and touching the edge
 * - every other object: x, y, size, touching
 *
 * No three.js here: blocks use this file.
 */
import {getSpace, pointer, rt, setLinker} from './state';
import {touching} from './physics';

const NAMES = ['x', 'y', 'size', 'direction'];
const METHODS = ['setXY', 'setSize', 'setDirection', 'setRotationStyle', 'getBounds', 'isTouchingPoint', 'isTouchingSprite'];

const isFlat = o => o.shape === 'sprite';
const wrap = deg => deg - (Math.ceil((deg - 180) / 360) * 360); // more than -180, up to 180
const here = target => getSpace() === '3d' && !!target.cozier3d;

const directionOf = (target, o) => {
    if (target.rotationStyle !== 'all around' && o.dir !== undefined) return o.dir;
    return wrap(90 + (o.roll || 0));
};

const turnTo = (target, o, direction) => {
    o.dir = wrap(direction);
    if (target.rotationStyle === 'all around') {
        o.roll = wrap(o.dir - 90);
        o.flip = false;
    } else {
        o.roll = 0;
        o.flip = target.rotationStyle === 'left-right' && o.dir < 0;
    }
};

/** The rectangle of a 2D sprite in the world, like the stage has for one on the screen. */
const boundsOf = (target, o) => {
    const [w, h] = o.flatSize || [0, 0];
    const costume = target.getCostumes()[target.currentCostume];
    const dots = (costume && costume.bitmapResolution) || 1;
    const [sx, sy] = [Math.abs(o.sx) / 100, Math.abs(o.sy) / 100];
    const fromLeft = costume && o.flatSize ? costume.rotationCenterX / dots : w / 2;
    const fromTop = costume && o.flatSize ? costume.rotationCenterY / dots : h / 2;
    const left = o.x - ((o.flip ? w - fromLeft : fromLeft) * sx);
    const top = o.y + (fromTop * sy);
    return {left, right: left + (w * sx), top, bottom: top - (h * sy), width: w * sx, height: h * sy};
};

const own = {
    setXY (x, y) {
        const o = this.cozier3d;
        if (Number.isFinite(x)) o.x = x;
        if (Number.isFinite(y)) o.y = y;
        rt(this).awake = 1;
        this.runtime.requestTargetsUpdate(this);
    },
    setSize (size) {
        const o = this.cozier3d;
        const next = Math.max(0.1, Math.min(100000, size));
        if (!Number.isFinite(next)) return;
        if (isFlat(o)) {
            Object.assign(o, {sx: next, sy: next, sz: next});
        } else {
            const by = next / (o.size || 100);
            Object.assign(o, {sx: o.sx * by, sy: o.sy * by, sz: o.sz * by, size: next});
        }
        rt(this).awake = 1;
        this.runtime.requestTargetsUpdate(this);
    },
    setDirection (direction) {
        if (!Number.isFinite(direction)) return;
        if (isFlat(this.cozier3d)) turnTo(this, this.cozier3d, direction);
        else this.cozier2d.direction = wrap(direction);
        this.runtime.requestTargetsUpdate(this);
    },
    setRotationStyle (style) {
        const direction = this.direction;
        Object.getPrototypeOf(this).setRotationStyle.call(this, style);
        if (isFlat(this.cozier3d)) turnTo(this, this.cozier3d, direction);
    },
    getBounds () {
        return isFlat(this.cozier3d) ? boundsOf(this, this.cozier3d) :
            Object.getPrototypeOf(this).getBounds.call(this);
    },
    isTouchingPoint (x, y) {
        // x and y are the mouse, on the screen
        const scale = this.runtime.ioDevices.mouse;
        const hit = this.visible && pointer.pick(scale.getScratchX(), scale.getScratchY());
        return !!(hit && hit.target === this) && Number.isFinite(x) && Number.isFinite(y);
    },
    isTouchingSprite (name) {
        return touching(this, String(name), this.runtime);
    }
};

const read = {
    x: (target, o) => o.x,
    y: (target, o) => o.y,
    size: (target, o) => (isFlat(o) ? o.sy : o.size || 100),
    direction: (target, o) => (isFlat(o) ? directionOf(target, o) : target.cozier2d.direction)
};

const write = {
    x: (target, o, v) => {
        o.x = v;
    },
    y: (target, o, v) => {
        o.y = v;
    },
    size: (target, o, v) => own.setSize.call(target, v),
    direction: (target, o, v) => own.setDirection.call(target, v)
};

const link = target => {
    if (target.cozier2d) return;
    const plain = {};
    NAMES.forEach(k => {
        plain[k] = target[k];
    });
    Object.defineProperty(target, 'cozier2d', {value: plain, configurable: true, writable: true});
    NAMES.forEach(k => Object.defineProperty(target, k, {configurable: true,
        enumerable: true,
        get: () => (here(target) ? read[k](target, target.cozier3d) : plain[k]),
        set: v => {
            if (here(target)) write[k](target, target.cozier3d, v);
            else plain[k] = v;
        }}));
    METHODS.forEach(k => {
        Object.defineProperty(target, k, {configurable: true,
            value: function (...args) {
                return (here(this) ? own[k] : Object.getPrototypeOf(this)[k]).apply(this, args);
            }});
    });
};

/** Back to the screen: it gets its own place there again. */
const unlink = target => {
    const plain = target.cozier2d;
    if (!plain) return;
    NAMES.concat(METHODS, 'cozier2d').forEach(k => delete target[k]);
    Object.assign(target, plain);
    if (target.updateAllDrawableProperties) target.updateAllDrawableProperties();
};

/** "Mouse pointer" in Motion blocks is where the mouse points in the world, at the sprite's own depth. */
const followMouse = runtime => {
    const motion = runtime.ext_scratch3_motion;
    if (!motion) return;
    const mouseFor = util => here(util.target) &&
        pointer.at(util.ioQuery('mouse', 'getScratchX'), util.ioQuery('mouse', 'getScratchY'), util.target.cozier3d);
    const getTargetXY = motion.getTargetXY;
    motion.getTargetXY = function (name, util) {
        return (name === '_mouse_' && mouseFor(util)) || getTargetXY.call(this, name, util);
    };
    const pointTowards = runtime._primitives.motion_pointtowards;
    runtime._primitives.motion_pointtowards = (args, util) => {
        const at = args.TOWARDS === '_mouse_' && mouseFor(util);
        if (!at) return pointTowards(args, util);
        const {x, y} = util.target;
        util.target.setDirection(90 - (Math.atan2(at[1] - y, at[0] - x) * 180 / Math.PI));
    };
};

const install = runtime => {
    followMouse(runtime);
    setLinker(target => (target.cozier3d ? link(target) : unlink(target)));
    runtime.targets.forEach(t => t.cozier3d && link(t));
};

export {install, link, unlink};

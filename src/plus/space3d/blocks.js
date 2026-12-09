/**
 * Blocks for the 3D space, as three built-in categories:
 * - 3D: move, turn, size and looks of the object the script belongs to
 * - Physics 3D: bodies, jumping, pushing, touching, rays
 * - Camera & World: camera modes, sky, time of day, fog, output
 * They only show in 3D projects (see toolbox filtering in toolbox.js).
 */
import {
    BODIES, CAMERA_MODES, MATERIALS, SHAPES, findObject, fx, getSpace, getWorld, objectTargets, pick, print, rt,
    updateWorld
} from './state';
import {forward, frameScale, move, raycast, touching} from './physics';

const OBJECT_ID = 'cozier3d';
const PHYSICS_ID = 'cozier3dPhysics';
const CAMERA_ID = 'cozier3dCamera';

const icon = (fill, inner) => `data:image/svg+xml;base64,${btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">` +
    `<circle cx="20" cy="20" r="20" fill="${fill}"/>${inner}</svg>`
)}`;

const CUBE = '<path d="M20 8l11 6v12l-11 6-11-6V14z" fill="none" stroke="#fff" stroke-width="2.4" ' +
    'stroke-linejoin="round"/><path d="M9 14l11 6 11-6M20 20v12" fill="none" stroke="#fff" stroke-width="2.4" ' +
    'stroke-linejoin="round"/>';
const BALL = '<circle cx="20" cy="17" r="7" fill="#fff"/><path d="M9 31h22" stroke="#fff" stroke-width="3" ' +
    'stroke-linecap="round"/><path d="M20 5v3M14 7l1.5 2.5M26 7l-1.5 2.5" stroke="#fff" stroke-width="2" ' +
    'stroke-linecap="round"/>';
const CAM = '<rect x="7" y="13" width="18" height="14" rx="3" fill="#fff"/><path d="M25 18l8-4v12l-8-4z" ' +
    'fill="#fff"/>';

const cast = {
    num: v => {
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
    },
    str: v => String(v)
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const objectMenu = (runtime, extra = []) => {
    const names = objectTargets(runtime, false).map(t => t.sprite.name);
    const items = extra.concat(names.map(n => ({text: n, value: n})));
    return items.length ? items : [{text: '(no objects yet)', value: ''}];
};

const resolveTarget = (runtime, util, name) => {
    if (name === '_myself_') return util.target;
    return findObject(runtime, name);
};

/** Tweens driven by the VM frame loop (glide). */
const tweens = new Set();
const runTweens = () => {
    const now = performance.now();
    tweens.forEach(tw => {
        const k = clamp((now - tw.start) / tw.duration, 0, 1);
        const e = k < 0.5 ? 2 * k * k : 1 - (Math.pow((-2 * k) + 2, 2) / 2);
        const o = tw.target.cozier3d;
        if (o) {
            o.x = tw.from[0] + ((tw.to[0] - tw.from[0]) * e);
            o.y = tw.from[1] + ((tw.to[1] - tw.from[1]) * e);
            o.z = tw.from[2] + ((tw.to[2] - tw.from[2]) * e);
        }
        if (k >= 1 || !o) {
            tweens.delete(tw);
            tw.resolve();
        }
    });
};

const cameraYaw = runtime => {
    const cam = getWorld().camera;
    if (cam.mode === 'eyes') {
        const t = findObject(runtime, cam.target);
        if (t) return t.cozier3d.yaw;
    }
    return cam.yaw;
};

const KEY_SETS = {
    'WASD + arrows': {up: ['w', 'up arrow'],
        down: ['s', 'down arrow'],
        left: ['a', 'left arrow'],
        right: ['d', 'right arrow']},
    'WASD': {up: ['w'], down: ['s'], left: ['a'], right: ['d']},
    'arrow keys': {up: ['up arrow'], down: ['down arrow'], left: ['left arrow'], right: ['right arrow']}
};

const AXIS_MENU = ['x', 'y', 'z', 'direction', 'tilt', 'roll'];
const AXIS_KEY = {x: 'x', y: 'y', z: 'z', direction: 'yaw', tilt: 'pitch', roll: 'roll'};

const createObjectBlocks = () => class Cozier3D {
    constructor (runtime) {
        this.runtime = runtime;
        runtime.on('BEFORE_EXECUTE', runTweens);
        runtime.on('PROJECT_STOP_ALL', () => {
            tweens.forEach(tw => tw.resolve());
            tweens.clear();
        });
    }

    getInfo () {
        return {
            id: OBJECT_ID,
            name: '3D',
            color1: '#2f8fd8',
            color2: '#2a80c2',
            color3: '#236ca4',
            menuIconURI: icon('#2f8fd8', CUBE),
            blocks: [
                {blockType: 'label', text: 'Move'},
                {opcode: 'moveSteps',
                    blockType: 'command',
                    text: 'move [STEPS] steps',
                    arguments: {STEPS: {type: 'number', defaultValue: 10}}},
                {opcode: 'moveDir',
                    blockType: 'command',
                    text: 'move [DIR] [STEPS]',
                    arguments: {DIR: {type: 'string', menu: 'dirs', defaultValue: 'up'},
                        STEPS: {type: 'number', defaultValue: 10}}},
                {opcode: 'turn',
                    blockType: 'command',
                    text: 'turn [WAY] [DEG] degrees',
                    arguments: {WAY: {type: 'string', menu: 'turns', defaultValue: 'right'},
                        DEG: {type: 'number', defaultValue: 15}}},
                {opcode: 'pointTowards',
                    blockType: 'command',
                    text: 'point towards [OBJ]',
                    arguments: {OBJ: {type: 'string', menu: 'objects'}}},
                {opcode: 'goTo',
                    blockType: 'command',
                    text: 'go to x: [X] y: [Y] z: [Z]',
                    arguments: {X: {type: 'number', defaultValue: 0},
                        Y: {type: 'number', defaultValue: 50},
                        Z: {type: 'number', defaultValue: 0}}},
                {opcode: 'goToObject',
                    blockType: 'command',
                    text: 'go to [OBJ]',
                    arguments: {OBJ: {type: 'string', menu: 'objects'}}},
                {opcode: 'glideTo',
                    blockType: 'command',
                    text: 'glide [SECS] secs to x: [X] y: [Y] z: [Z]',
                    arguments: {SECS: {type: 'number', defaultValue: 1},
                        X: {type: 'number', defaultValue: 0},
                        Y: {type: 'number', defaultValue: 50},
                        Z: {type: 'number', defaultValue: 0}}},
                {opcode: 'changeAxis',
                    blockType: 'command',
                    text: 'change [AXIS] by [V]',
                    arguments: {AXIS: {type: 'string', menu: 'axes', defaultValue: 'y'},
                        V: {type: 'number', defaultValue: 10}}},
                {opcode: 'setAxis',
                    blockType: 'command',
                    text: 'set [AXIS] to [V]',
                    arguments: {AXIS: {type: 'string', menu: 'axes', defaultValue: 'direction'},
                        V: {type: 'number', defaultValue: 90}}},
                {opcode: 'moveWithKeys',
                    blockType: 'command',
                    text: 'move with [KEYS] speed [SPEED]',
                    arguments: {KEYS: {type: 'string', menu: 'keys', defaultValue: 'WASD + arrows'},
                        SPEED: {type: 'number', defaultValue: 10}}},
                {opcode: 'position',
                    blockType: 'reporter',
                    text: 'my [AXIS]',
                    arguments: {AXIS: {type: 'string', menu: 'axes', defaultValue: 'x'}}},
                {opcode: 'distanceTo',
                    blockType: 'reporter',
                    text: 'distance to [OBJ]',
                    arguments: {OBJ: {type: 'string', menu: 'objects'}}},
                '---',
                {blockType: 'label', text: 'Look'},
                {opcode: 'setColor',
                    blockType: 'command',
                    text: 'set color to [C]',
                    arguments: {C: {type: 'color', defaultValue: '#5aa9ff'}}},
                {opcode: 'setMaterial',
                    blockType: 'command',
                    text: 'set material to [M]',
                    arguments: {M: {type: 'string', menu: 'materials', defaultValue: 'toon'}}},
                {opcode: 'setShape',
                    blockType: 'command',
                    text: 'set shape to [S]',
                    arguments: {S: {type: 'string', menu: 'shapes', defaultValue: 'sphere'}}},
                {opcode: 'setScale',
                    blockType: 'command',
                    text: 'set size [AXIS] to [V] %',
                    arguments: {AXIS: {type: 'string', menu: 'scaleAxes', defaultValue: 'all'},
                        V: {type: 'number', defaultValue: 100}}},
                {opcode: 'changeScale',
                    blockType: 'command',
                    text: 'change size by [V]',
                    arguments: {V: {type: 'number', defaultValue: 10}}},
                {opcode: 'setOpacity',
                    blockType: 'command',
                    text: 'set opacity to [V] %',
                    arguments: {V: {type: 'number', defaultValue: 50}}},
                {opcode: 'showLabel',
                    blockType: 'command',
                    text: 'show label [TEXT] above me',
                    arguments: {TEXT: {type: 'string', defaultValue: 'Player 1'}}},
                {opcode: 'showBar',
                    blockType: 'command',
                    text: 'show bar above me [V] of [MAX] color [C]',
                    arguments: {V: {type: 'number', defaultValue: 80},
                        MAX: {type: 'number', defaultValue: 100},
                        C: {type: 'color', defaultValue: '#59c06a'}}},
                {opcode: 'hideAbove',
                    blockType: 'command',
                    text: 'hide [WHAT] above me',
                    arguments: {WHAT: {type: 'string', menu: 'above', defaultValue: 'label'}}}
            ],
            menus: {
                dirs: {acceptReporters: false, items: ['forward', 'back', 'left', 'right', 'up', 'down']},
                turns: {acceptReporters: false, items: ['right', 'left', 'up', 'down']},
                axes: {acceptReporters: false, items: AXIS_MENU},
                scaleAxes: {acceptReporters: false, items: ['all', 'x', 'y', 'z']},
                keys: {acceptReporters: false, items: Object.keys(KEY_SETS)},
                materials: {acceptReporters: true, items: MATERIALS},
                shapes: {acceptReporters: true, items: SHAPES},
                above: {acceptReporters: false, items: ['label', 'bar', 'both']},
                objects: {acceptReporters: true, items: 'objectsMenu'}
            }
        };
    }

    objectsMenu () {
        return objectMenu(this.runtime, [{text: 'camera', value: '_camera_'}, {text: 'mouse', value: '_mouse_'}]);
    }

    pointAt (o, to) {
        const dx = to[0] - o.x;
        const dy = to[1] - o.y;
        const dz = to[2] - o.z;
        if (!dx && !dz && !dy) return;
        o.yaw = Math.atan2(dx, -dz) * 180 / Math.PI;
    }

    lookupPoint (name, util) {
        if (name === '_camera_') {
            const cam = getWorld().camera;
            return [cam.x, cam.y, cam.z];
        }
        if (name === '_mouse_') {
            const hit = pick(util.ioQuery('mouse', 'getScratchX'), util.ioQuery('mouse', 'getScratchY'));
            return hit && hit.point;
        }
        const t = findObject(this.runtime, cast.str(name));
        return t ? [t.cozier3d.x, t.cozier3d.y, t.cozier3d.z] : null;
    }

    moveSteps (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        const f = forward(o.yaw);
        const n = cast.num(args.STEPS);
        move(util.target, f[0] * n, 0, f[2] * n, this.runtime);
    }

    moveDir (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        const n = cast.num(args.STEPS);
        const f = forward(o.yaw);
        const r = [-f[2], 0, f[0]];
        const v = {
            forward: [f[0], 0, f[2]],
            back: [-f[0], 0, -f[2]],
            right: r,
            left: [-r[0], 0, -r[2]],
            up: [0, 1, 0],
            down: [0, -1, 0]
        }[args.DIR] || [0, 0, 0];
        move(util.target, v[0] * n, v[1] * n, v[2] * n, this.runtime);
    }

    turn (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        const d = cast.num(args.DEG);
        if (args.WAY === 'left') o.yaw -= d;
        else if (args.WAY === 'up') o.pitch = clamp(o.pitch + d, -90, 90);
        else if (args.WAY === 'down') o.pitch = clamp(o.pitch - d, -90, 90);
        else o.yaw += d;
        o.yaw = (((o.yaw % 360) + 540) % 360) - 180;
    }

    pointTowards (args, util) {
        const o = util.target.cozier3d;
        const p = o && this.lookupPoint(args.OBJ, util);
        if (p) this.pointAt(o, p);
    }

    goTo (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        o.x = cast.num(args.X);
        o.y = cast.num(args.Y);
        o.z = cast.num(args.Z);
    }

    goToObject (args, util) {
        const o = util.target.cozier3d;
        const p = o && this.lookupPoint(args.OBJ, util);
        if (!p) return;
        [o.x, o.y, o.z] = p;
    }

    glideTo (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        const duration = Math.max(0, cast.num(args.SECS)) * 1000;
        const to = [cast.num(args.X), cast.num(args.Y), cast.num(args.Z)];
        if (!duration) {
            [o.x, o.y, o.z] = to;
            return;
        }
        return new Promise(resolve => {
            tweens.add({target: util.target,
                from: [o.x, o.y, o.z],
                to,
                start: performance.now(),
                duration,
                resolve});
        });
    }

    changeAxis (args, util) {
        const o = util.target.cozier3d;
        const key = AXIS_KEY[args.AXIS];
        if (!o || !key) return;
        const v = cast.num(args.V);
        if (key === 'x') move(util.target, v, 0, 0, this.runtime);
        else if (key === 'y') move(util.target, 0, v, 0, this.runtime);
        else if (key === 'z') move(util.target, 0, 0, v, this.runtime);
        else o[key] += v;
    }

    setAxis (args, util) {
        const o = util.target.cozier3d;
        const key = AXIS_KEY[args.AXIS];
        if (!o || !key) return;
        o[key] = cast.num(args.V);
        if (key === 'pitch') o.pitch = clamp(o.pitch, -90, 90);
    }

    moveWithKeys (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        const keys = KEY_SETS[args.KEYS] || KEY_SETS['WASD + arrows'];
        const down = list => list.some(k => util.ioQuery('keyboard', 'getKeyIsDown', [k]));
        const eyes = getWorld().camera.mode === 'eyes';
        const speed = cast.num(args.SPEED) * frameScale();
        let ix = (down(keys.right) ? 1 : 0) - (down(keys.left) ? 1 : 0);
        const iz = (down(keys.up) ? 1 : 0) - (down(keys.down) ? 1 : 0);
        if (eyes && args.KEYS !== 'WASD') {
            // First person: arrows turn, A/D strafe
            const turnL = util.ioQuery('keyboard', 'getKeyIsDown', ['left arrow']);
            const turnR = util.ioQuery('keyboard', 'getKeyIsDown', ['right arrow']);
            if (turnL || turnR) {
                o.yaw += (turnR ? 1 : -1) * 4 * frameScale();
                ix = (down(['d']) ? 1 : 0) - (down(['a']) ? 1 : 0);
            }
        }
        if (!ix && !iz) return;
        const cy = eyes ? o.yaw : cameraYaw(this.runtime);
        const f = forward(cy);
        const r = [-f[2], f[0]];
        let dx = (f[0] * iz) + (r[0] * ix);
        let dz = (f[2] * iz) + (r[1] * ix);
        const len = Math.hypot(dx, dz) || 1;
        dx = dx / len * speed;
        dz = dz / len * speed;
        if (!eyes) o.yaw = Math.atan2(dx, -dz) * 180 / Math.PI;
        move(util.target, dx, 0, dz, this.runtime);
    }

    position (args, util) {
        const o = util.target.cozier3d;
        const key = AXIS_KEY[args.AXIS];
        if (!o || !key) return 0;
        return Math.round(o[key] * 100) / 100;
    }

    distanceTo (args, util) {
        const o = util.target.cozier3d;
        const p = o && this.lookupPoint(args.OBJ, util);
        if (!p) return 0;
        return Math.round(Math.hypot(p[0] - o.x, p[1] - o.y, p[2] - o.z) * 100) / 100;
    }

    setColor (args, util) {
        if (util.target.cozier3d) util.target.cozier3d.color = cast.str(args.C);
    }

    setMaterial (args, util) {
        const m = cast.str(args.M).toLowerCase();
        if (util.target.cozier3d && MATERIALS.includes(m)) util.target.cozier3d.material = m;
    }

    setShape (args, util) {
        const s = cast.str(args.S).toLowerCase();
        if (util.target.cozier3d && SHAPES.includes(s)) util.target.cozier3d.shape = s;
    }

    setScale (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        const v = cast.num(args.V);
        if (args.AXIS === 'all') {
            o.sx = v;
            o.sy = v;
            o.sz = v;
        } else if (['x', 'y', 'z'].includes(args.AXIS)) {
            o[`s${args.AXIS}`] = v;
        }
    }

    changeScale (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        const v = cast.num(args.V);
        o.sx = Math.max(0, o.sx + v);
        o.sy = Math.max(0, o.sy + v);
        o.sz = Math.max(0, o.sz + v);
    }

    setOpacity (args, util) {
        if (util.target.cozier3d) util.target.cozier3d.opacity = clamp(cast.num(args.V), 0, 100);
    }

    showLabel (args, util) {
        if (util.target.cozier3d) rt(util.target).tag = cast.str(args.TEXT);
    }

    showBar (args, util) {
        if (!util.target.cozier3d) return;
        const max = cast.num(args.MAX) || 1;
        rt(util.target).bar = {value: clamp(cast.num(args.V) / max, 0, 1), color: cast.str(args.C)};
    }

    hideAbove (args, util) {
        if (!util.target.cozier3d) return;
        const r = rt(util.target);
        if (args.WHAT !== 'bar') r.tag = null;
        if (args.WHAT !== 'label') r.bar = null;
    }
};

const BODY_ITEMS = [
    {text: 'solid', value: 'solid'},
    {text: 'dynamic (falls)', value: 'dynamic'},
    {text: 'character', value: 'character'},
    {text: 'zone (detect only)', value: 'zone'},
    {text: 'no physics', value: 'none'}
];

const createPhysicsBlocks = () => class Cozier3DPhysics {
    constructor (runtime) {
        this.runtime = runtime;
    }

    getInfo () {
        return {
            id: PHYSICS_ID,
            name: 'Physics 3D',
            color1: '#e0773f',
            color2: '#c96a37',
            color3: '#ad5a2e',
            menuIconURI: icon('#e0773f', BALL),
            blocks: [
                {opcode: 'setBody',
                    blockType: 'command',
                    text: 'make me [BODY]',
                    arguments: {BODY: {type: 'string', menu: 'bodies', defaultValue: 'character'}}},
                {opcode: 'jump',
                    blockType: 'command',
                    text: 'jump with power [POWER]',
                    arguments: {POWER: {type: 'number', defaultValue: 10}}},
                {opcode: 'push',
                    blockType: 'command',
                    text: 'push me x: [X] y: [Y] z: [Z]',
                    arguments: {X: {type: 'number', defaultValue: 0},
                        Y: {type: 'number', defaultValue: 10},
                        Z: {type: 'number', defaultValue: 0}}},
                {opcode: 'pushForward',
                    blockType: 'command',
                    text: 'push me forward [POWER]',
                    arguments: {POWER: {type: 'number', defaultValue: 10}}},
                {opcode: 'stopMoving', blockType: 'command', text: 'stop moving'},
                {opcode: 'velocity',
                    blockType: 'reporter',
                    text: 'speed [AXIS]',
                    arguments: {AXIS: {type: 'string', menu: 'xyz', defaultValue: 'y'}}},
                {opcode: 'setProp',
                    blockType: 'command',
                    text: 'set my [PROP] to [V] %',
                    arguments: {PROP: {type: 'string', menu: 'props', defaultValue: 'bounce'},
                        V: {type: 'number', defaultValue: 50}}},
                {opcode: 'setGravity',
                    blockType: 'command',
                    text: 'set world gravity to [V] %',
                    arguments: {V: {type: 'number', defaultValue: 100}}},
                '---',
                {opcode: 'onGround', blockType: 'Boolean', text: 'on the ground?'},
                {opcode: 'touchingObj',
                    blockType: 'Boolean',
                    text: 'touching [OBJ]?',
                    arguments: {OBJ: {type: 'string', menu: 'touchables', defaultValue: '_any_'}}},
                {opcode: 'whenTouch',
                    blockType: 'hat',
                    isEdgeActivated: true,
                    text: 'when I touch [OBJ]',
                    arguments: {OBJ: {type: 'string', menu: 'touchables', defaultValue: '_any_'}}},
                {opcode: 'thingAhead',
                    blockType: 'reporter',
                    text: 'thing in front of me within [DIST]',
                    arguments: {DIST: {type: 'number', defaultValue: 300}}},
                {opcode: 'distanceAhead', blockType: 'reporter', text: 'distance to thing in front of me'}
            ],
            menus: {
                bodies: {acceptReporters: false, items: BODY_ITEMS},
                xyz: {acceptReporters: false, items: ['x', 'y', 'z']},
                props: {acceptReporters: false, items: ['bounce', 'friction']},
                touchables: {acceptReporters: true, items: 'touchMenu'}
            }
        };
    }

    touchMenu () {
        return objectMenu(this.runtime, [{text: 'anything', value: '_any_'}]);
    }

    setBody (args, util) {
        if (util.target.cozier3d && BODIES.includes(args.BODY)) util.target.cozier3d.body = args.BODY;
    }

    jump (args, util) {
        if (!util.target.cozier3d) return;
        const r = rt(util.target);
        if (!r.grounded) return;
        r.vy = cast.num(args.POWER) * 75;
        r.grounded = false;
    }

    push (args, util) {
        if (!util.target.cozier3d) return;
        const r = rt(util.target);
        r.vx += cast.num(args.X) * 30;
        r.vy += cast.num(args.Y) * 30;
        r.vz += cast.num(args.Z) * 30;
    }

    pushForward (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        const f = forward(o.yaw);
        const r = rt(util.target);
        const p = cast.num(args.POWER) * 30;
        r.vx += f[0] * p;
        r.vz += f[2] * p;
    }

    stopMoving (args, util) {
        if (!util.target.cozier3d) return;
        const r = rt(util.target);
        r.vx = 0;
        r.vy = 0;
        r.vz = 0;
    }

    velocity (args, util) {
        if (!util.target.cozier3d) return 0;
        const r = rt(util.target);
        return Math.round(({x: r.vx, y: r.vy, z: r.vz}[args.AXIS] || 0) / 30 * 100) / 100;
    }

    setProp (args, util) {
        const o = util.target.cozier3d;
        if (o && (args.PROP === 'bounce' || args.PROP === 'friction')) o[args.PROP] = clamp(cast.num(args.V), 0, 100);
    }

    setGravity (args) {
        updateWorld({gravity: cast.num(args.V)});
    }

    onGround (args, util) {
        return !!(util.target.cozier3d && rt(util.target).grounded);
    }

    touchingObj (args, util) {
        return touching(util.target, cast.str(args.OBJ));
    }

    whenTouch (args, util) {
        return getSpace() === '3d' && touching(util.target, cast.str(args.OBJ));
    }

    ray (util, dist) {
        const o = util.target.cozier3d;
        if (!o) return null;
        return raycast(this.runtime, [o.x, o.y, o.z], forward(o.yaw, o.pitch), dist, util.target);
    }

    thingAhead (args, util) {
        const hit = this.ray(util, Math.max(0, cast.num(args.DIST)));
        return hit ? hit.target.sprite.name : '';
    }

    distanceAhead (args, util) {
        const hit = this.ray(util, 100000);
        return hit ? Math.round(hit.distance) : '';
    }
};

const MODE_ITEMS = [
    {text: 'follow behind', value: 'follow'},
    {text: 'look down at', value: 'top-down'},
    {text: 'see through the eyes of', value: 'eyes'}
];

const MODE_PRESETS = {
    'follow': {angle: 25, distance: 600},
    'top-down': {angle: 55, distance: 1100},
    'eyes': {}
};

const createCameraBlocks = () => class Cozier3DCamera {
    constructor (runtime) {
        this.runtime = runtime;
    }

    getInfo () {
        return {
            id: CAMERA_ID,
            name: 'Camera & World',
            color1: '#6b62d6',
            color2: '#5d55bd',
            color3: '#4f48a1',
            menuIconURI: icon('#6b62d6', CAM),
            blocks: [
                {blockType: 'label', text: 'Camera'},
                {opcode: 'follow',
                    blockType: 'command',
                    text: 'camera: [MODE] [OBJ]',
                    arguments: {MODE: {type: 'string', menu: 'cameraMode', defaultValue: 'follow'},
                        OBJ: {type: 'string', menu: 'targets', defaultValue: '_myself_'}}},
                {opcode: 'setDistance',
                    blockType: 'command',
                    text: 'set camera distance to [V]',
                    arguments: {V: {type: 'number', defaultValue: 600}}},
                {opcode: 'setAngle',
                    blockType: 'command',
                    text: 'set camera angle to [V]',
                    arguments: {V: {type: 'number', defaultValue: 30}}},
                {opcode: 'turnCamera',
                    blockType: 'command',
                    text: 'turn camera by [V] degrees',
                    arguments: {V: {type: 'number', defaultValue: 15}}},
                {opcode: 'placeCamera',
                    blockType: 'command',
                    text: 'place camera at x: [X] y: [Y] z: [Z]',
                    arguments: {X: {type: 'number', defaultValue: 0},
                        Y: {type: 'number', defaultValue: 300},
                        Z: {type: 'number', defaultValue: 700}}},
                {opcode: 'lookAt',
                    blockType: 'command',
                    text: 'point camera at x: [X] y: [Y] z: [Z]',
                    arguments: {X: {type: 'number', defaultValue: 0},
                        Y: {type: 'number', defaultValue: 0},
                        Z: {type: 'number', defaultValue: 0}}},
                {opcode: 'shake',
                    blockType: 'command',
                    text: 'shake camera [V] for [SECS] secs',
                    arguments: {V: {type: 'number', defaultValue: 10}, SECS: {type: 'number', defaultValue: 0.3}}},
                {opcode: 'setFov',
                    blockType: 'command',
                    text: 'set field of view to [V]',
                    arguments: {V: {type: 'number', defaultValue: 60}}},
                {opcode: 'cameraProp',
                    blockType: 'reporter',
                    text: 'camera [PROP]',
                    arguments: {PROP: {type: 'string', menu: 'camProps', defaultValue: 'direction'}}},
                '---',
                {blockType: 'label', text: 'World'},
                {opcode: 'setSky',
                    blockType: 'command',
                    text: 'set sky color to [C]',
                    arguments: {C: {type: 'color', defaultValue: '#a9d8ff'}}},
                {opcode: 'setTime',
                    blockType: 'command',
                    text: 'set time of day to [V]',
                    arguments: {V: {type: 'number', defaultValue: 18}}},
                {opcode: 'setFog',
                    blockType: 'command',
                    text: 'set fog distance to [V]',
                    arguments: {V: {type: 'number', defaultValue: 2500}}},
                {opcode: 'setSun',
                    blockType: 'command',
                    text: 'set sun brightness to [V] %',
                    arguments: {V: {type: 'number', defaultValue: 100}}},
                '---',
                {blockType: 'label', text: 'Mouse & output'},
                {opcode: 'underMouse', blockType: 'reporter', text: 'object under mouse'},
                {opcode: 'mouseGround',
                    blockType: 'reporter',
                    text: 'mouse point [AXIS]',
                    arguments: {AXIS: {type: 'string', menu: 'xyz', defaultValue: 'x'}}},
                {opcode: 'printOut',
                    blockType: 'command',
                    text: 'print [TEXT]',
                    arguments: {TEXT: {type: 'string', defaultValue: 'Hello!'}}}
            ],
            menus: {
                cameraMode: {acceptReporters: false, items: MODE_ITEMS},
                targets: {acceptReporters: true, items: 'targetsMenu'},
                camProps: {acceptReporters: false, items: ['direction', 'angle', 'distance', 'x', 'y', 'z']},
                xyz: {acceptReporters: false, items: ['x', 'y', 'z']}
            }
        };
    }

    targetsMenu () {
        return objectMenu(this.runtime, [{text: 'myself', value: '_myself_'}]);
    }

    follow (args, util) {
        if (!CAMERA_MODES.includes(args.MODE)) return;
        const t = resolveTarget(this.runtime, util, cast.str(args.OBJ));
        const name = t && !t.isStage ? t.sprite.name : '';
        const cam = getWorld().camera;
        const preset = cam.mode === args.MODE ? {} : MODE_PRESETS[args.MODE];
        updateWorld({camera: Object.assign({mode: args.MODE, target: name}, preset)});
    }

    setDistance (args) {
        updateWorld({camera: {distance: Math.max(10, cast.num(args.V))}});
    }

    setAngle (args) {
        updateWorld({camera: {angle: clamp(cast.num(args.V), -89, 89)}});
    }

    turnCamera (args) {
        updateWorld({camera: {yaw: getWorld().camera.yaw + cast.num(args.V)}});
    }

    placeCamera (args) {
        updateWorld({camera: {mode: 'free', x: cast.num(args.X), y: cast.num(args.Y), z: cast.num(args.Z)}});
    }

    lookAt (args) {
        const cam = getWorld().camera;
        const dx = cast.num(args.X) - cam.x;
        const dy = cast.num(args.Y) - cam.y;
        const dz = cast.num(args.Z) - cam.z;
        const yaw = Math.atan2(dx, -dz) * 180 / Math.PI;
        const pitch = Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI;
        updateWorld({camera: {mode: 'free', yaw, pitch}});
    }

    shake (args) {
        fx.shake = Math.max(0, cast.num(args.V));
        fx.shakeUntil = performance.now() + (Math.max(0, cast.num(args.SECS)) * 1000);
    }

    setFov (args) {
        updateWorld({camera: {fov: clamp(cast.num(args.V), 10, 150)}});
    }

    cameraProp (args) {
        const cam = getWorld().camera;
        const v = {direction: cam.yaw, angle: cam.angle, distance: cam.distance, x: cam.x, y: cam.y, z: cam.z}[
            args.PROP];
        return Math.round((v || 0) * 100) / 100;
    }

    setSky (args) {
        updateWorld({sky: cast.str(args.C)});
    }

    setTime (args) {
        updateWorld({time: ((cast.num(args.V) % 24) + 24) % 24});
    }

    setFog (args) {
        const v = Math.max(0, cast.num(args.V));
        updateWorld({fog: v > 0, fogDistance: v || getWorld().fogDistance});
    }

    setSun (args) {
        updateWorld({sun: clamp(cast.num(args.V), 0, 300)});
    }

    underMouse (args, util) {
        const hit = pick(util.ioQuery('mouse', 'getScratchX'), util.ioQuery('mouse', 'getScratchY'));
        return hit && hit.target ? hit.target.sprite.name : '';
    }

    mouseGround (args, util) {
        const hit = pick(util.ioQuery('mouse', 'getScratchX'), util.ioQuery('mouse', 'getScratchY'));
        if (!hit || !hit.point) return '';
        return Math.round(hit.point[{x: 0, y: 1, z: 2}[args.AXIS] || 0]);
    }

    printOut (args) {
        print(cast.str(args.TEXT));
    }
};

/**
 * The compiler only lets a forever loop wait for the next frame when something asked for a redraw.
 * 3D blocks change the world, not the 2D stage, so every command asks for one itself.
 * @param {function} create returns the extension class
 * @return {function} returns the wrapped class
 */
const withRedraw = create => () => {
    const Base = create();
    return class extends Base {
        constructor (runtime) {
            super(runtime);
            this.getInfo().blocks.forEach(block => {
                if (!block || block.blockType !== 'command' || typeof this[block.opcode] !== 'function') return;
                const run = this[block.opcode].bind(this);
                this[block.opcode] = (args, util) => {
                    runtime.requestRedraw();
                    return run(args, util);
                };
            });
        }
    };
};

const SPACE3D_EXTENSIONS = [
    [OBJECT_ID, withRedraw(createObjectBlocks)],
    [PHYSICS_ID, withRedraw(createPhysicsBlocks)],
    [CAMERA_ID, withRedraw(createCameraBlocks)]
];

export {OBJECT_ID, PHYSICS_ID, CAMERA_ID, SPACE3D_EXTENSIONS};

/**
 * Two block categories for how things look while they move:
 * - Animation 3D: plays what you made in the Animate tab (3D objects)
 * - 2.5D: 2D sprites standing in the world
 */
import {cast, clamp, icon, number, objectMenu, text} from './block-tools';
import {findObject, getVm, rt} from './state';
import {findAnim, findJoint, jointsOf} from './rig';
import {isPlayingAnim, modelOf, play, playOnTop, stop} from './animator';

const ANIM_ID = 'cozier3dAnim';
const FLAT_ID = 'cozier3dFlat';

const RUNNER = '<circle cx="22" cy="10" r="3.4" fill="#fff"/><path d="M13 18l6-3 4 3-3 6 5 3v6M20 24l-3 4-6 1M23 18l3 3 4-1" ' +
    'fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>';
const CARD = '<path d="M12 9h16v18H12z" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/>' +
    '<path d="M15 23l4-5 3 3 2-2 2 4" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M8 32h24" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>';

const NONE = {text: '(none)', value: ''};
const orNone = list => (list.length ? list : [NONE]);

/** The object whose blocks are open. */
const openTarget = id => (id && getVm().runtime.getTargetById(id)) || getVm().editingTarget;

const findPart = (target, name) => {
    const model = modelOf(target);
    if (!model) return null;
    return findJoint(model, cast.str(name));
};

/** An expression set of an object's model, by name (any case). */
const findSet = (target, name) => {
    const model = modelOf(target);
    const want = cast.str(name).toLowerCase();
    return model && (model.sets || []).find(s => s.name.toLowerCase() === want);
};

const createAnimationBlocks = () => class Cozier3DAnimation {
    constructor (runtime) {
        this.runtime = runtime;
    }

    getInfo () {
        return {
            id: ANIM_ID,
            name: 'Animation 3D',
            color1: '#c2508f',
            color2: '#ad4780',
            color3: '#943c6d',
            menuIconURI: icon('#c2508f', RUNNER),
            blocks: [
                {opcode: 'play', blockType: 'command', text: 'play animation [ANIM]', arguments: {ANIM: text('walk', 'anims')}},
                {opcode: 'playOnce',
                    blockType: 'command',
                    text: 'play [ANIM] once, on top',
                    arguments: {ANIM: text('attack', 'anims')}},
                {opcode: 'playWait',
                    blockType: 'command',
                    text: 'play [ANIM] once and wait',
                    arguments: {ANIM: text('attack', 'anims')}},
                {opcode: 'stopAll', blockType: 'command', text: 'stop animations'},
                {opcode: 'hitStop', blockType: 'command', text: 'hit stop for [S] seconds', arguments: {S: number(0.08)}},
                {opcode: 'setSpeed', blockType: 'command', text: 'set animation speed to [V] %', arguments: {V: number(100)}},
                {opcode: 'auto',
                    blockType: 'command',
                    text: 'animate by itself: standing [IDLE] walking [WALK] running [RUN] in the air [AIR]',
                    arguments: {IDLE: text('idle', 'anims'),
                        WALK: text('walk', 'anims'),
                        RUN: text('run', 'anims'),
                        AIR: text('jump', 'anims')}},
                '---',
                {opcode: 'bend',
                    blockType: 'command',
                    text: 'bend [PART] tilt [X] turn [Y] roll [Z]',
                    arguments: {PART: text('Head', 'parts'), X: number(0), Y: number(30), Z: number(0)}},
                {opcode: 'hold',
                    blockType: 'command',
                    text: 'attach me to [PART] of [OBJ] at right [X] up [Y] forward [Z]',
                    arguments: {PART: text('Right hand'),
                        OBJ: {type: 'string', menu: 'objects'},
                        X: number(0),
                        Y: number(0),
                        Z: number(0)}},
                {opcode: 'letGo', blockType: 'command', text: 'let go'},
                '---',
                {opcode: 'setExpression',
                    blockType: 'command',
                    text: 'set expression [SET] to [TO]',
                    arguments: {SET: text('Eye', 'sets'), TO: text('Default')}},
                {opcode: 'expression', blockType: 'reporter', text: 'expression [SET]', arguments: {SET: text('Eye', 'sets')}},
                '---',
                {opcode: 'isPlaying', blockType: 'Boolean', text: 'playing [ANIM]?', arguments: {ANIM: text('walk', 'anims')}},
                {opcode: 'current', blockType: 'reporter', text: 'current animation'},
                {opcode: 'whenDone',
                    blockType: 'event',
                    isEdgeActivated: false,
                    text: 'when [ANIM] ends',
                    arguments: {ANIM: text('attack', 'hatAnims')}}
            ],
            menus: {
                anims: {acceptReporters: true, items: 'animsMenu'},
                hatAnims: {acceptReporters: false, items: 'animsMenu'},
                parts: {acceptReporters: true, items: 'partsMenu'},
                sets: {acceptReporters: true, items: 'setsMenu'},
                objects: {acceptReporters: true, items: 'objectsMenu'}
            }
        };
    }

    animsMenu (id) {
        const model = modelOf(openTarget(id));
        return orNone(((model && model.anims) || []).map(a => a.name));
    }

    partsMenu (id) {
        const model = modelOf(openTarget(id));
        return orNone(model ? jointsOf(model).map(p => p.name) : []);
    }

    objectsMenu () {
        return objectMenu(this.runtime);
    }

    play (args, util) {
        if (!modelOf(util.target)) return;
        rt(util.target).auto = null;
        play(util.target, args.ANIM);
    }

    playOnce (args, util) {
        if (modelOf(util.target)) playOnTop(util.target, args.ANIM);
    }

    playWait (args, util) {
        const layer = modelOf(util.target) && playOnTop(util.target, args.ANIM);
        if (!layer) return;
        return new Promise(resolve => {
            layer.done = resolve;
        });
    }

    stopAll (args, util) {
        if (util.target.cozier3d) stop(util.target);
    }

    setSpeed (args, util) {
        if (!util.target.cozier3d) return;
        const r = rt(util.target);
        r.animSpeed = clamp(cast.num(args.V) / 100, 0, 20);
        [r.anim, r.over].forEach(layer => {
            if (layer) layer.speed = r.animSpeed;
        });
    }

    auto (args, util) {
        const model = modelOf(util.target);
        if (!model) return;
        const name = v => (findAnim(model, v) ? cast.str(v) : '');
        const r = rt(util.target);
        const next = {idle: name(args.IDLE), walk: name(args.WALK), run: name(args.RUN), air: name(args.AIR), runAt: 12};
        // Used in a loop it just carries on
        if (r.auto) Object.assign(r.auto, next);
        else r.auto = next;
    }

    bend (args, util) {
        const part = findPart(util.target, args.PART);
        if (!part) return;
        const r = rt(util.target);
        r.bend = Object.assign({}, r.bend, {[part.id]: [cast.num(args.X), cast.num(args.Y), cast.num(args.Z)]});
    }

    hold (args, util) {
        const holder = findObject(this.runtime, cast.str(args.OBJ));
        if (!util.target.cozier3d || !holder || holder === util.target) return;
        rt(util.target).hold = {target: holder,
            part: cast.str(args.PART),
            offset: [cast.num(args.X), cast.num(args.Y), cast.num(args.Z)]};
    }

    letGo (args, util) {
        if (util.target.cozier3d) Object.assign(rt(util.target), {hold: null, onCam: null});
    }

    hitStop (args, util) {
        if (util.target.cozier3d) rt(util.target).stop = clamp(cast.num(args.S), 0, 2);
    }

    setsMenu (id) {
        const model = modelOf(openTarget(id));
        return orNone(((model && model.sets) || []).map(s => s.name));
    }

    setExpression (args, util) {
        const set = findSet(util.target, args.SET);
        if (!set) return;
        const want = cast.str(args.TO).toLowerCase();
        let i = set.items.findIndex(it => it.name.toLowerCase() === want);
        if (i < 0) i = set.items.findIndex(it => it.name.toLowerCase().includes(want) || (it.sub || '').toLowerCase() === want);
        if (i < 0 && /^\d+$/.test(want)) i = Math.min(set.items.length, Math.max(1, Number(want))) - 1;
        if (i < 0) return;
        const r = rt(util.target);
        r.faces = Object.assign({}, r.faces, {[set.name]: i});
    }

    expression (args, util) {
        const set = findSet(util.target, args.SET);
        if (!set) return '';
        const r = util.target.cozier3dRt;
        const i = r && r.faces && r.faces[set.name] !== undefined ? r.faces[set.name] : set.on;
        return set.items[i] ? set.items[i].name : '';
    }

    isPlaying (args, util) {
        return !!util.target.cozier3d && isPlayingAnim(util.target, args.ANIM);
    }

    current (args, util) {
        const r = util.target.cozier3dRt;
        const layer = r && (r.over || (r.anim && !r.anim.ended && r.anim));
        return layer ? layer.name : '';
    }
};

/* ---------- 2.5D ---------- */

const FACE_ITEMS = [
    {text: 'the camera, standing up', value: 'up'},
    {text: 'the camera, fully', value: 'camera'},
    {text: 'where I point', value: 'fixed'}
];
const FLIP_ITEMS = [
    {text: 'when I move left', value: 'walk'},
    {text: 'on', value: 'on'},
    {text: 'off', value: 'off'}
];

const costumeIndex = (target, v) => {
    const i = target.getCostumeIndexByName(cast.str(v));
    return i >= 0 ? i : clamp(Math.round(cast.num(v)) - 1, 0, target.getCostumes().length - 1);
};

const createFlatBlocks = () => class Cozier3DFlat {
    constructor (runtime) {
        this.runtime = runtime;
    }

    getInfo () {
        const costume = () => text('costume1', 'costumes');
        return {
            id: FLAT_ID,
            name: '2.5D',
            color1: '#7a8f2c',
            color2: '#6c7f27',
            color3: '#5b6b21',
            menuIconURI: icon('#7a8f2c', CARD),
            blocks: [
                {opcode: 'face', blockType: 'command', text: 'face [WAY]', arguments: {WAY: text('up', 'faces')}},
                {opcode: 'flip', blockType: 'command', text: 'flip me [WHEN]', arguments: {WHEN: text('walk', 'flips')}},
                {opcode: 'strip',
                    blockType: 'command',
                    text: 'animate costumes [A] to [B], [N] per second',
                    arguments: {A: number(1), B: number(2), N: number(8)}},
                {opcode: 'stopStrip', blockType: 'command', text: 'stop animating costumes'},
                {opcode: 'sides',
                    blockType: 'command',
                    text: 'costumes: front [F] side [S] back [B]',
                    arguments: {F: costume(), S: costume(), B: costume()}},
                {opcode: 'lane', blockType: 'command', text: 'keep me at depth z: [Z]', arguments: {Z: number(0)}},
                {opcode: 'noLane', blockType: 'command', text: 'let me move in depth'}
            ],
            menus: {
                faces: {acceptReporters: false, items: FACE_ITEMS},
                flips: {acceptReporters: false, items: FLIP_ITEMS},
                costumes: {acceptReporters: true, items: 'costumesMenu'}
            }
        };
    }

    costumesMenu (id) {
        const target = openTarget(id);
        return target ? target.getCostumes().map(c => c.name) : [NONE];
    }

    face (args, util) {
        if (util.target.cozier3d) util.target.cozier3d.face = args.WAY;
    }

    flip (args, util) {
        const o = util.target.cozier3d;
        if (!o) return;
        rt(util.target).flipWalk = args.WHEN === 'walk';
        if (args.WHEN !== 'walk') o.flip = args.WHEN === 'on';
    }

    strip (args, util) {
        if (!util.target.cozier3d) return;
        const r = rt(util.target);
        const next = {from: costumeIndex(util.target, args.A), to: costumeIndex(util.target, args.B), speed: cast.num(args.N)};
        // The same again (from a loop) keeps playing
        if (r.strip && r.strip.from === next.from && r.strip.to === next.to) r.strip.speed = next.speed;
        else r.strip = Object.assign(next, {t: 0});
    }

    stopStrip (args, util) {
        if (util.target.cozier3d) rt(util.target).strip = null;
    }

    sides (args, util) {
        if (!util.target.cozier3d) return;
        rt(util.target).sides = {front: costumeIndex(util.target, args.F),
            side: costumeIndex(util.target, args.S),
            back: costumeIndex(util.target, args.B)};
    }

    lane (args, util) {
        if (util.target.cozier3d) rt(util.target).lane = cast.num(args.Z);
    }

    noLane (args, util) {
        if (util.target.cozier3d) rt(util.target).lane = null;
    }
};

export {ANIM_ID, FLAT_ID, createAnimationBlocks, createFlatBlocks};

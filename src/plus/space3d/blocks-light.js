/**
 * Lighting blocks: looks and fades between them, every lighting setting, and lights placed by code (bulbs, spots,
 * panels) that can follow objects. Everything goes back to how it was built when the game stops (state.js snapshot).
 */
import {addLight, findObject, getWorld, removeLight, updateLight, updateLighting, updateWorld} from './state';
import {FADES, LOOKS, SKY_STYLES, lookPatch} from './lighting';
import {cast, clamp, icon, number, objectMenu, text} from './block-tools';

const LIGHT_ID = 'cozier3dLight';
const BULB = '<circle cx="20" cy="17" r="7.5" fill="#fff"/><path d="M16.5 25h7v3.5h-7z" fill="#fff"/>' +
    '<path d="M20 4v3M8 17H5M35 17h-3M11 8l2 2M29 8l-2 2" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>';

/** Settings blocks can set: [menu text, where it lives, key, smallest, biggest]. */
const SETTINGS = [
    ['time of day', 'world', 'time', 0, 24],
    ['sun brightness', 'world', 'sun', 0, 300],
    ['fill light', 'world', 'ambient', 0, 300],
    ['sun path', 'lighting', 'sunTurn', -180, 180],
    ['sun temperature', 'lighting', 'sunKelvin', 0, 40000],
    ['reflections', 'lighting', 'env', 0, 300],
    ['haze', 'lighting', 'haze', 0, 100],
    ['fog distance', 'world', 'fogDistance', 50, 100000],
    ['shadow softness', 'lighting', 'shadowSoft', 0, 100],
    ['exposure', 'lighting', 'exposure', 10, 300],
    ['bloom', 'lighting', 'bloom', 0, 200],
    ['ambient occlusion', 'lighting', 'ao', 0, 100],
    ['saturation', 'lighting', 'saturation', 0, 200],
    ['contrast', 'lighting', 'contrast', 50, 150],
    ['warmth', 'lighting', 'warmth', -100, 100],
    ['vignette', 'lighting', 'vignette', 0, 100]
];

/** A light's numbers: [menu text, key, smallest, biggest]. */
const LIGHT_PROPS = [
    ['brightness', 'power', 0, 1000],
    ['reach', 'range', 10, 20000],
    ['temperature', 'kelvin', 0, 40000],
    ['cone', 'cone', 1, 89],
    ['edge', 'soft', 0, 100],
    ['flicker', 'flicker', 0, 100],
    ['x', 'x', -1e6, 1e6],
    ['y', 'y', -1e6, 1e6],
    ['z', 'z', -1e6, 1e6],
    ['turn', 'yaw', -1e6, 1e6],
    ['tilt', 'pitch', -90, 90]
];

const SWITCHES = [['sun', 'sunOn'], ['sky light', 'skyOn'], ['fog', 'fog'], ['shadows', 'shadows']];
const KINDS = [['bulb', 'point'], ['spot', 'spot'], ['panel', 'area']];

const settingOf = name => SETTINGS.find(s => s[0] === String(name).toLowerCase());
const readSetting = s => (s[1] === 'world' ? getWorld()[s[2]] : getWorld().lighting[s[2]]);
const writeSetting = (s, v) => {
    const value = s[2] === 'time' ? ((v % 24) + 24) % 24 : clamp(v, s[3], s[4]);
    if (s[1] === 'world') updateWorld({[s[2]]: value});
    else updateLighting({[s[2]]: value});
};
const lightOf = name => getWorld().lighting.lights.find(l => l.name === name || l.id === name) || null;
const propOf = name => LIGHT_PROPS.find(p => p[0] === String(name).toLowerCase());

/* ---------- Fading from one look to another ---------- */

let fade = null;
const lerpTime = (a, b, k) => {
    let d = b - a;
    if (d > 12) d -= 24;
    if (d < -12) d += 24;
    return (((a + (d * k)) % 24) + 24) % 24;
};
const COLORS = ['sky', 'horizon'];
const mixHex = (a, b, k) => {
    const pa = parseInt(String(a).slice(1), 16);
    const pb = parseInt(String(b).slice(1), 16);
    if (!Number.isFinite(pa) || !Number.isFinite(pb)) return k < 0.5 ? a : b;
    const c = [16, 8, 0].map(sh => {
        const x = (pa >> sh) & 255;
        return Math.round(x + ((((pb >> sh) & 255) - x) * k));
    });
    return `#${c.map(n => n.toString(16).padStart(2, '0')).join('')}`;
};
const step = () => {
    if (!fade) return;
    const k = Math.min(1, (performance.now() - fade.start) / fade.ms);
    const e = k * k * (3 - (2 * k));
    const world = {};
    const lighting = {};
    FADES.world.forEach(key => {
        if (fade.to.world[key] === undefined) return;
        world[key] = key === 'time' ? lerpTime(fade.from.world[key], fade.to.world[key], e) :
            fade.from.world[key] + ((fade.to.world[key] - fade.from.world[key]) * e);
    });
    COLORS.forEach(key => {
        if (fade.to.world[key] !== undefined) world[key] = mixHex(fade.from.world[key], fade.to.world[key], e);
    });
    FADES.lighting.forEach(key => {
        if (fade.to.lighting[key] === undefined) return;
        lighting[key] = fade.from.lighting[key] + ((fade.to.lighting[key] - fade.from.lighting[key]) * e);
    });
    updateWorld(Object.assign(world, {lighting: Object.assign({}, getWorld().lighting, lighting)}));
    if (k >= 1) {
        // Land exactly on the look
        updateWorld(Object.assign({}, fade.patch.world, {lighting: fade.patch.lighting}));
        fade = null;
        return;
    }
    requestAnimationFrame(step);
};

const createLightBlocks = () => class Cozier3DLighting {
    constructor (runtime) {
        this.runtime = runtime;
        runtime.on('PROJECT_STOP_ALL', () => {
            fade = null;
        });
    }

    getInfo () {
        return {
            id: LIGHT_ID,
            name: 'Lighting',
            color1: '#d99a1e',
            color2: '#c2891a',
            color3: '#a87616',
            menuIconURI: icon('#d99a1e', BULB),
            blocks: [
                {blockType: 'label', text: 'Look'},
                {opcode: 'setLook',
                    blockType: 'command',
                    text: 'set lighting look to [LOOK]',
                    arguments: {LOOK: text('golden', 'looks')}},
                {opcode: 'fadeLook',
                    blockType: 'command',
                    text: 'fade lighting to [LOOK] over [SECS] seconds',
                    arguments: {LOOK: text('night', 'looks'), SECS: number(3)}},
                '---',
                {blockType: 'label', text: 'Sun, sky and camera'},
                {opcode: 'setSetting',
                    blockType: 'command',
                    text: 'set [SETTING] to [V]',
                    arguments: {SETTING: text('time of day', 'settings'), V: number(18)}},
                {opcode: 'changeSetting',
                    blockType: 'command',
                    text: 'change [SETTING] by [V]',
                    arguments: {SETTING: text('time of day', 'settings'), V: number(0.5)}},
                {opcode: 'setting',
                    blockType: 'reporter',
                    text: '[SETTING]',
                    arguments: {SETTING: text('time of day', 'settings')}},
                {opcode: 'turnSwitch',
                    blockType: 'command',
                    text: 'turn [WHAT] [ON]',
                    arguments: {WHAT: text('fog', 'switches'), ON: text('on', 'onOff')}},
                {opcode: 'setSky',
                    blockType: 'command',
                    text: 'set sky style to [STYLE]',
                    arguments: {STYLE: text('atmosphere', 'skies')}},
                '---',
                {blockType: 'label', text: 'Lights'},
                {opcode: 'addLight',
                    blockType: 'command',
                    text: 'add [KIND] light [NAME] at x: [X] y: [Y] z: [Z]',
                    arguments: {KIND: text('point', 'kinds'),
                        NAME: text('Torch'),
                        X: number(0),
                        Y: number(150),
                        Z: number(0)}},
                {opcode: 'turnLight',
                    blockType: 'command',
                    text: 'turn light [LIGHT] [ON]',
                    arguments: {LIGHT: text('', 'lights'), ON: text('on', 'onOff')}},
                {opcode: 'setLight',
                    blockType: 'command',
                    text: 'set light [LIGHT] [PROP] to [V]',
                    arguments: {LIGHT: text('', 'lights'), PROP: text('brightness', 'lightProps'), V: number(150)}},
                {opcode: 'changeLight',
                    blockType: 'command',
                    text: 'change light [LIGHT] [PROP] by [V]',
                    arguments: {LIGHT: text('', 'lights'), PROP: text('brightness', 'lightProps'), V: number(10)}},
                {opcode: 'colorLight',
                    blockType: 'command',
                    text: 'set light [LIGHT] color to [C]',
                    arguments: {LIGHT: text('', 'lights'), C: {type: 'color', defaultValue: '#ffb45e'}}},
                {opcode: 'aimLight',
                    blockType: 'command',
                    text: 'point light [LIGHT] at x: [X] y: [Y] z: [Z]',
                    arguments: {LIGHT: text('', 'lights'), X: number(0), Y: number(0), Z: number(0)}},
                {opcode: 'followLight',
                    blockType: 'command',
                    text: 'make light [LIGHT] follow [OBJ]',
                    arguments: {LIGHT: text('', 'lights'), OBJ: text('_myself_', 'targets')}},
                {opcode: 'removeLight',
                    blockType: 'command',
                    text: 'remove light [LIGHT]',
                    arguments: {LIGHT: text('', 'lights')}},
                {opcode: 'lightProp',
                    blockType: 'reporter',
                    text: 'light [LIGHT] [PROP]',
                    arguments: {LIGHT: text('', 'lights'), PROP: text('brightness', 'lightProps')}},
                {opcode: 'lightIsOn',
                    blockType: 'Boolean',
                    text: 'light [LIGHT] is on?',
                    arguments: {LIGHT: text('', 'lights')}}
            ],
            menus: {
                looks: {acceptReporters: true, items: Object.keys(LOOKS).map(id => ({text: LOOKS[id].name, value: id}))},
                settings: {acceptReporters: true, items: SETTINGS.map(s => s[0])},
                switches: {acceptReporters: false, items: SWITCHES.map(s => s[0])},
                onOff: {acceptReporters: true, items: ['on', 'off']},
                skies: {acceptReporters: true, items: SKY_STYLES.map(([value, name]) => ({text: name, value}))},
                kinds: {acceptReporters: true, items: KINDS.map(([name, value]) => ({text: name, value}))},
                lights: {acceptReporters: true, items: 'lightsMenu'},
                lightProps: {acceptReporters: true, items: LIGHT_PROPS.map(p => p[0])},
                targets: {acceptReporters: true, items: 'targetsMenu'}
            }
        };
    }

    lightsMenu () {
        const names = getWorld().lighting.lights.map(l => l.name);
        return names.length ? names : [{text: '(no lights yet)', value: ''}];
    }

    targetsMenu () {
        return objectMenu(this.runtime, [{text: 'myself', value: '_myself_'}, {text: 'nothing', value: ''}]);
    }

    lookId (name) {
        const v = cast.str(name).toLowerCase();
        return Object.keys(LOOKS).find(id => id === v || LOOKS[id].name.toLowerCase() === v) || null;
    }

    setLook (args) {
        const id = this.lookId(args.LOOK);
        fade = null;
        const patch = id && lookPatch(id, getWorld());
        if (patch) updateWorld(Object.assign({}, patch.world, {lighting: patch.lighting}));
    }

    fadeLook (args) {
        const id = this.lookId(args.LOOK);
        const patch = id && lookPatch(id, getWorld());
        if (!patch) return;
        const secs = Math.max(0, cast.num(args.SECS));
        const now = getWorld();
        // Settings that can't fade (sky style, tone...) change at once
        const jumps = {};
        Object.keys(LOOKS[id].lighting).forEach(k => {
            if (typeof LOOKS[id].lighting[k] !== 'number') jumps[k] = LOOKS[id].lighting[k];
        });
        if (LOOKS[id].world.fog !== undefined) updateWorld({fog: LOOKS[id].world.fog});
        updateLighting(jumps);
        if (!secs) {
            this.setLook(args);
            return;
        }
        fade = {start: performance.now(),
            ms: secs * 1000,
            from: {world: Object.assign({}, now), lighting: Object.assign({}, now.lighting)},
            to: {world: patch.world, lighting: LOOKS[id].lighting},
            patch};
        requestAnimationFrame(step);
    }

    setSetting (args) {
        const s = settingOf(args.SETTING);
        if (s) writeSetting(s, cast.num(args.V));
    }

    changeSetting (args) {
        const s = settingOf(args.SETTING);
        if (s) writeSetting(s, readSetting(s) + cast.num(args.V));
    }

    setting (args) {
        const s = settingOf(args.SETTING);
        return s ? Math.round(readSetting(s) * 100) / 100 : 0;
    }

    turnSwitch (args) {
        const s = SWITCHES.find(([name]) => name === args.WHAT);
        if (!s) return;
        const on = cast.str(args.ON) !== 'off';
        if (s[1] === 'fog' || s[1] === 'shadows') updateWorld({[s[1]]: on});
        else updateLighting({[s[1]]: on});
    }

    setSky (args) {
        const v = cast.str(args.STYLE).toLowerCase();
        const style = SKY_STYLES.find(([id, name]) => id === v || name.toLowerCase() === v);
        if (style) updateLighting({sky: style[0]});
    }

    addLight (args) {
        const v = cast.str(args.KIND).toLowerCase();
        const kind = (KINDS.find(([name, id]) => name === v || id === v) || KINDS[0])[1];
        const name = cast.str(args.NAME) || 'Light';
        const at = {x: cast.num(args.X), y: cast.num(args.Y), z: cast.num(args.Z)};
        // Adding one that's already there moves it instead
        if (lightOf(name)) updateLight(name, at);
        else addLight(kind, Object.assign({name}, at));
    }

    turnLight (args) {
        updateLight(cast.str(args.LIGHT), {on: cast.str(args.ON) !== 'off'});
    }

    setLight (args) {
        const p = propOf(args.PROP);
        if (p) updateLight(cast.str(args.LIGHT), {[p[1]]: clamp(cast.num(args.V), p[2], p[3])});
    }

    changeLight (args) {
        const p = propOf(args.PROP);
        const l = lightOf(cast.str(args.LIGHT));
        if (p && l) updateLight(l.id, {[p[1]]: clamp(l[p[1]] + cast.num(args.V), p[2], p[3])});
    }

    colorLight (args) {
        updateLight(cast.str(args.LIGHT), {color: cast.str(args.C), kelvin: 0});
    }

    aimLight (args) {
        const l = lightOf(cast.str(args.LIGHT));
        if (!l) return;
        const dx = cast.num(args.X) - l.x;
        const dy = cast.num(args.Y) - l.y;
        const dz = cast.num(args.Z) - l.z;
        updateLight(l.id, {yaw: Math.atan2(dx, -dz) * 180 / Math.PI,
            pitch: Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI});
    }

    followLight (args, util) {
        const name = cast.str(args.OBJ);
        let follow = '';
        if (name === '_myself_') follow = util.target.cozier3d ? util.target.sprite.name : '';
        else if (findObject(this.runtime, name)) follow = name;
        const l = lightOf(cast.str(args.LIGHT));
        if (!l) return;
        // Starting to follow: stay just above it. Stopping: stay where it is now.
        updateLight(l.id, follow ? {follow, x: 0, y: 120, z: 0} : {follow: ''});
    }

    removeLight (args) {
        const l = lightOf(cast.str(args.LIGHT));
        if (l) removeLight(l.id);
    }

    lightProp (args) {
        const p = propOf(args.PROP);
        const l = lightOf(cast.str(args.LIGHT));
        if (!p || !l) return 0;
        return Math.round(l[p[1]] * 100) / 100;
    }

    lightIsOn (args) {
        const l = lightOf(cast.str(args.LIGHT));
        return !!(l && l.on);
    }
};

export {LIGHT_ID, createLightBlocks};

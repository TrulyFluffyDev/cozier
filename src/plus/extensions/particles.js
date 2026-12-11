/**
 * Particles & Light blocks. They use the particle types of the project, which are designed in the Particles tab,
 * and play them with the same engine as the tab's preview. Drawn by the renderer on its own pen-layer surface,
 * so they show on the stage, in screenshots and the player.
 */
import {normalize, update, look, emit, spawn, hexToRGB} from '../particles/engine';
import {getVersion, resolveType, typeNames, installSaveHook} from '../particles/types';
import {getSpace, pointer} from '../space3d/state';

const EXTENSION_ID = 'cozierParticles';

const ICON = `data:image/svg+xml;base64,${btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
    '<circle cx="20" cy="20" r="20" fill="#e0a43a"/>' +
    '<circle cx="20" cy="22" r="6" fill="#fff"/><circle cx="11" cy="13" r="2.5" fill="#fff" opacity=".8"/>' +
    '<circle cx="29" cy="12" r="2" fill="#fff" opacity=".7"/><circle cx="30" cy="27" r="3" fill="#fff" opacity=".6"/>' +
    '<circle cx="12" cy="29" r="1.8" fill="#fff" opacity=".7"/></svg>'
)}`;

const NONE = '(none yet)'; // the project has no particles: make them in the Particles tab

/** Where a sprite is on the screen, also when it stands in the 3D world. Null behind the camera. */
const onScreen = target => {
    if (!target || target.isStage) return [0, 0];
    return getSpace() === '3d' && target.cozier3d ? pointer.screen(target.cozier3d) : [target.x, target.y];
};

const PROPS = {
    'rate': 'rate',
    'speed': 'speed',
    'spread': 'spread',
    'direction': 'direction',
    'lifetime': 'life',
    'size': 'size',
    'end size': 'endSize',
    'gravity': 'gravity',
    'wind': 'wind',
    'opacity': 'opacity'
};

const createParticles = vm => {
    class Particles {
        constructor (runtime) {
            this.runtime = runtime;
            this.emitters = new Map();
            this.lights = new Map();
            this.particles = [];
            this.overrides = new Map();
            this.cache = new Map();
            this.cacheVersion = -1;
            this.darkness = 0;
            this.skin = null;
            this.last = 0;
            if (vm) installSaveHook(vm);
            runtime.on('BEFORE_EXECUTE', () => this.step());
            runtime.on('PROJECT_STOP_ALL', () => this.reset());
        }

        getInfo () {
            const TYPE = {type: 'string', menu: 'types', defaultValue: typeNames(this.runtime)[0] || NONE};
            const XY = {X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: 0}};
            return {
                id: EXTENSION_ID,
                name: 'Particles',
                color1: '#e0a43a',
                color2: '#c99132',
                color3: '#ad7c2a',
                menuIconURI: ICON,
                blockIconURI: ICON,
                blocks: [
                    {opcode: 'startOnMe', blockType: 'command', text: 'start [TYPE] particles on me', arguments: {TYPE}},
                    {opcode: 'startAt', blockType: 'command', text: 'start [TYPE] particles at x: [X] y: [Y]', arguments: Object.assign({TYPE}, XY)},
                    {opcode: 'burstOnMe', blockType: 'command', text: 'burst [COUNT] [TYPE] particles on me', arguments: {COUNT: {type: 'number', defaultValue: 30}, TYPE}},
                    {opcode: 'burstAt', blockType: 'command', text: 'burst [COUNT] [TYPE] particles at x: [X] y: [Y]', arguments: Object.assign({COUNT: {type: 'number', defaultValue: 30}, TYPE}, XY)},
                    {opcode: 'stopType', blockType: 'command', text: 'stop [TYPE] particles', arguments: {TYPE}},
                    {opcode: 'stopAll', blockType: 'command', text: 'stop all particles'},
                    {opcode: 'clear', blockType: 'command', text: 'clear particles'},
                    '---',
                    {opcode: 'setProp', blockType: 'command', text: 'set [PROP] of [TYPE] particles to [VALUE]', arguments: {PROP: {type: 'string', menu: 'prop', defaultValue: 'rate'}, TYPE, VALUE: {type: 'number', defaultValue: 40}}},
                    {opcode: 'setColors', blockType: 'command', text: 'set colors of [TYPE] particles from [C1] to [C2]', arguments: {TYPE, C1: {type: 'color', defaultValue: '#ffd166'}, C2: {type: 'color', defaultValue: '#ff6b3d'}}},
                    {opcode: 'count', blockType: 'reporter', text: 'particle count'},
                    '---',
                    {blockType: 'label', text: 'Light'},
                    {opcode: 'setDarkness', blockType: 'command', text: 'set darkness to [D] %', arguments: {D: {type: 'number', defaultValue: 60}}},
                    {opcode: 'setLight', blockType: 'command', text: 'light [NAME] at x: [X] y: [Y] radius [R] color [C]', arguments: {NAME: {type: 'string', defaultValue: 'torch'}, X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: 0}, R: {type: 'number', defaultValue: 90}, C: {type: 'color', defaultValue: '#ffd9a0'}}},
                    {opcode: 'attachLight', blockType: 'command', text: 'attach light [NAME] to me', arguments: {NAME: {type: 'string', defaultValue: 'torch'}}},
                    {opcode: 'removeLight', blockType: 'command', text: 'remove light [NAME]', arguments: {NAME: {type: 'string', defaultValue: 'torch'}}}
                ],
                menus: {
                    types: {acceptReporters: true, items: 'typeMenu'},
                    prop: {acceptReporters: false, items: Object.keys(PROPS)}
                }
            };
        }

        typeMenu () {
            const names = typeNames(this.runtime);
            return names.length ? names : [NONE];
        }

        ensureSkin () {
            const r = this.runtime.renderer;
            if (!r) return null;
            if (this.skin === null) {
                this.skin = r.createPenSkin();
                this.drawable = r.createDrawable('pen');
                r.updateDrawableSkinId(this.drawable, this.skin);
            }
            return r;
        }

        settings (type) {
            const name = String(type);
            if (this.cacheVersion !== getVersion()) {
                this.cache.clear();
                this.cacheVersion = getVersion();
            }
            if (!this.cache.has(name)) {
                const found = resolveType(this.runtime, name);
                this.cache.set(name, found && normalize(Object.assign({}, found, this.overrides.get(name))));
            }
            return this.cache.get(name);
        }

        start (type, follow, x, y) {
            const name = String(type);
            const s = this.settings(name);
            if (!s) return;
            const key = `${name}|${follow ? follow.id : '@'}`;
            let e = this.emitters.get(key);
            if (!e) {
                e = {type: name, follow: follow, x, y, acc: 0, count: 0};
                this.emitters.set(key, e);
            }
            e.x = x;
            e.y = y;
            e.running = true;
            for (let i = 0; i < s.burst; i++) this.particles.push(Object.assign(spawn(s, x, y), {owner: e}));
        }

        startOnMe ({TYPE}, util) {
            const t = util.target;
            const at = onScreen(t) || [1e6, 1e6];
            this.start(TYPE, t.isStage ? null : t, at[0], at[1]);
        }

        startAt ({TYPE, X, Y}) {
            this.start(TYPE, null, Number(X) || 0, Number(Y) || 0);
        }

        burst (count, type, x, y) {
            const s = this.settings(type);
            if (!s) return;
            const n = Math.min(1000, Math.max(0, Math.round(Number(count) || 0)));
            for (let i = 0; i < n; i++) this.particles.push(spawn(s, x, y));
        }

        burstOnMe ({COUNT, TYPE}, util) {
            const at = onScreen(util.target);
            if (at) this.burst(COUNT, TYPE, at[0], at[1]);
        }

        burstAt ({COUNT, TYPE, X, Y}) {
            this.burst(COUNT, TYPE, Number(X) || 0, Number(Y) || 0);
        }

        stopType ({TYPE}) {
            this.emitters.forEach((e, key) => {
                if (e.type === String(TYPE)) this.emitters.delete(key);
            });
        }

        stopAll () {
            this.emitters.clear();
        }

        clear () {
            this.particles = [];
        }

        setProp ({PROP, TYPE, VALUE}) {
            const key = PROPS[PROP];
            if (!key) return;
            const name = String(TYPE);
            this.overrides.set(name, Object.assign({}, this.overrides.get(name), {[key]: Number(VALUE) || 0}));
            this.cache.delete(name);
        }

        setColors ({TYPE, C1, C2}) {
            const name = String(TYPE);
            this.overrides.set(name, Object.assign({}, this.overrides.get(name), {color: C1, endColor: C2}));
            this.cache.delete(name);
        }

        count () {
            return this.particles.length;
        }

        setDarkness ({D}) {
            this.darkness = Math.max(0, Math.min(100, Number(D) || 0));
        }

        setLight ({NAME, X, Y, R, C}) {
            const prev = this.lights.get(String(NAME));
            this.lights.set(String(NAME), {
                x: Number(X) || 0,
                y: Number(Y) || 0,
                r: Math.max(1, Number(R) || 1),
                color: C,
                follow: prev ? prev.follow : null
            });
        }

        attachLight ({NAME}, util) {
            const follow = util.target.isStage ? null : util.target;
            const l = this.lights.get(String(NAME));
            if (l) l.follow = follow;
            else this.lights.set(String(NAME), {x: 0, y: 0, r: 90, color: '#ffd9a0', follow});
        }

        removeLight ({NAME}) {
            this.lights.delete(String(NAME));
        }

        reset () {
            this.emitters.clear();
            this.lights.clear();
            this.overrides.clear();
            this.cache.clear();
            this.particles = [];
            this.darkness = 0;
            if (this.skin !== null && this.runtime.renderer) this.runtime.renderer.penClear(this.skin);
        }

        step () {
            const now = performance.now();
            const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
            this.last = now;
            if (!this.emitters.size && !this.particles.length && !this.lights.size && !this.darkness) {
                if (this.dirty && this.skin !== null) this.runtime.renderer.penClear(this.skin);
                this.dirty = false;
                return;
            }
            const r = this.ensureSkin();
            if (!r) return;
            this.dirty = true;
            const alive = t => t && this.runtime.targets.indexOf(t) !== -1;

            this.emitters.forEach(e => {
                e.count = 0;
            });
            this.particles.forEach(p => {
                if (p.owner) p.owner.count++;
            });
            this.emitters.forEach((e, key) => {
                if (e.follow) {
                    if (!alive(e.follow)) {
                        this.emitters.delete(key);
                        return;
                    }
                    const at = onScreen(e.follow);
                    if (!at) return;
                    [e.x, e.y] = at;
                }
                const s = this.settings(e.type);
                if (s) emit(e, s, e.x, e.y, dt, this.particles);
                else this.emitters.delete(key); // deleted in the tab meanwhile
            });
            this.particles = update(this.particles, dt);

            r.penClear(this.skin);
            const w = this.runtime.stageWidth || 480;
            const h = this.runtime.stageHeight || 360;
            if (this.darkness) {
                r.penLine(this.skin, {diameter: Math.hypot(w, h), color4f: [0.02, 0.03, 0.06, this.darkness / 100]}, -1, 0, 1, 0);
            }
            this.lights.forEach(l => {
                if (l.follow && alive(l.follow)) {
                    const at = onScreen(l.follow);
                    if (!at) return;
                    [l.x, l.y] = at;
                }
                const [cr, cg, cb] = hexToRGB(l.color);
                const glowAlpha = 0.07 + ((this.darkness / 100) * 0.05);
                for (let i = 6; i >= 1; i--) {
                    r.penPoint(this.skin, {diameter: l.r * 2 * (i / 6), color4f: [cr, cg, cb, glowAlpha]}, l.x, l.y);
                }
            });
            this.particles.forEach(p => {
                if (Math.abs(p.x) > w || Math.abs(p.y) > h) return;
                const {size, rgba} = look(p);
                if (rgba[3] <= 0) return;
                if (p.s.glow) {
                    r.penPoint(this.skin, {diameter: size * 3, color4f: [rgba[0], rgba[1], rgba[2], rgba[3] * 0.2]}, p.x, p.y);
                }
                if (p.s.shape === 'streak') {
                    r.penLine(this.skin, {diameter: size, color4f: rgba}, p.px, p.py, p.x, p.y);
                } else {
                    r.penPoint(this.skin, {diameter: size, color4f: rgba}, p.x, p.y);
                }
            });
        }
    }
    return Particles;
};

export {EXTENSION_ID, createParticles};

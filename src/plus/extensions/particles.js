/**
 * "Particles & Light" extension: particle emitters (sparks, smoke, dust, magic) plus soft 2D
 * lights over an adjustable darkness. Drawn by the renderer on its own pen-layer surface, so it
 * shows on the stage, in screenshots and in the player.
 */

const EXTENSION_ID = 'cozierParticles';

const ICON = `data:image/svg+xml;base64,${btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
    '<circle cx="20" cy="20" r="20" fill="#e0a43a"/>' +
    '<circle cx="20" cy="22" r="6" fill="#fff"/><circle cx="11" cy="13" r="2.5" fill="#fff" opacity=".8"/>' +
    '<circle cx="29" cy="12" r="2" fill="#fff" opacity=".7"/><circle cx="30" cy="27" r="3" fill="#fff" opacity=".6"/>' +
    '<circle cx="12" cy="29" r="1.8" fill="#fff" opacity=".7"/></svg>'
)}`;

const hexToRGB = hex => {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(String(hex));
    return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [1, 1, 1];
};

const PRESETS = {
    sparks: {rate: 40, speed: 6, spread: 60, life: 0.6, size: 4, endSize: 1, gravity: -0.25, color: '#ffd166', endColor: '#ff6b3d', glow: true},
    smoke: {rate: 12, speed: 1.2, spread: 30, life: 2, size: 14, endSize: 40, gravity: 0.03, color: '#9aa1ad', endColor: '#5b6270', glow: false},
    dust: {rate: 20, speed: 1.5, spread: 180, life: 0.8, size: 5, endSize: 2, gravity: 0, color: '#c8b394', endColor: '#c8b394', glow: false},
    magic: {rate: 30, speed: 2, spread: 360, life: 1.2, size: 5, endSize: 0, gravity: 0.02, color: '#a8cdf5', endColor: '#c2569b', glow: true},
    rain: {rate: 80, speed: 9, spread: 4, life: 1.2, size: 2, endSize: 2, gravity: -0.1, color: '#8ccaf2', endColor: '#8ccaf2', glow: false},
    fire: {rate: 50, speed: 2.5, spread: 25, life: 0.9, size: 12, endSize: 2, gravity: 0.08, color: '#ffcf5a', endColor: '#e8452c', glow: true}
};

const createParticles = () => {
    class Particles {
        constructor (runtime) {
            this.runtime = runtime;
            this.emitters = new Map();
            this.lights = new Map();
            this.particles = [];
            this.darkness = 0;
            this.skin = null;
            this.last = 0;
            runtime.on('BEFORE_EXECUTE', () => this.step());
            runtime.on('PROJECT_STOP_ALL', () => this.reset());
        }

        getInfo () {
            const NAME = {type: 'string', defaultValue: 'sparks'};
            return {
                id: EXTENSION_ID,
                name: 'Particles & Light',
                color1: '#e0a43a',
                color2: '#c99132',
                color3: '#ad7c2a',
                menuIconURI: ICON,
                blockIconURI: ICON,
                blocks: [
                    {blockType: 'label', text: 'Particles'},
                    {opcode: 'makeEmitter', blockType: 'command', text: 'make emitter [NAME] like [PRESET]', arguments: {NAME, PRESET: {type: 'string', menu: 'preset', defaultValue: 'sparks'}}},
                    {opcode: 'attach', blockType: 'command', text: 'attach emitter [NAME] to me', arguments: {NAME}},
                    {opcode: 'moveEmitter', blockType: 'command', text: 'move emitter [NAME] to x: [X] y: [Y]', arguments: {NAME, X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: 0}}},
                    {opcode: 'setRunning', blockType: 'command', text: '[ACTION] emitter [NAME]', arguments: {ACTION: {type: 'string', menu: 'action', defaultValue: 'start'}, NAME}},
                    {opcode: 'burst', blockType: 'command', text: 'burst [COUNT] particles from [NAME]', arguments: {COUNT: {type: 'number', defaultValue: 30}, NAME}},
                    {opcode: 'setProp', blockType: 'command', text: 'set [PROP] of emitter [NAME] to [VALUE]', arguments: {PROP: {type: 'string', menu: 'prop', defaultValue: 'rate'}, NAME, VALUE: {type: 'number', defaultValue: 40}}},
                    {opcode: 'setColors', blockType: 'command', text: 'set colors of emitter [NAME] from [C1] to [C2]', arguments: {NAME, C1: {type: 'color', defaultValue: '#ffd166'}, C2: {type: 'color', defaultValue: '#ff6b3d'}}},
                    {opcode: 'setGlow', blockType: 'command', text: 'set glow of emitter [NAME] [ONOFF]', arguments: {NAME, ONOFF: {type: 'string', menu: 'onoff', defaultValue: 'on'}}},
                    {opcode: 'deleteEmitter', blockType: 'command', text: 'delete emitter [NAME]', arguments: {NAME}},
                    {opcode: 'count', blockType: 'reporter', text: 'particle count'},
                    '---',
                    {blockType: 'label', text: 'Light'},
                    {opcode: 'setDarkness', blockType: 'command', text: 'set darkness to [D] %', arguments: {D: {type: 'number', defaultValue: 60}}},
                    {opcode: 'setLight', blockType: 'command', text: 'light [NAME] at x: [X] y: [Y] radius [R] color [C]', arguments: {NAME: {type: 'string', defaultValue: 'torch'}, X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: 0}, R: {type: 'number', defaultValue: 90}, C: {type: 'color', defaultValue: '#ffd9a0'}}},
                    {opcode: 'attachLight', blockType: 'command', text: 'attach light [NAME] to me', arguments: {NAME: {type: 'string', defaultValue: 'torch'}}},
                    {opcode: 'removeLight', blockType: 'command', text: 'remove light [NAME]', arguments: {NAME: {type: 'string', defaultValue: 'torch'}}}
                ],
                menus: {
                    preset: {acceptReporters: true, items: Object.keys(PRESETS)},
                    action: {acceptReporters: false, items: ['start', 'stop']},
                    prop: {acceptReporters: false, items: ['rate', 'speed', 'spread', 'direction', 'life', 'size', 'end size', 'gravity', 'opacity']},
                    onoff: {acceptReporters: false, items: ['on', 'off']}
                }
            };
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

        emitter (name, create) {
            const key = String(name);
            if (!this.emitters.has(key) && create) {
                this.emitters.set(key, Object.assign(
                    {x: 0, y: 0, direction: 90, opacity: 100, running: true, acc: 0, follow: null},
                    PRESETS.sparks
                ));
            }
            return this.emitters.get(key) || null;
        }

        makeEmitter ({NAME, PRESET}, util) {
            const e = this.emitter(NAME, true);
            Object.assign(e, PRESETS[PRESET] || PRESETS.sparks, {running: true});
            if (util.target && !util.target.isStage) {
                e.x = util.target.x;
                e.y = util.target.y;
            }
        }

        attach ({NAME}, util) {
            this.emitter(NAME, true).follow = util.target.isStage ? null : util.target;
        }

        moveEmitter ({NAME, X, Y}) {
            const e = this.emitter(NAME, true);
            e.follow = null;
            e.x = Number(X) || 0;
            e.y = Number(Y) || 0;
        }

        setRunning ({ACTION, NAME}) {
            this.emitter(NAME, true).running = ACTION === 'start';
        }

        burst ({COUNT, NAME}) {
            const e = this.emitter(NAME, true);
            const n = Math.min(500, Math.max(0, Math.round(Number(COUNT) || 0)));
            for (let i = 0; i < n; i++) this.spawn(e);
        }

        setProp ({PROP, NAME, VALUE}) {
            const e = this.emitter(NAME, true);
            const v = Number(VALUE) || 0;
            const key = {'end size': 'endSize'}[PROP] || PROP;
            e[key] = key === 'rate' ? Math.min(300, Math.max(0, v)) : v;
        }

        setColors ({NAME, C1, C2}) {
            Object.assign(this.emitter(NAME, true), {color: C1, endColor: C2});
        }

        setGlow ({NAME, ONOFF}) {
            this.emitter(NAME, true).glow = ONOFF === 'on';
        }

        deleteEmitter ({NAME}) {
            this.emitters.delete(String(NAME));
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
            const l = this.lights.get(String(NAME));
            if (l) l.follow = util.target.isStage ? null : util.target;
            else this.lights.set(String(NAME), {x: 0, y: 0, r: 90, color: '#ffd9a0', follow: util.target.isStage ? null : util.target});
        }

        removeLight ({NAME}) {
            this.lights.delete(String(NAME));
        }

        spawn (e) {
            if (this.particles.length > 2000) return;
            const angle = (90 - (e.direction + ((Math.random() - 0.5) * e.spread))) * Math.PI / 180;
            const speed = e.speed * (0.6 + (Math.random() * 0.8));
            this.particles.push({
                x: e.x,
                y: e.y,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                age: 0,
                life: Math.max(0.05, e.life * (0.7 + (Math.random() * 0.6))),
                e
            });
        }

        reset () {
            this.emitters.clear();
            this.lights.clear();
            this.particles = [];
            this.darkness = 0;
            if (this.skin !== null && this.runtime.renderer) this.runtime.renderer.penClear(this.skin);
        }

        step () {
            const now = performance.now();
            const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
            this.last = now;
            if (!this.emitters.size && !this.particles.length && !this.lights.size && !this.darkness) return;
            const r = this.ensureSkin();
            if (!r) return;
            const alive = t => t && this.runtime.targets.indexOf(t) !== -1;

            this.emitters.forEach(e => {
                if (e.follow) {
                    if (alive(e.follow)) {
                        e.x = e.follow.x;
                        e.y = e.follow.y;
                    } else {
                        e.running = false;
                    }
                }
                if (!e.running) return;
                e.acc += dt * e.rate;
                while (e.acc >= 1) {
                    e.acc -= 1;
                    this.spawn(e);
                }
            });

            r.penClear(this.skin);
            const w = this.runtime.stageWidth || 480;
            const h = this.runtime.stageHeight || 360;
            if (this.darkness) {
                r.penLine(this.skin, {diameter: Math.hypot(w, h), color4f: [0.02, 0.03, 0.06, this.darkness / 100]}, -1, 0, 1, 0);
            }
            this.lights.forEach(l => {
                if (l.follow && alive(l.follow)) {
                    l.x = l.follow.x;
                    l.y = l.follow.y;
                }
                const [cr, cg, cb] = hexToRGB(l.color);
                const glowAlpha = 0.07 + ((this.darkness / 100) * 0.05);
                for (let i = 6; i >= 1; i--) {
                    r.penPoint(this.skin, {diameter: l.r * 2 * (i / 6), color4f: [cr, cg, cb, glowAlpha]}, l.x, l.y);
                }
            });

            const frame = dt * 30; // velocities are per frame at 30 fps, like Scratch motion
            this.particles = this.particles.filter(p => {
                p.age += dt;
                if (p.age >= p.life) return false;
                p.vy += p.e.gravity * frame;
                p.x += p.vx * frame;
                p.y += p.vy * frame;
                const k = p.age / p.life;
                const a = hexToRGB(p.e.color);
                const b = hexToRGB(p.e.endColor);
                const color = [a[0] + ((b[0] - a[0]) * k), a[1] + ((b[1] - a[1]) * k), a[2] + ((b[2] - a[2]) * k)];
                const alpha = (1 - k) * (p.e.opacity / 100);
                const size = Math.max(0.5, p.e.size + ((p.e.endSize - p.e.size) * k));
                if (p.e.glow) r.penPoint(this.skin, {diameter: size * 3, color4f: [color[0], color[1], color[2], alpha * 0.2]}, p.x, p.y);
                r.penPoint(this.skin, {diameter: size, color4f: [color[0], color[1], color[2], alpha]}, p.x, p.y);
                return Math.abs(p.x) < w && Math.abs(p.y) < h;
            });
        }
    }
    return Particles;
};

export {EXTENSION_ID, createParticles};

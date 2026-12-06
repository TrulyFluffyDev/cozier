/**
 * "Animation" extension: named animation clips instead of "next costume" loops, frame events,
 * fades between clips, and smooth tweening with easing for position, size, direction and effects.
 */

const EXTENSION_ID = 'cozierAnimation';

const ICON = `data:image/svg+xml;base64,${btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
    '<circle cx="20" cy="20" r="20" fill="#c2569b"/>' +
    '<rect x="6" y="10" width="10" height="20" rx="2" fill="#fff" opacity=".45"/>' +
    '<rect x="15" y="10" width="10" height="20" rx="2" fill="#fff" opacity=".7"/>' +
    '<rect x="24" y="10" width="10" height="20" rx="2" fill="#fff"/>' +
    '<path d="M27 16l5 4-5 4z" fill="#c2569b"/></svg>'
)}`;

const EASES = {
    'linear': t => t,
    'ease in': t => t * t * t,
    'ease out': t => 1 - Math.pow(1 - t, 3),
    'ease in-out': t => (t < 0.5 ? 4 * t * t * t : 1 - (Math.pow((-2 * t) + 2, 3) / 2)),
    'back': t => {
        const c = 1.70158;
        return 1 + ((c + 1) * Math.pow(t - 1, 3)) + (c * Math.pow(t - 1, 2));
    },
    'bounce': t => {
        const n = 7.5625;
        const d = 2.75;
        if (t < 1 / d) return n * t * t;
        if (t < 2 / d) return (n * (t -= 1.5 / d) * t) + 0.75;
        if (t < 2.5 / d) return (n * (t -= 2.25 / d) * t) + 0.9375;
        return (n * (t -= 2.625 / d) * t) + 0.984375;
    },
    'elastic': t => (t === 0 || t === 1 ? t :
        (Math.pow(2, -10 * t) * Math.sin(((t * 10) - 0.75) * ((2 * Math.PI) / 3))) + 1)
};

const PROPS = ['x', 'y', 'size', 'direction', 'ghost', 'brightness', 'color'];

const getProp = (t, p) => {
    if (p === 'x') return t.x;
    if (p === 'y') return t.y;
    if (p === 'size') return t.size;
    if (p === 'direction') return t.direction;
    return t.effects[p] || 0;
};

const setProp = (t, p, v) => {
    if (p === 'x') t.setXY(v, t.y);
    else if (p === 'y') t.setXY(t.x, v);
    else if (p === 'size') t.setSize(v);
    else if (p === 'direction') t.setDirection(v);
    else t.setEffect(p, v);
};

// "1-4, 6, 8-7" -> [0,1,2,3,5,7,6] (costume indexes)
const parseFrames = spec => {
    const frames = [];
    String(spec).split(',')
        .forEach(part => {
            const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
            if (!m) return;
            const a = Number(m[1]);
            const b = m[2] ? Number(m[2]) : a;
            const step = a <= b ? 1 : -1;
            for (let i = a; step > 0 ? i <= b : i >= b; i += step) frames.push(i - 1);
        });
    return frames;
};

const createAnimation = () => {
    class Animation {
        constructor (runtime) {
            this.runtime = runtime;
            this.clips = new WeakMap(); // sprite -> Map(name -> {frames, fps})
            this.state = new WeakMap(); // target -> playback state
            this.playing = new Set();
            this.tweens = [];
            this.last = 0;
            runtime.on('BEFORE_EXECUTE', () => this.tick());
            runtime.on('PROJECT_STOP_ALL', () => this.stopAll());
        }

        getInfo () {
            const CLIP = {type: 'string', defaultValue: 'walk'};
            return {
                id: EXTENSION_ID,
                name: 'Animation',
                color1: '#c2569b',
                color2: '#ad4a8a',
                color3: '#963e77',
                menuIconURI: ICON,
                blockIconURI: ICON,
                blocks: [
                    {blockType: 'label', text: 'Clips'},
                    {opcode: 'defineFromNames', blockType: 'command', text: 'make clip [CLIP] from costumes named [PREFIX] at [FPS] fps', arguments: {CLIP, PREFIX: {type: 'string', defaultValue: 'walk'}, FPS: {type: 'number', defaultValue: 12}}},
                    {opcode: 'defineFromFrames', blockType: 'command', text: 'make clip [CLIP] from costumes [FRAMES] at [FPS] fps', arguments: {CLIP, FRAMES: {type: 'string', defaultValue: '1-4'}, FPS: {type: 'number', defaultValue: 12}}},
                    {opcode: 'play', blockType: 'command', text: 'play clip [CLIP] [MODE]', arguments: {CLIP, MODE: {type: 'string', menu: 'mode', defaultValue: 'looping'}}},
                    {opcode: 'playAndWait', blockType: 'command', text: 'play clip [CLIP] once and wait', arguments: {CLIP}},
                    {opcode: 'fadeInto', blockType: 'command', text: 'fade into clip [CLIP] over [SECS] secs', arguments: {CLIP, SECS: {type: 'number', defaultValue: 0.2}}},
                    {opcode: 'stop', blockType: 'command', text: 'stop animation'},
                    {opcode: 'setSpeed', blockType: 'command', text: 'set animation speed to [SPEED] %', arguments: {SPEED: {type: 'number', defaultValue: 100}}},
                    {opcode: 'goToFrame', blockType: 'command', text: 'go to frame [FRAME] of clip', arguments: {FRAME: {type: 'number', defaultValue: 1}}},
                    {opcode: 'currentClip', blockType: 'reporter', text: 'current clip'},
                    {opcode: 'currentFrame', blockType: 'reporter', text: 'clip frame'},
                    {opcode: 'isPlaying', blockType: 'Boolean', text: 'clip [CLIP] playing?', arguments: {CLIP}},
                    {opcode: 'whenFrame', blockType: 'hat', isEdgeActivated: true, text: 'when clip [CLIP] reaches frame [FRAME]', arguments: {CLIP, FRAME: {type: 'number', defaultValue: 3}}},
                    {opcode: 'whenFinished', blockType: 'hat', isEdgeActivated: true, text: 'when clip [CLIP] finishes', arguments: {CLIP}},
                    '---',
                    {blockType: 'label', text: 'Tweening'},
                    {opcode: 'tween', blockType: 'command', text: 'tween [PROP] to [VALUE] in [SECS] secs [EASE]', arguments: {PROP: {type: 'string', menu: 'prop', defaultValue: 'size'}, VALUE: {type: 'number', defaultValue: 150}, SECS: {type: 'number', defaultValue: 0.5}, EASE: {type: 'string', menu: 'ease', defaultValue: 'ease out'}}},
                    {opcode: 'tweenXY', blockType: 'command', text: 'tween to x: [X] y: [Y] in [SECS] secs [EASE]', arguments: {X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: 0}, SECS: {type: 'number', defaultValue: 1}, EASE: {type: 'string', menu: 'ease', defaultValue: 'ease in-out'}}},
                    {opcode: 'tweenNoWait', blockType: 'command', text: 'start tween [PROP] to [VALUE] in [SECS] secs [EASE]', arguments: {PROP: {type: 'string', menu: 'prop', defaultValue: 'ghost'}, VALUE: {type: 'number', defaultValue: 100}, SECS: {type: 'number', defaultValue: 0.5}, EASE: {type: 'string', menu: 'ease', defaultValue: 'linear'}}},
                    {opcode: 'stopTweens', blockType: 'command', text: 'stop my tweens'},
                    {opcode: 'ease', blockType: 'reporter', text: 'ease [EASE] at [T] %', arguments: {EASE: {type: 'string', menu: 'ease', defaultValue: 'ease out'}, T: {type: 'number', defaultValue: 50}}}
                ],
                menus: {
                    mode: {acceptReporters: false, items: ['looping', 'once', 'ping-pong']},
                    prop: {acceptReporters: true, items: PROPS},
                    ease: {acceptReporters: true, items: Object.keys(EASES)}
                }
            };
        }

        clipsOf (target) {
            if (!this.clips.has(target.sprite)) this.clips.set(target.sprite, new Map());
            return this.clips.get(target.sprite);
        }

        stateOf (target) {
            if (!this.state.has(target)) this.state.set(target, {clip: '', frame: 0, mode: 'looping', dir: 1, acc: 0, speed: 1, playing: false, finished: ''});
            return this.state.get(target);
        }

        defineFromNames ({CLIP, PREFIX, FPS}, util) {
            const prefix = String(PREFIX).toLowerCase();
            const frames = [];
            util.target.getCostumes().forEach((c, i) => {
                if (c.name.toLowerCase().startsWith(prefix)) frames.push(i);
            });
            this.clipsOf(util.target).set(String(CLIP), {frames, fps: Number(FPS) || 12});
        }

        defineFromFrames ({CLIP, FRAMES, FPS}, util) {
            const count = util.target.getCostumes().length;
            const frames = parseFrames(FRAMES).filter(i => i >= 0 && i < count);
            this.clipsOf(util.target).set(String(CLIP), {frames, fps: Number(FPS) || 12});
        }

        start (target, name, mode) {
            const clip = this.clipsOf(target).get(String(name));
            if (!clip || !clip.frames.length) return null;
            const s = this.stateOf(target);
            Object.assign(s, {clip: String(name), frame: 0, mode, dir: 1, acc: 0, playing: true, finished: ''});
            target.setCostume(clip.frames[0]);
            this.playing.add(target);
            return s;
        }

        play ({CLIP, MODE}, util) {
            const s = this.stateOf(util.target);
            if (s.playing && s.clip === String(CLIP) && s.mode === MODE) return; // keep going, don't restart
            this.start(util.target, CLIP, MODE);
        }

        playAndWait ({CLIP}, util) {
            const s = this.start(util.target, CLIP, 'once');
            if (!s) return;
            return new Promise(resolve => {
                s.onFinish = resolve;
            });
        }

        fadeInto ({CLIP, SECS}, util) {
            const t = util.target;
            const half = Math.max(0, Number(SECS) || 0) / 2;
            const ghost = getProp(t, 'ghost');
            return this.addTween(t, 'ghost', Math.min(100, ghost + 60), half, EASES.linear).then(() => {
                this.start(t, CLIP, 'looping');
                return this.addTween(t, 'ghost', ghost, half, EASES.linear);
            });
        }

        stop (args, util) {
            const s = this.stateOf(util.target);
            s.playing = false;
            this.playing.delete(util.target);
        }

        setSpeed ({SPEED}, util) {
            this.stateOf(util.target).speed = Math.max(0, Number(SPEED) || 0) / 100;
        }

        goToFrame ({FRAME}, util) {
            const s = this.stateOf(util.target);
            const clip = this.clipsOf(util.target).get(s.clip);
            if (!clip || !clip.frames.length) return;
            s.frame = Math.max(0, Math.min(clip.frames.length - 1, Math.round(Number(FRAME)) - 1));
            util.target.setCostume(clip.frames[s.frame]);
        }

        currentClip (args, util) {
            return this.stateOf(util.target).clip;
        }

        currentFrame (args, util) {
            return this.stateOf(util.target).frame + 1;
        }

        isPlaying ({CLIP}, util) {
            const s = this.stateOf(util.target);
            return s.playing && s.clip === String(CLIP);
        }

        whenFrame ({CLIP, FRAME}, util) {
            const s = this.stateOf(util.target);
            return s.playing && s.clip === String(CLIP) && s.frame + 1 === Math.round(Number(FRAME));
        }

        whenFinished ({CLIP}, util) {
            return this.stateOf(util.target).finished === String(CLIP);
        }

        addTween (target, prop, to, secs, ease) {
            this.tweens.filter(tw => tw.target === target && tw.prop === prop).forEach(tw => this.endTween(tw));
            return new Promise(resolve => {
                this.tweens.push({
                    target,
                    prop,
                    from: getProp(target, prop),
                    to: Number(to) || 0,
                    dur: Math.max(0, Number(secs) || 0) * 1000,
                    ease,
                    start: performance.now(),
                    resolve
                });
            });
        }

        endTween (tw) {
            this.tweens.splice(this.tweens.indexOf(tw), 1);
            tw.resolve();
        }

        tween ({PROP, VALUE, SECS, EASE}, util) {
            if (PROPS.indexOf(PROP) === -1) return;
            return this.addTween(util.target, PROP, VALUE, SECS, EASES[EASE] || EASES.linear);
        }

        tweenNoWait (args, util) {
            this.tween(args, util);
        }

        tweenXY ({X, Y, SECS, EASE}, util) {
            const ease = EASES[EASE] || EASES.linear;
            return Promise.all([
                this.addTween(util.target, 'x', X, SECS, ease),
                this.addTween(util.target, 'y', Y, SECS, ease)
            ]);
        }

        stopTweens (args, util) {
            this.tweens.filter(tw => tw.target === util.target).forEach(tw => this.endTween(tw));
        }

        ease ({EASE, T}) {
            return Math.round((EASES[EASE] || EASES.linear)(Math.max(0, Math.min(100, Number(T) || 0)) / 100) * 10000) / 100;
        }

        stopAll () {
            this.tweens.slice().forEach(tw => this.endTween(tw));
            this.playing.forEach(t => {
                this.stateOf(t).playing = false;
            });
            this.playing.clear();
        }

        tick () {
            const now = performance.now();
            const dt = this.last ? Math.min(0.25, (now - this.last) / 1000) : 0;
            this.last = now;
            const alive = t => this.runtime.targets.indexOf(t) !== -1;

            this.tweens.slice().forEach(tw => {
                if (!alive(tw.target)) return this.endTween(tw);
                const k = tw.dur ? Math.min(1, (now - tw.start) / tw.dur) : 1;
                setProp(tw.target, tw.prop, tw.from + ((tw.to - tw.from) * tw.ease(k)));
                if (k >= 1) this.endTween(tw);
            });

            this.playing.forEach(target => {
                const s = this.stateOf(target);
                const clip = this.clipsOf(target).get(s.clip);
                if (!alive(target) || !clip || !s.playing) {
                    this.playing.delete(target);
                    return;
                }
                s.acc += dt * clip.fps * s.speed;
                while (s.acc >= 1 && s.playing) {
                    s.acc -= 1;
                    const n = clip.frames.length;
                    let next = s.frame + s.dir;
                    if (next >= n || next < 0) {
                        if (s.mode === 'looping') next = (next + n) % n;
                        else if (s.mode === 'ping-pong' && n > 1) {
                            s.dir = -s.dir;
                            next = s.frame + s.dir;
                        } else {
                            s.playing = false;
                            s.finished = s.clip;
                            this.playing.delete(target);
                            if (s.onFinish) s.onFinish();
                            s.onFinish = null;
                            break;
                        }
                    }
                    s.frame = next;
                    target.setCostume(clip.frames[s.frame]);
                }
            });
        }
    }
    return Animation;
};

export {EXTENSION_ID, createAnimation};

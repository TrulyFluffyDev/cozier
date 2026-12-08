/**
 * Shared particle engine: the Particles tab preview and the Particles blocks run the exact same
 * simulation, so what you design is what plays on the stage.
 * Coordinates are Scratch stage units (y up); velocities are per frame at 30 fps.
 */

const DEFAULTS = {
    rate: 30, // particles per second while running
    burst: 0, // extra particles emitted at once when started
    max: 600, // most particles alive for one emitter
    life: 1, // seconds
    lifeVar: 30, // %
    speed: 3,
    speedVar: 40, // %
    direction: 90, // Scratch direction: 90 = right, 0 = up
    spread: 60, // degrees
    gravity: 0, // + pulls down
    wind: 0, // + pushes right
    drag: 0, // % speed lost per frame
    areaW: 0, // spawn area size around the emitter
    areaH: 0,
    size: 6,
    endSize: 1,
    sizeVar: 20, // %
    color: '#ffd166',
    endColor: '#ff6b3d',
    hueVar: 0, // degrees of random hue shift per particle
    opacity: 100,
    endOpacity: 0,
    glow: true,
    shape: 'dot' // 'dot' | 'streak'
};

const PRESETS = {
    sparks: {rate: 40, speed: 6, direction: 0, spread: 60, life: 0.6, size: 4, endSize: 1, gravity: 0.25, color: '#ffd166', endColor: '#ff6b3d', glow: true, shape: 'streak'},
    fire: {rate: 50, speed: 2.5, direction: 0, spread: 25, life: 0.9, size: 12, endSize: 2, gravity: -0.08, color: '#ffcf5a', endColor: '#e8452c', glow: true, areaW: 14},
    smoke: {rate: 12, speed: 1.2, direction: 0, spread: 30, life: 2, size: 14, endSize: 40, gravity: -0.03, color: '#9aa1ad', endColor: '#5b6270', opacity: 60, glow: false},
    magic: {rate: 30, speed: 2, spread: 360, life: 1.2, size: 5, endSize: 0, gravity: -0.02, color: '#a8cdf5', endColor: '#c2569b', hueVar: 30, glow: true},
    dust: {rate: 20, speed: 1.5, spread: 180, life: 0.8, size: 5, endSize: 2, color: '#c8b394', endColor: '#c8b394', glow: false},
    rain: {rate: 80, speed: 9, direction: 180, spread: 4, life: 1.2, size: 2, endSize: 2, gravity: 0.1, color: '#8ccaf2', endColor: '#8ccaf2', opacity: 80, endOpacity: 80, glow: false, shape: 'streak', areaW: 480},
    snow: {rate: 25, speed: 1, direction: 180, spread: 40, life: 6, size: 4, endSize: 4, sizeVar: 50, gravity: 0.01, wind: 0.02, color: '#ffffff', endColor: '#e6f1ff', opacity: 95, endOpacity: 60, glow: false, areaW: 480},
    confetti: {rate: 0, burst: 80, speed: 8, direction: 0, spread: 70, life: 2.2, size: 5, endSize: 5, gravity: 0.3, drag: 2, color: '#ff5e7e', endColor: '#ff5e7e', hueVar: 180, endOpacity: 60, glow: false},
    bubbles: {rate: 6, speed: 1.2, direction: 0, spread: 30, life: 3, size: 6, endSize: 14, sizeVar: 40, gravity: -0.02, color: '#bfe6ff', endColor: '#e8f6ff', opacity: 70, endOpacity: 0, glow: true, areaW: 60},
    healing: {rate: 18, speed: 1.4, direction: 0, spread: 20, life: 1.4, size: 6, endSize: 0, color: '#7de3a0', endColor: '#d9ffe6', glow: true, areaW: 40}
};

const hexToRGB = hex => {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(String(hex));
    return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [1, 1, 1];
};

// Rotate an RGB color around the gray axis (cheap hue shift)
const shiftHue = ([r, g, b], degrees) => {
    if (!degrees) return [r, g, b];
    const a = degrees * Math.PI / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const k = (1 - cos) / 3;
    const s = Math.sqrt(1 / 3) * sin;
    const clamp = v => Math.max(0, Math.min(1, v));
    return [
        clamp((r * (cos + k)) + (g * (k - s)) + (b * (k + s))),
        clamp((r * (k + s)) + (g * (cos + k)) + (b * (k - s))),
        clamp((r * (k - s)) + (g * (k + s)) + (b * (cos + k)))
    ];
};

const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
};

/**
 * Fill in defaults and pre-compute colors.
 * @param {object} settings particle settings (partial)
 * @returns {object} complete settings
 */
const normalize = settings => {
    const s = Object.assign({}, DEFAULTS);
    Object.keys(DEFAULTS).forEach(key => {
        if (!settings || typeof settings[key] === 'undefined') return;
        const d = DEFAULTS[key];
        if (typeof d === 'number') s[key] = num(settings[key], d);
        else if (typeof d === 'boolean') s[key] = settings[key] === true || settings[key] === 'true';
        else s[key] = String(settings[key]);
    });
    s.rate = Math.max(0, Math.min(500, s.rate));
    s.max = Math.max(1, Math.min(3000, s.max));
    s.life = Math.max(0.05, s.life);
    s.rgb0 = hexToRGB(s.color);
    s.rgb1 = hexToRGB(s.endColor);
    return s;
};

const vary = (value, percent) => value * (1 + (((Math.random() * 2) - 1) * percent / 100));

/**
 * Create one particle.
 * @param {object} s normalized settings
 * @param {number} x emitter x
 * @param {number} y emitter y
 * @returns {object} particle
 */
const spawn = (s, x, y) => {
    const angle = (90 - (s.direction + ((Math.random() - 0.5) * s.spread))) * Math.PI / 180;
    const speed = Math.max(0, vary(s.speed, s.speedVar));
    const hue = s.hueVar ? ((Math.random() * 2) - 1) * s.hueVar : 0;
    const size = Math.max(0, vary(1, s.sizeVar));
    const px = x + ((Math.random() - 0.5) * s.areaW);
    const py = y + ((Math.random() - 0.5) * s.areaH);
    return {
        x: px,
        y: py,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        px,
        py,
        age: 0,
        life: Math.max(0.05, vary(s.life, s.lifeVar)),
        k: size,
        c0: shiftHue(s.rgb0, hue),
        c1: shiftHue(s.rgb1, hue),
        s
    };
};

/**
 * Advance particles.
 * @param {object[]} list particles
 * @param {number} dt seconds
 * @returns {object[]} the particles still alive
 */
const update = (list, dt) => {
    const frame = dt * 30;
    return list.filter(p => {
        p.age += dt;
        if (p.age >= p.life) return false;
        const s = p.s;
        if (s.drag) {
            const keep = Math.pow(1 - Math.min(0.99, s.drag / 100), frame);
            p.vx *= keep;
            p.vy *= keep;
        }
        p.vy -= s.gravity * frame;
        p.vx += s.wind * frame;
        p.px = p.x;
        p.py = p.y;
        p.x += p.vx * frame;
        p.y += p.vy * frame;
        return Math.abs(p.x) < 2000 && Math.abs(p.y) < 2000;
    });
};

/**
 * What a particle looks like right now.
 * @param {object} p particle
 * @returns {{size: number, rgba: number[]}} size in stage units, color 0-1
 */
const look = p => {
    const t = p.age / p.life;
    const s = p.s;
    const mix = (a, b) => a + ((b - a) * t);
    return {
        size: Math.max(0.5, mix(s.size, s.endSize) * p.k),
        rgba: [
            mix(p.c0[0], p.c1[0]),
            mix(p.c0[1], p.c1[1]),
            mix(p.c0[2], p.c1[2]),
            Math.max(0, Math.min(1, mix(s.opacity, s.endOpacity) / 100))
        ]
    };
};

/**
 * Emit for one emitter for dt seconds.
 * @param {{acc: number, count: number}} e emitter state
 * @param {object} s normalized settings
 * @param {number} x emitter x
 * @param {number} y emitter y
 * @param {number} dt seconds
 * @param {object[]} out list to push new particles into
 */
const emit = (e, s, x, y, dt, out) => {
    e.acc = (e.acc || 0) + (dt * s.rate);
    while (e.acc >= 1) {
        e.acc -= 1;
        if ((e.count || 0) < s.max) out.push(Object.assign(spawn(s, x, y), {owner: e}));
    }
};

export {DEFAULTS, PRESETS, normalize, spawn, update, look, emit, hexToRGB};

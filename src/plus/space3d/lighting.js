/**
 * Lighting settings of a 3D project, kept in the world settings as `world.lighting` (the sun, fill light, time of
 * day and fog stay where they were in the world settings). Plain data only: light-rig.js and post.js turn it into
 * three.js lights and screen effects, lighting-view.jsx edits it and blocks-light.js changes it from code.
 */

const LIGHT_KINDS = ['point', 'spot', 'area'];
const LIGHT_NAMES = {point: 'Bulb', spot: 'Spot', area: 'Panel'};
const SKY_STYLES = [['gradient', 'Gradient'], ['atmosphere', 'Real sky'], ['studio', 'Studio']];
const TONES = [['aces', 'Filmic (ACES)'], ['agx', 'Natural (AgX)'], ['neutral', 'Neutral'], ['cineon', 'Cineon'],
    ['none', 'None']];
const PATTERNS = [['none', 'None'], ['window', 'Window'], ['blinds', 'Blinds'], ['leaves', 'Leaves'], ['dots', 'Dots']];
const SHADOW_QUALITY = [['low', 'Low'], ['high', 'High'], ['ultra', 'Ultra']];
const FOG_KINDS = [['distance', 'Distance'], ['haze', 'Haze']];

const LIGHTING_DEFAULTS = {
    sky: 'gradient',
    sunOn: true,
    skyOn: true,
    haze: 35, // how hazy the real sky is
    env: 100, // light and reflections from the sky, %
    sunTurn: 0, // which way the sun travels, degrees
    sunKelvin: 0, // 0: follows the time of day
    shadowSoft: 25,
    shadowQuality: 'high',
    shadowRange: 1400,
    fogKind: 'distance',
    fogColor: '', // '': the sky's
    tone: 'aces',
    exposure: 100,
    bloom: 0,
    bloomThreshold: 85,
    bloomRadius: 40,
    ao: 0,
    saturation: 100,
    contrast: 100,
    warmth: 0,
    vignette: 0,
    lights: []
};

const LIGHT_DEFAULTS = {
    kind: 'point',
    name: 'Light',
    on: true,
    color: '#ffffff',
    kelvin: 0, // 0: use the color
    power: 100,
    range: 600,
    x: 0,
    y: 200,
    z: 0,
    yaw: 0,
    pitch: -60,
    cone: 40,
    soft: 40,
    width: 200,
    height: 100,
    shadows: false,
    pattern: 'none',
    flicker: 0,
    follow: '' // an object's name: placed relative to it
};

const NUMBERS = ['haze', 'env', 'sunTurn', 'sunKelvin', 'shadowSoft', 'shadowRange', 'exposure', 'bloom',
    'bloomThreshold', 'bloomRadius', 'ao', 'saturation', 'contrast', 'warmth', 'vignette'];
const LIGHT_NUMBERS = ['kelvin', 'power', 'range', 'x', 'y', 'z', 'yaw', 'pitch', 'cone', 'soft', 'width', 'height',
    'flicker'];

const pick = (value, list, fallback) => (list.some(([id]) => id === value) ? value : fallback);
const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

let nextId = 1;
const newId = () => `light${Date.now().toString(36)}${(nextId++).toString(36)}`;

const normalizeLight = raw => {
    const l = Object.assign({}, LIGHT_DEFAULTS, raw || {});
    LIGHT_NUMBERS.forEach(k => {
        l[k] = num(l[k], LIGHT_DEFAULTS[k]);
    });
    if (!LIGHT_KINDS.includes(l.kind)) l.kind = 'point';
    l.id = typeof l.id === 'string' && l.id ? l.id : newId();
    l.name = String(l.name || LIGHT_NAMES[l.kind]);
    l.on = l.on !== false;
    l.shadows = !!l.shadows;
    l.pattern = pick(l.pattern, PATTERNS, 'none');
    l.follow = typeof l.follow === 'string' ? l.follow : '';
    return l;
};

const normalizeLighting = raw => {
    const g = Object.assign({}, LIGHTING_DEFAULTS, raw || {});
    NUMBERS.forEach(k => {
        g[k] = num(g[k], LIGHTING_DEFAULTS[k]);
    });
    g.sky = pick(g.sky, SKY_STYLES, 'gradient');
    g.tone = pick(g.tone, TONES, 'aces');
    g.shadowQuality = pick(g.shadowQuality, SHADOW_QUALITY, 'high');
    g.fogKind = pick(g.fogKind, FOG_KINDS, 'distance');
    g.sunOn = g.sunOn !== false;
    g.skyOn = g.skyOn !== false;
    g.lights = Array.isArray(g.lights) ? g.lights.filter(l => l && typeof l === 'object').map(normalizeLight) : [];
    return g;
};

/**
 * The color of light at a temperature, like a photographer's white balance: 1900K candle, 2700K bulb, 5500K sun,
 * 6500K cloudy sky, 10000K blue hour.
 * @param {number} kelvin temperature
 * @return {string} hex color
 */
const kelvinToHex = kelvin => {
    const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
    const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
    const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
    const g = t <= 66 ? (99.4708025861 * Math.log(t)) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    let b = 255;
    if (t < 66) b = t <= 19 ? 0 : (138.5177312231 * Math.log(t - 10)) - 305.0447927307;
    return `#${[r, g, b].map(v => clamp(v).toString(16)
        .padStart(2, '0')).join('')}`;
};

/** The color a light shines with. */
const lightColor = l => (l.kelvin > 0 ? kelvinToHex(l.kelvin) : l.color);

/* ---------- Looks: one click sets the mood (world settings and screen effects, never the lights you placed) ---- */

const LOOKS = {
    day: {name: 'Day',
        world: {time: 13, sun: 100, ambient: 60, sky: '#a9d8ff', horizon: '#eef6ff', fog: true, fogDistance: 4000},
        lighting: {sky: 'gradient',
            tone: 'aces',
            exposure: 100,
            bloom: 0,
            ao: 25,
            saturation: 100,
            contrast: 100,
            warmth: 0,
            vignette: 0,
            fogKind: 'distance',
            env: 100,
            sunKelvin: 0}},
    golden: {name: 'Golden hour',
        world: {time: 17.6, sun: 120, ambient: 55, sky: '#8fb8ff', horizon: '#ffd2a1', fog: true, fogDistance: 3500},
        lighting: {sky: 'atmosphere',
            haze: 55,
            tone: 'aces',
            exposure: 105,
            bloom: 30,
            bloomThreshold: 75,
            ao: 30,
            saturation: 110,
            contrast: 105,
            warmth: 25,
            vignette: 20,
            fogKind: 'haze',
            env: 100,
            sunKelvin: 0}},
    overcast: {name: 'Overcast',
        world: {time: 12, sun: 25, ambient: 110, sky: '#b9c2cc', horizon: '#dfe3e8', fog: true, fogDistance: 2500},
        lighting: {sky: 'gradient',
            tone: 'agx',
            exposure: 110,
            bloom: 0,
            ao: 45,
            saturation: 85,
            contrast: 95,
            warmth: -5,
            vignette: 10,
            fogKind: 'haze',
            env: 120,
            sunKelvin: 6500}},
    night: {name: 'Night',
        world: {time: 23, sun: 20, ambient: 40, sky: '#1b2a4a', horizon: '#33456b', fog: true, fogDistance: 3000},
        lighting: {sky: 'gradient',
            tone: 'aces',
            exposure: 125,
            bloom: 45,
            bloomThreshold: 70,
            ao: 35,
            saturation: 90,
            contrast: 105,
            warmth: -15,
            vignette: 30,
            fogKind: 'haze',
            env: 60,
            sunKelvin: 9000}},
    studio: {name: 'Studio',
        world: {time: 12, sun: 70, ambient: 45, fog: false},
        lighting: {sky: 'studio',
            tone: 'neutral',
            exposure: 100,
            bloom: 0,
            ao: 40,
            saturation: 100,
            contrast: 100,
            warmth: 0,
            vignette: 0,
            env: 140,
            sunKelvin: 5600}},
    neon: {name: 'Neon',
        world: {time: 22, sun: 0, ambient: 25, sky: '#160f2e', horizon: '#3a1d5c', fog: true, fogDistance: 2500},
        lighting: {sky: 'gradient',
            tone: 'agx',
            exposure: 120,
            bloom: 75,
            bloomThreshold: 55,
            bloomRadius: 60,
            ao: 30,
            saturation: 125,
            contrast: 110,
            warmth: -10,
            vignette: 25,
            fogKind: 'haze',
            env: 50,
            sunKelvin: 0}},
    horror: {name: 'Horror',
        world: {time: 1, sun: 10, ambient: 18, sky: '#0d1014', horizon: '#252b30', fog: true, fogDistance: 1200},
        lighting: {sky: 'gradient',
            tone: 'aces',
            exposure: 115,
            bloom: 20,
            bloomThreshold: 80,
            ao: 60,
            saturation: 55,
            contrast: 115,
            warmth: -20,
            vignette: 65,
            fogKind: 'haze',
            env: 30,
            sunKelvin: 0}}
};

/* ---------- Editing ---------- */

/** What a look changes, as patches for the world and its lighting. */
const lookPatch = (id, world) => {
    const look = LOOKS[id];
    if (!look) return null;
    return {world: look.world, lighting: Object.assign({}, world.lighting, look.lighting)};
};

/** The number settings of the world and its lighting that can fade from one look to another. */
const FADES = {world: ['time', 'sun', 'ambient', 'fogDistance'], lighting: NUMBERS};

/** Editor-only: one channel lit on its own ("solo"), to see what a light does. Not saved. */
let solo = null;
const soloListeners = new Set();
const getSolo = () => solo;
const setSolo = id => {
    solo = solo === id ? null : id;
    soloListeners.forEach(f => f(solo));
};
const subscribeSolo = f => {
    soloListeners.add(f);
    return () => soloListeners.delete(f);
};

export {
    FADES,
    FOG_KINDS,
    LIGHTING_DEFAULTS,
    LIGHT_DEFAULTS,
    LIGHT_KINDS,
    LIGHT_NAMES,
    LIGHT_NUMBERS,
    LOOKS,
    NUMBERS as LIGHTING_NUMBERS,
    PATTERNS,
    SHADOW_QUALITY,
    SKY_STYLES,
    TONES,
    getSolo,
    kelvinToHex,
    lightColor,
    lookPatch,
    newId,
    normalizeLight,
    normalizeLighting,
    setSolo,
    subscribeSolo
};

/**
 * Spaces: a project is either 2D (classic Scratch) or 3D.
 *
 * In a 3D project every sprite that has 3D data (`target.cozier3d`) is an Object in the world;
 * other sprites stay 2D and draw on top as the HUD. Object data lives on the target, so it
 * behaves like a sprite's x/y: clones copy it, blocks change it, and it is saved with the project
 * (in `runtime.extensionStorage.cozier3d`, keyed by sprite name).
 *
 * Nothing here needs three.js, so 2D projects never load it.
 */
import {emptySprite} from '../../lib/empty-assets';
import {HUD_DEFAULTS, editHud, resetHud} from './hud';
import {LIGHT_NAMES, normalizeLight, normalizeLighting} from './lighting';
import {script, scripts} from './code';

const KEY = 'cozier3d';

const SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'capsule', 'plane', 'torus', 'wedge'];
const LOOKS = SHAPES.concat('sprite'); // 'sprite': a flat card showing the object's 2D costume (flat.js)
const MATERIALS = ['soft', 'toon', 'shiny', 'metal', 'glow', 'glass'];
const BODIES = ['none', 'solid', 'dynamic', 'character', 'zone'];
const HITBOX_SHAPES = ['box', 'sphere', 'capsule', 'cylinder'];
const CAMERA_MODES = ['follow', 'top-down', 'eyes', 'free'];

const WORLD_DEFAULTS = {
    sky: '#a9d8ff',
    horizon: '#eef6ff',
    sun: 100,
    ambient: 60,
    time: 14,
    fog: true,
    fogDistance: 4000,
    shadows: true,
    gravity: 100,
    resetOnStop: true,
    camera: {
        mode: 'follow',
        target: '',
        distance: 600,
        angle: 30,
        yaw: 0,
        fov: 60,
        smooth: 70,
        x: 0,
        y: 300,
        z: 700,
        pitch: -20
    }
};

const OBJECT_DEFAULTS = {
    shape: 'box',
    color: '#ffbf4d',
    material: 'soft',
    opacity: 100,
    x: 0,
    y: 50,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    sx: 100,
    sy: 100,
    sz: 100,
    body: 'solid',
    bounce: 0,
    friction: 50,
    shadow: true
};

const listeners = new Set();
let space = '2d';
let world = Object.assign(JSON.parse(JSON.stringify(WORLD_DEFAULTS)), {lighting: normalizeLighting(null)});
let version = 0;
let selected = null; // target id selected in the 3D editor
let logLines = [];
let pickAtMouse = () => null; // set by the renderer
// Short-lived camera effects (not saved)
const fx = {shake: 0, shakeUntil: 0, hitboxes: false};
let showHitboxes = false; // editor setting: outlines in the Scene view

const notify = () => {
    version++;
    listeners.forEach(fn => fn());
};

/**
 * Something you built changed: tell the editor, so it warns before leaving the page and makes restore points.
 * Changes made while the game runs are undone on stop, so they don't count.
 */
const changed = () => {
    notify();
    // eslint-disable-next-line no-use-before-define
    if (vmRef && !snapshot) vmRef.runtime.emitProjectChanged();
};

const subscribe = fn => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};

const getVersion = () => version;
const getSpace = () => space;
const getWorld = () => world;
const getSelected = () => selected;
const getLog = () => logLines;

/* ---------- Folders: groups of sprites in the list (nothing in the game depends on them) ---------- */

let folders = []; // names, in order; a sprite is in `target.cozierFolder`
const getFolders = () => folders;

const putInFolder = (target, name) => {
    if (name) target.cozierFolder = name;
    else delete target.cozierFolder;
    changed();
};

/** Make a folder. Returns the name it got. */
const addFolder = base => {
    let name = base;
    for (let i = 2; folders.includes(name); i++) name = `${base} ${i}`;
    folders = folders.concat(name);
    changed();
    return name;
};

const renameFolder = (runtime, from, to) => {
    if (!to || folders.includes(to)) return;
    folders = folders.map(f => (f === from ? to : f));
    runtime.targets.forEach(t => {
        if (t.cozierFolder === from) t.cozierFolder = to;
    });
    changed();
};

/** Remove a folder. What was in it stays. */
const removeFolder = (runtime, name) => {
    folders = folders.filter(f => f !== name);
    runtime.targets.forEach(t => {
        if (t.cozierFolder === name) delete t.cozierFolder;
    });
    changed();
};

const num = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
};

/** A hitbox: shape, size and offset from the object's middle (right, up, forward), in units. */
const normalizeHitbox = raw => {
    const h = {shape: HITBOX_SHAPES.includes(raw.shape) ? raw.shape : 'box'};
    ['w', 'h', 'd'].forEach(k => {
        h[k] = Math.max(0.1, Math.abs(num(raw[k], 100)));
    });
    ['x', 'y', 'z'].forEach(k => {
        h[k] = num(raw[k], 0);
    });
    return h;
};

const normalizeObject = raw => {
    const o = Object.assign({}, OBJECT_DEFAULTS, raw || {});
    if (o.hitbox) o.hitbox = normalizeHitbox(o.hitbox);
    if (o.hitboxes) {
        const boxes = {};
        Object.keys(o.hitboxes).forEach(k => {
            boxes[k] = normalizeHitbox(o.hitboxes[k]);
        });
        o.hitboxes = boxes;
    }
    if (!LOOKS.includes(o.shape)) o.shape = 'box';
    if (!MATERIALS.includes(o.material)) o.material = 'soft';
    if (!BODIES.includes(o.body)) o.body = 'solid';
    ['x', 'y', 'z', 'yaw', 'pitch', 'roll', 'sx', 'sy', 'sz', 'bounce', 'friction', 'opacity']
        .forEach(k => {
            o[k] = num(o[k], OBJECT_DEFAULTS[k]);
        });
    o.shadow = o.shadow !== false;
    return o;
};

const normalizeWorld = raw => {
    const w = Object.assign({}, WORLD_DEFAULTS, raw || {});
    w.camera = Object.assign({}, WORLD_DEFAULTS.camera, (raw && raw.camera) || {});
    if (!CAMERA_MODES.includes(w.camera.mode)) w.camera.mode = 'follow';
    w.lighting = normalizeLighting(raw && raw.lighting);
    return w;
};

/** Runtime-only state of an object (velocity, contacts, labels). Not saved. */
const rt = target => {
    if (!target.cozier3dRt) {
        target.cozier3dRt = {vx: 0,
            vy: 0,
            vz: 0,
            grounded: false,
            ground: null,
            air: 0,
            awake: 1,
            normal: [0, 1, 0],
            met: new Set(),
            metBefore: new Set(),
            bump: {},
            bumpNow: {},
            label: null,
            tag: null,
            bar: null};
    }
    return target.cozier3dRt;
};

const is3DObject = target => !!(target && target.cozier3d);

const objectTargets = (runtime, includeClones = true) => runtime.targets.filter(t =>
    !t.isStage && t.cozier3d && (includeClones || t.isOriginal));

const findObject = (runtime, name) => runtime.targets.find(t =>
    t.isOriginal && !t.isStage && t.cozier3d && t.sprite.name === name);

const setSelected = id => {
    if (selected === id) return;
    selected = id;
    notify();
};

const print = text => {
    const line = {time: new Date(), text: String(text)};
    logLines = logLines.concat(line).slice(-200);
    notify();
};

const clearLog = () => {
    logLines = [];
    notify();
};

const setPicker = fn => {
    pickAtMouse = fn || (() => null);
};

const pick = (x, y) => pickAtMouse(x, y);

/**
 * Between the screen (stage coordinates) and the world. The renderer fills in the last two:
 * `at` is where the mouse points at an object's depth, `screen` where an object is on the screen.
 */
const pointer = {pick, at: () => null, screen: () => null};
const setPointer = (at, screen) => Object.assign(pointer, {at, screen});

let linkTarget = () => {}; // in-world.js: lets ordinary Scratch code move objects
const setLinker = fn => {
    linkTarget = fn;
};

/** Change world settings (shallow, camera merged). */
const updateWorld = patch => {
    const camera = patch.camera ? Object.assign({}, world.camera, patch.camera) : world.camera;
    world = Object.assign({}, world, patch, {camera});
    changed();
};

/** Change the lighting settings (lighting.js). */
const updateLighting = patch => updateWorld({lighting: Object.assign({}, world.lighting, patch)});

/** Change one light, found by id or name. */
const updateLight = (idOrName, patch) => {
    const lights = world.lighting.lights;
    const at = lights.findIndex(l => l.id === idOrName);
    const k = at >= 0 ? at : lights.findIndex(l => l.name === idOrName);
    if (k < 0) return null;
    const next = lights.slice();
    next[k] = Object.assign({}, lights[k], patch);
    updateLighting({lights: next});
    return next[k];
};

/** Add a light of a kind (point, spot, area) and give back its id. */
const addLight = (kind, patch) => {
    const names = new Set(world.lighting.lights.map(l => l.name));
    let name = LIGHT_NAMES[kind] || 'Light';
    for (let i = 2; names.has(name); i++) name = `${LIGHT_NAMES[kind] || 'Light'}${i}`;
    const light = normalizeLight(Object.assign({kind, name}, kind === 'spot' ? {y: 300, pitch: -70} : null,
        kind === 'area' ? {y: 250, pitch: -90, power: 100} : null, patch));
    updateLighting({lights: world.lighting.lights.concat(light)});
    return light.id;
};

const removeLight = id => updateLighting({lights: world.lighting.lights.filter(l => l.id !== id)});

/** Change an object's data and refresh the UI. */
const updateObject = (target, patch) => {
    if (!target || !target.cozier3d) return;
    Object.assign(target.cozier3d, patch);
    changed();
};

let vmRef = null;
const getVm = () => vmRef;

/** The block palette depends on what is selected and whether it's 3D: build it again when that changed. */
const refreshPalette = () => {
    if (vmRef && vmRef.editingTarget) vmRef.emitWorkspaceUpdate();
};
let pendingSpace = null;
let loadedOnce = false;

/** Whether a project has finished loading since the page opened. */
const hasLoaded = () => loadedOnce;

/** The next project that loads (File > New) starts in this space. */
const setPendingSpace = next => {
    pendingSpace = next;
};

/** Objects and worlds shown with hitbox outlines. */
const setShowHitboxes = on => {
    showHitboxes = on;
    notify();
};
const getShowHitboxes = () => showHitboxes;

/** Objects are drawn in the world, so their costume doesn't show on the 2D stage as well. */
const showIn2D = target => {
    linkTarget(target);
    if (target.renderer && target.drawableID !== null) {
        target.renderer.updateDrawableVisible(target.drawableID, target.visible);
        if (vmRef) vmRef.runtime.requestRedraw();
    }
};
const hideObjectsIn2D = (runtime, renderer) => {
    const show = renderer.updateDrawableVisible;
    renderer.updateDrawableVisible = function (id, visible) {
        const target = visible && runtime.getTargetByDrawableId(id);
        return show.call(this, id, !!visible && !(target && target.cozier3d));
    };
};

const FLAT = {shape: 'sprite', face: 'up', body: 'none', sx: 100, sy: 100, sz: 100};

/** Stand a 2D sprite in the world (2.5D). */
const makeFlat = target => {
    const {x, y, size, direction} = target;
    // Where it was on the screen, but not under the floor
    const bounds = !target.cozier3d && target.renderer ? target.getBounds() : null;
    const half = bounds ? Math.max(0, y - bounds.bottom) : 50;
    target.cozier3d = normalizeObject(Object.assign({}, FLAT,
        target.cozier2d ? null : {x, y: Math.max(y, Math.round(half)), sx: size, sy: size, sz: size}));
    showIn2D(target);
    if (direction !== 90) target.setDirection(direction);
    setSelected(target.id);
    refreshPalette();
    changed();
};

/** Whether sprites picked in the library next are for the 'screen' (HUD) or stand in the 'world'. */
let librarySprites = 'screen';
const setLibrarySprites = where => {
    librarySprites = where;
};

const save = runtime => {
    const objects = {};
    objectTargets(runtime, false).forEach(t => {
        objects[t.sprite.name] = Object.assign({}, t.cozier3d);
    });
    const hud = {};
    runtime.targets.forEach(t => {
        if (t.isOriginal && !t.isStage && !t.cozier3d && t.cozierHud) hud[t.sprite.name] = t.cozierHud;
    });
    const inFolder = {};
    runtime.targets.forEach(t => {
        if (t.isOriginal && t.cozierFolder) inFolder[t.sprite.name] = t.cozierFolder;
    });
    runtime.extensionStorage[KEY] = Object.assign({space, world, objects, hud},
        folders.length ? {folders, inFolder} : null);
};

const load = runtime => {
    const data = runtime.extensionStorage[KEY];
    space = data && data.space === '3d' ? '3d' : '2d';
    world = normalizeWorld(data && data.world);
    const objects = (data && data.objects) || {};
    folders = data && Array.isArray(data.folders) ? data.folders.map(String) : [];
    const inFolder = (data && data.inFolder) || {};
    runtime.targets.forEach(t => {
        if (t.isStage) return;
        const raw = objects[t.sprite.name];
        if (raw) {
            t.cozier3d = normalizeObject(raw);
        } else {
            delete t.cozier3d;
        }
        delete t.cozier3dRt;
        if (folders.includes(inFolder[t.sprite.name])) t.cozierFolder = inFolder[t.sprite.name];
        else delete t.cozierFolder;
        const look = data && data.hud && data.hud[t.sprite.name];
        if (look && HUD_DEFAULTS[look.kind]) t.cozierHud = Object.assign({}, HUD_DEFAULTS[look.kind], look);
        else delete t.cozierHud;
        showIn2D(t);
    });
    selected = null;
    logLines = [];
    notify();
};

// Play snapshot: like a game engine, the scene goes back to how you built it when you press stop
let snapshot = null;

const takeSnapshot = runtime => {
    if (snapshot) return;
    snapshot = new Map();
    objectTargets(runtime, false).forEach(t => snapshot.set(t, Object.assign({}, t.cozier3d)));
    snapshot.visible = new Map(objectTargets(runtime, false).map(t => [t, t.visible]));
    snapshot.world = JSON.parse(JSON.stringify(world));
    notify();
};

const restoreSnapshot = runtime => {
    if (!snapshot) return;
    const snap = snapshot;
    snapshot = null;
    if (world.resetOnStop) {
        snap.forEach((data, t) => {
            if (runtime.targets.includes(t)) {
                t.cozier3d = data;
                delete t.cozier3dRt;
                if (t.visible !== snap.visible.get(t)) t.setVisible(snap.visible.get(t));
            }
        });
        world = snap.world;
    }
    notify();
};

const isPlaying = () => !!snapshot;

/**
 * Hook the VM once: save/load, clones, duplicates and the say bubbles of 3D objects.
 * @param {VirtualMachine} vm the VM
 */
const install = vm => {
    if (vmRef) return;
    vmRef = vm;
    const runtime = vm.runtime;

    const attachRenderer = vm.attachRenderer;
    vm.attachRenderer = function (renderer) {
        hideObjectsIn2D(runtime, renderer);
        return attachRenderer.call(this, renderer);
    };
    if (vm.renderer) hideObjectsIn2D(runtime, vm.renderer);

    const toJSON = vm.toJSON;
    vm.toJSON = function (optTargetId, ...rest) {
        const json = toJSON.call(this, optTargetId, ...rest);
        if (optTargetId) {
            // One sprite (export, backpack): carry its 3D data along so it comes back as an object
            const target = runtime.getTargetById(optTargetId);
            if (!target || (!target.cozier3d && !target.cozierHud)) return json;
            const one = JSON.parse(json);
            one.extensionStorage = Object.assign({}, one.extensionStorage, {
                [KEY]: target.cozier3d ? {object: target.cozier3d} : {hud: target.cozierHud}
            });
            return JSON.stringify(one);
        }
        if (space === '2d' && !objectTargets(runtime, false).length) return json;
        // Save the scene as built, not mid-play
        const live = snapshot;
        if (live) {
            const now = new Map();
            live.forEach((data, t) => {
                now.set(t, t.cozier3d);
                t.cozier3d = data;
            });
            save(runtime);
            now.forEach((data, t) => {
                t.cozier3d = data;
            });
        } else {
            save(runtime);
        }
        const obj = JSON.parse(json);
        obj.extensionStorage = Object.assign({}, obj.extensionStorage, {[KEY]: runtime.extensionStorage[KEY]});
        return JSON.stringify(obj);
    };

    runtime.on('PROJECT_LOADED', () => {
        loadedOnce = true;
        load(runtime);
        refreshPalette();
        if (pendingSpace) {
            const next = pendingSpace;
            pendingSpace = null;
            // eslint-disable-next-line no-use-before-define
            if (next === '3d') setTimeout(() => setUp3DProject(vm));
        }
    });
    runtime.on('PROJECT_START', () => {
        if (space === '3d') takeSnapshot(runtime);
    });
    runtime.on('PROJECT_STOP_ALL', () => {
        restoreSnapshot(runtime);
        fx.hitboxes = false;
        runtime.targets.forEach(t => resetHud(runtime, t));
    });

    // Clones (and duplicated sprites) copy their object data
    runtime.on('targetWasCreated', (target, source) => {
        if (source && source.cozier3d && !target.cozier3d) {
            target.cozier3d = Object.assign({}, source.cozier3d);
            showIn2D(target);
        }
        if (source && source.cozierHud) target.cozierHud = source.cozierHud;
        if (source && source.cozierFolder) target.cozierFolder = source.cozierFolder;
    });
    const duplicateSprite = vm.duplicateSprite;
    vm.duplicateSprite = function (targetId) {
        const source = runtime.getTargetById(targetId);
        return duplicateSprite.call(this, targetId).then(result => {
            const copy = vm.editingTarget;
            if (source && copy && copy !== source && source.cozierFolder) copy.cozierFolder = source.cozierFolder;
            if (source && source.cozier3d && copy && copy !== source && !copy.cozier3d) {
                copy.cozier3d = Object.assign({}, source.cozier3d, {x: source.cozier3d.x + 120});
                showIn2D(copy);
                setSelected(copy.id);
                notify();
            } else if (source && source.cozierHud && copy && copy !== source) {
                copy.cozierHud = Object.assign({}, source.cozierHud, {pin: 'none'});
                notify();
            }
            return result;
        });
    };
    // Importing a sprite that was exported from the 3D editor makes it an object again
    const addSprite = vm.addSprite;
    vm.addSprite = function (...args) {
        const kept = runtime.extensionStorage;
        return addSprite.apply(this, args).then(result => {
            // The VM replaces the project's storage with the one of the sprite file
            runtime.extensionStorage = kept;
            const target = vm.editingTarget;
            const stored = target && target.extensionStorage && target.extensionStorage[KEY];
            const nextIsFlat = librarySprites === 'world';
            librarySprites = 'screen';
            if (stored && stored.object) {
                target.cozier3d = normalizeObject(stored.object);
                delete target.extensionStorage[KEY];
                showIn2D(target);
                setSelected(target.id);
                notify();
            } else if (nextIsFlat && target && !target.cozier3d) {
                makeFlat(target);
            } else if (stored && stored.hud && HUD_DEFAULTS[stored.hud.kind]) {
                target.cozierHud = Object.assign({}, HUD_DEFAULTS[stored.hud.kind], stored.hud);
                delete target.extensionStorage[KEY];
                notify();
            }
            return result;
        });
    };

    const renameSprite = vm.renameSprite;
    vm.renameSprite = function (...args) {
        const r = renameSprite.apply(this, args);
        notify();
        return r;
    };

    // 3D objects show their speech in the 3D view, not as a 2D bubble
    runtime.on('SAY', (target, type, text) => {
        if (!target || !target.cozier3d) return;
        rt(target).label = text === '' ? null : {kind: type, text: String(text)};
    });
    const looks = runtime.ext_scratch3_looks;
    if (looks && looks._renderBubble) {
        const renderBubble = looks._renderBubble;
        looks._renderBubble = function (target) {
            if (target && target.cozier3d) {
                if (this._onTargetWillExit) this._onTargetWillExit(target);
                return;
            }
            return renderBubble.call(this, target);
        };
    }

    runtime.on('targetWasRemoved', target => {
        if (target.id === selected) setSelected(null);
        resetHud(runtime, target);
    });
    vm.on('targetsUpdate', () => notify());
};

const uniqueName = (runtime, base) => {
    const names = new Set(runtime.targets.map(t => t.sprite && t.sprite.name));
    if (!names.has(base)) return base;
    let i = 2;
    while (names.has(`${base}${i}`)) i++;
    return `${base}${i}`;
};

/**
 * Add a 3D object as a new sprite (it gets its own scripts, like any sprite).
 * @param {VirtualMachine} vm the VM
 * @param {string} name base name
 * @param {object} data object data
 * @return {Promise<RenderedTarget>} the new target
 */
const addObject = (vm, name, data) => {
    const sprite = emptySprite(uniqueName(vm.runtime, name), '', 'model');
    sprite.visible = true;
    return vm.addSprite(JSON.stringify(sprite)).then(() => {
        const target = vm.editingTarget;
        target.cozier3d = normalizeObject(data);
        showIn2D(target);
        setSelected(target.id);
        refreshPalette();
        changed();
        return target;
    });
};


/* ---------- Starter scripts and prefabs ---------- */

const PREFABS = {
    player: {
        name: 'Player',
        data: {shape: 'capsule',
            color: '#5aa9ff',
            material: 'toon',
            y: 60,
            sx: 80,
            sy: 120,
            sz: 80,
            body: 'character'},
        scripts: () => scripts([
            [40, 40, [
                ['event_whenflagclicked'],
                ['cozier3dCamera_follow', {'$MODE': 'follow', '@OBJ:targets': '_myself_'}],
                ['control_forever', {}, [
                    ['cozier3d_moveWithKeys', {$KEYS: 'WASD + arrows', SPEED: 10}]
                ]]
            ]],
            [40, 360, [
                ['event_whenkeypressed', {$KEY_OPTION: 'space'}],
                ['cozier3dPhysics_jump', {POWER: 10}]
            ]]
        ])
    },
    coin: {
        name: 'Coin',
        data: {shape: 'cylinder',
            color: '#ffd23f',
            material: 'shiny',
            y: 70,
            sx: 60,
            sy: 10,
            sz: 60,
            pitch: 90,
            body: 'zone'},
        scripts: () => scripts([
            [40, 40, [
                ['event_whenflagclicked'],
                ['looks_show'],
                ['control_forever', {}, [
                    ['cozier3d_turn', {$WAY: 'right', DEG: 4}]
                ]]
            ]],
            [40, 360, [
                ['cozier3dPhysics_whenTouch', {'@OBJ:touchables': 'Player'}],
                ['looks_hide']
            ]]
        ])
    },
    wall: {name: 'Wall', data: {shape: 'box', color: '#d8d2e6', y: 100, sx: 400, sy: 200, sz: 30}},
    platform: {name: 'Platform', data: {shape: 'box', color: '#a990ff', y: 150, sx: 300, sy: 30, sz: 300}},
    ramp: {name: 'Ramp', data: {shape: 'wedge', color: '#ffb36b', y: 50, sx: 200, sy: 100, sz: 300}},
    zone: {name: 'Zone',
        data: {shape: 'cylinder',
            color: '#7ee081',
            material: 'glow',
            opacity: 35,
            y: 5,
            sx: 300,
            sy: 10,
            sz: 300,
            body: 'zone',
            shadow: false}}
};

const HUD_NAMES = {text: 'Text', button: 'Button', bar: 'Bar'};

/**
 * Add a 2D sprite that draws on top of the game.
 * @param {VirtualMachine} vm the VM
 * @param {string} kind 'text', 'button', 'bar', or 'paint' for an empty sprite to draw yourself
 * @return {Promise} done
 */
const addHudSprite = (vm, kind) => {
    const sprite = emptySprite(uniqueName(vm.runtime, HUD_NAMES[kind] || 'HUD'), '', 'costume1');
    sprite.scratchX = 0;
    sprite.scratchY = 0;
    return vm.addSprite(JSON.stringify(sprite)).then(() => {
        const target = vm.editingTarget;
        setSelected(target.id);
        if (HUD_DEFAULTS[kind]) editHud(vm, target, Object.assign({kind}, HUD_DEFAULTS[kind]));
        changed();
        if (kind !== 'button') return target;
        return Promise.resolve(vm.shareBlocksToTarget(script([
            ['event_whenthisspriteclicked'],
            ['cozier3dCamera_printOut', {TEXT: 'Button clicked!'}]
        ], 40, 40), target.id)).then(() => {
            vm.emitWorkspaceUpdate();
            return target;
        });
    });
};

/**
 * Add a ready-made object (with its starter scripts).
 * @param {VirtualMachine} vm the VM
 * @param {string} kind key of PREFABS
 * @param {object} at position override
 * @return {Promise<RenderedTarget>} the new object
 */
const addPrefab = (vm, kind, at = {}) => {
    const p = PREFABS[kind];
    if (!p) return Promise.resolve(null);
    return addObject(vm, p.name, Object.assign({}, p.data, at)).then(target => {
        if (!p.scripts) return target;
        return Promise.resolve(vm.shareBlocksToTarget(p.scripts(), target.id)).then(() => {
            vm.emitWorkspaceUpdate();
            return target;
        });
    });
};

/**
 * Start a 3D world: ground, a few props, a player with starter code and a follow camera.
 * @param {VirtualMachine} vm the VM
 * @param {boolean} keepSprites keep the sprites that are already in the project (they become the HUD)
 * @return {Promise} done
 */
const setUp3DProject = (vm, keepSprites) => {
    const runtime = vm.runtime;
    space = '3d';
    world = normalizeWorld({camera: {mode: 'follow', target: 'Player'}});
    if (!keepSprites) {
        runtime.targets.filter(t => !t.isStage && t.isOriginal).forEach(t => vm.deleteSprite(t.id));
    }
    return addObject(vm, 'Ground', {color: '#8fcf72', y: -10, sx: 3000, sy: 20, sz: 3000})
        .then(() => addObject(vm, 'Crate', {color: '#d9a066', x: 300, y: 60, z: -250, sx: 120, sy: 120, sz: 120}))
        .then(() => addObject(vm, 'Ball', {shape: 'sphere',
            color: '#ff7a8a',
            material: 'shiny',
            x: -280,
            y: 200,
            z: -150,
            body: 'dynamic',
            bounce: 60}))
        .then(() => addPrefab(vm, 'ramp', {x: -350, z: -550}))
        .then(() => addPrefab(vm, 'coin', {x: 300, y: 190, z: -250}))
        .then(() => addPrefab(vm, 'player'))
        .then(player => {
            vm.setEditingTarget(player.id);
            setSelected(player.id);
            notify();
        });
};

/** Switch the current project between spaces. */
const setSpace = next => {
    if (next === space) return;
    space = next === '3d' ? '3d' : '2d';
    refreshPalette();
    changed();
};

/** Whether the project still only holds the sprite a new project starts with, with nothing made in it. */
const isBlankProject = runtime => {
    const sprites = runtime.targets.filter(t => !t.isStage);
    return sprites.length === 1 && runtime.targets.every(t =>
        !Object.keys(t.blocks._blocks).length &&
        t.sprite.costumes.length === 1 &&
        !t.sprite.sounds.length &&
        Object.keys(t.variables).every(id => {
            const v = t.variables[id].value;
            return String(v) === '0' || !v.length;
        }));
};

/**
 * Pick a space from the top bar. Never removes work: only an untouched new project is replaced by the 3D starter.
 * @param {VirtualMachine} vm the VM
 * @param {string} next '2d' or '3d'
 * @param {boolean} untouched whether this is a new project that isn't marked as changed
 */
const chooseSpace = (vm, next, untouched) => {
    if (next === space) return;
    if (next === '3d' && !loadedOnce) {
        setPendingSpace('3d');
    } else if (next === '3d' && !objectTargets(vm.runtime, false).length) {
        setUp3DProject(vm, !(untouched && isBlankProject(vm.runtime)));
    } else {
        setSpace(next);
        if (next === '3d' || !vm.editingTarget || !vm.editingTarget.cozier3d) return vm.emitTargetsUpdate(false);
        // 3D objects are hidden in 2D, so there has to be a sprite to work on
        const sprite = vm.runtime.targets.find(t => t.isOriginal && !t.isStage && !t.cozier3d);
        if (sprite) vm.setEditingTarget(sprite.id);
        else vm.addSprite(JSON.stringify(emptySprite(uniqueName(vm.runtime, 'Sprite1'), '', 'costume1')));
    }
};

/** 3D objects stay in the project but aren't listed while it's 2D. */
const isHiddenIn2D = id => {
    const target = space === '2d' && vmRef ? vmRef.runtime.getTargetById(id) : null;
    return !!(target && target.cozier3d);
};

/** Turn an existing 2D sprite into a 3D object, or back. */
const makeObject = (target, on) => {
    if (on) {
        target.cozier3d = normalizeObject({});
    } else {
        delete target.cozier3d;
        delete target.cozier3dRt;
    }
    showIn2D(target);
    refreshPalette();
    notify();
};

export {
    KEY,
    SHAPES,
    LOOKS,
    MATERIALS,
    BODIES,
    CAMERA_MODES,
    OBJECT_DEFAULTS,
    install,
    subscribe,
    changed as touch,
    getVersion,
    getVm,
    setShowHitboxes,
    getShowHitboxes,
    getSpace,
    setSpace,
    chooseSpace,
    isHiddenIn2D,
    getWorld,
    updateWorld,
    updateLighting,
    updateLight,
    addLight,
    removeLight,
    updateObject,
    getSelected,
    setSelected,
    getLog,
    print,
    clearLog,
    setPicker,
    setPointer,
    setLinker,
    pointer,
    pick,
    rt,
    is3DObject,
    objectTargets,
    findObject,
    getFolders,
    addFolder,
    renameFolder,
    removeFolder,
    putInFolder,
    makeFlat,
    setLibrarySprites,
    FLAT,
    addObject,
    addHudSprite,
    makeObject,
    setUp3DProject,
    addPrefab,
    setPendingSpace,
    hasLoaded,
    PREFABS,
    isPlaying,
    normalizeObject,
    normalizeHitbox,
    HITBOX_SHAPES,
    fx
};

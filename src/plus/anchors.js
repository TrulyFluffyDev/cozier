/**
 * Screen anchors: a sprite, with all its clones, can be anchored to an edge or corner of the screen, so UI stays
 * there when the screen is another shape (Device preview, a phone or TV size saved in Devices, the "set stage size"
 * block, the stage size in the editor, the 3D game screen). Scripts keep using the coordinates of the screen size
 * the project had when the first sprite was anchored ("base"): an
 * anchored sprite is only drawn further toward its edge by half of how much wider or taller the screen is. So
 * "go to x: 200 y: 150" still works, and clicking, touching and edges follow what's drawn. Same in 2D and 3D (the
 * 3D game screen is the stage). Saved in the project as `extensionStorage.cozierAnchors`.
 */

const KEY = 'cozierAnchors';

/** The 3x3 grid, top row first. The middle is the normal Scratch way: no anchor. */
const ANCHORS = ['top left', 'top', 'top right', 'left', 'center', 'right', 'bottom left', 'bottom', 'bottom right'];
const ANCHOR_NAMES = {
    'top left': 'Top left',
    'top': 'Top',
    'top right': 'Top right',
    'left': 'Left',
    'center': 'Middle (no anchor)',
    'right': 'Right',
    'bottom left': 'Bottom left',
    'bottom': 'Bottom',
    'bottom right': 'Bottom right'
};

let anchors = {}; // sprite name -> anchor
let base = null; // {width, height}: the screen size scripts are written for
let vmRef = null;
let player = false;
let previewing = () => false;
const byDrawable = new Map();
const listeners = new Set();

const notify = () => listeners.forEach(l => l());
const subscribe = listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

const valid = a => ANCHORS.includes(a) && a !== 'center';
/** Whether a script is running right now (a block changed something, not the person making the project). */
const fromScript = () => !!(vmRef && vmRef.runtime.sequencer && vmRef.runtime.sequencer.activeThread);
const sizeOf = s => (s && s.width > 0 && s.height > 0 ? {width: +s.width, height: +s.height} : null);

/** [x, y] toward which edges: -1, 0 or 1. */
const sideOf = anchor => [
    anchor.includes('left') ? -1 : (anchor.includes('right') ? 1 : 0),
    anchor.includes('bottom') ? -1 : (anchor.includes('top') ? 1 : 0)
];

/** Whether this sprite can have an anchor: on-screen sprites, not 3D objects or HUD pieces pinned by their own pin. */
const canAnchor = target => !!target && !target.isStage && !target.cozier3d &&
    !(target.cozierHud && target.cozierHud.pin && target.cozierHud.pin !== 'none');

const anchorOf = target => (target && target.sprite && anchors[target.sprite.name]) || 'center';

/** How far the sprite is drawn from where its scripts put it, or null. */
const offsetOf = target => {
    if (!canAnchor(target) || !base || !vmRef) return null;
    const anchor = anchors[target.sprite.name];
    if (!anchor) return null;
    const [sx, sy] = sideOf(anchor);
    const dx = sx * (vmRef.runtime.stageWidth - base.width) / 2;
    const dy = sy * (vmRef.runtime.stageHeight - base.height) / 2;
    return dx || dy ? [dx, dy] : null;
};

const offsetFor = id => {
    if (!Object.keys(anchors).length) return null;
    return offsetOf(byDrawable.get(id));
};

/** Draw every sprite again where its anchor puts it. */
const placeAll = () => {
    const vm = vmRef;
    if (!vm || !vm.renderer) return;
    vm.runtime.targets.forEach(t => {
        if (t.isStage || t.cozier3d || t.drawableID === undefined || t.drawableID === null) return;
        byDrawable.set(t.drawableID, t);
        vm.renderer.updateDrawablePosition(t.drawableID, [t.x, t.y]);
    });
    vm.runtime.requestRedraw();
};

const setAnchor = (target, anchor) => {
    if (!target || !target.sprite || target.isStage) return;
    const name = target.sprite.name;
    // The first anchor fixes the size anchored sprites are placed for: the project's screen as it is now
    if (!Object.keys(anchors).length && vmRef && !player && !previewing()) {
        base = {width: vmRef.runtime.stageWidth, height: vmRef.runtime.stageHeight};
    }
    if (valid(anchor)) {
        anchors = Object.assign({}, anchors, {[name]: anchor});
    } else {
        anchors = Object.assign({}, anchors);
        delete anchors[name];
    }
    placeAll();
    if (vmRef && !fromScript()) vmRef.runtime.emitProjectChanged();
    notify();
};

const wrapRenderer = renderer => {
    if (!renderer || renderer.cozierAnchors) return;
    renderer.cozierAnchors = true;
    const shift = (p, off, k) => [p[0] + (off[0] * k), p[1] + (off[1] * k)];
    const update = renderer.updateDrawablePosition;
    renderer.updateDrawablePosition = function (id, position) {
        const off = offsetFor(id);
        return update.call(this, id, off ? shift(position, off, 1) : position);
    };
    const props = renderer.updateDrawableProperties;
    renderer.updateDrawableProperties = function (id, properties) {
        const off = properties && properties.position && offsetFor(id);
        return props.call(this, id, off ? Object.assign({}, properties, {position: shift(properties.position, off, 1)}) :
            properties);
    };
    // Keeping sprites on the screen works on where they're drawn
    const fence = renderer.getFencedPositionOfDrawable;
    renderer.getFencedPositionOfDrawable = function (id, position) {
        const off = offsetFor(id);
        if (!off) return fence.call(this, id, position);
        return shift(fence.call(this, id, shift(position, off, 1)), off, -1);
    };
};

/** Know which sprite each drawable belongs to as soon as it has one (clones get theirs before they're listed). */
let patched = false;
const patchTargets = runtime => {
    if (patched || !runtime.targets.length) return;
    patched = true;
    const proto = Object.getPrototypeOf(runtime.targets[0]);
    const init = proto.initDrawable;
    proto.initDrawable = function (...args) {
        const result = init.apply(this, args);
        if (!this.isStage) byDrawable.set(this.drawableID, this);
        return result;
    };
    const dispose = proto.dispose;
    proto.dispose = function (...args) {
        byDrawable.delete(this.drawableID);
        return dispose.apply(this, args);
    };
};

const load = runtime => {
    const data = runtime.extensionStorage && runtime.extensionStorage[KEY];
    anchors = {};
    Object.entries((data && data.sprites) || {}).forEach(([name, a]) => {
        if (valid(a)) anchors[name] = a;
    });
    base = sizeOf(data && data.base) || {width: runtime.stageWidth, height: runtime.stageHeight};
    byDrawable.clear();
    patchTargets(runtime);
    placeAll();
    notify();
};

/**
 * Start anchors for this editor or player.
 * @param {VirtualMachine} vm the VM
 * @param {object} opts `isPlayerOnly`; `isPreviewing()`: whether a different screen is only being tried out
 */
const installAnchors = (vm, opts) => {
    if (vmRef === vm) return;
    vmRef = vm;
    player = !!(opts && opts.isPlayerOnly);
    previewing = (opts && opts.isPreviewing) || previewing;
    const runtime = vm.runtime;
    base = {width: runtime.stageWidth, height: runtime.stageHeight};
    wrapRenderer(vm.renderer);
    const attach = vm.attachRenderer;
    vm.attachRenderer = function (renderer) {
        const result = attach.call(this, renderer);
        wrapRenderer(renderer);
        placeAll();
        return result;
    };
    patchTargets(runtime);
    runtime.targets.forEach(t => !t.isStage && t.drawableID !== undefined && byDrawable.set(t.drawableID, t));

    runtime.on('PROJECT_LOADED', () => load(runtime));
    runtime.on('targetWasCreated', () => patchTargets(runtime));
    runtime.on('STAGE_SIZE_CHANGED', (width, height) => {
        // Until something is anchored, the screen size is simply the project's size. Once something is, that size is
        // what anchored sprites are placed for, and any new size (the editor, a block, a device, the player, while
        // running or not) moves them toward their edges.
        if (!Object.keys(anchors).length && !player && !fromScript() && !previewing()) base = {width, height};
        placeAll();
    });

    const toJSON = vm.toJSON;
    vm.toJSON = function (optTargetId, ...rest) {
        const json = toJSON.call(this, optTargetId, ...rest);
        if (optTargetId) {
            // One sprite (export, backpack): carry its anchor along
            const target = runtime.getTargetById(optTargetId);
            const anchor = target && anchors[target.sprite.name];
            if (!anchor) return json;
            const one = JSON.parse(json);
            one.extensionStorage = Object.assign({}, one.extensionStorage, {[KEY]: {anchor}});
            return JSON.stringify(one);
        }
        const names = new Set(runtime.targets.filter(t => t.isOriginal).map(t => t.sprite.name));
        const sprites = {};
        Object.keys(anchors).forEach(name => {
            if (names.has(name)) sprites[name] = anchors[name];
        });
        if (!Object.keys(sprites).length) return json;
        const obj = JSON.parse(json);
        obj.extensionStorage = Object.assign({}, obj.extensionStorage, {[KEY]: {base, sprites}});
        return JSON.stringify(obj);
    };

    const addSprite = vm.addSprite;
    vm.addSprite = function (...args) {
        return addSprite.apply(this, args).then(result => {
            const target = vm.editingTarget;
            const stored = target && target.extensionStorage && target.extensionStorage[KEY];
            if (stored) {
                delete target.extensionStorage[KEY];
                if (valid(stored.anchor)) setAnchor(target, stored.anchor);
            }
            return result;
        });
    };
    const duplicateSprite = vm.duplicateSprite;
    vm.duplicateSprite = function (targetId, ...rest) {
        const from = runtime.getTargetById(targetId);
        const anchor = from && anchors[from.sprite.name];
        return duplicateSprite.call(this, targetId, ...rest).then(result => {
            if (anchor && vm.editingTarget && vm.editingTarget !== from) setAnchor(vm.editingTarget, anchor);
            return result;
        });
    };
    const renameSprite = vm.renameSprite;
    vm.renameSprite = function (targetId, ...rest) {
        const target = runtime.getTargetById(targetId);
        const before = target && target.sprite.name;
        const result = renameSprite.call(this, targetId, ...rest);
        if (before && anchors[before] && target.sprite.name !== before) {
            anchors = Object.assign({}, anchors, {[target.sprite.name]: anchors[before]});
            delete anchors[before];
            notify();
        }
        return result;
    };
    const deleteSprite = vm.deleteSprite;
    vm.deleteSprite = function (targetId, ...rest) {
        const target = runtime.getTargetById(targetId);
        if (target && anchors[target.sprite.name]) {
            anchors = Object.assign({}, anchors);
            delete anchors[target.sprite.name];
            notify();
        }
        return deleteSprite.call(this, targetId, ...rest);
    };
    placeAll();
};

const getAnchorVm = () => vmRef;

export {ANCHORS, ANCHOR_NAMES, anchorOf, canAnchor, getAnchorVm, installAnchors, offsetOf, setAnchor, sideOf, subscribe};

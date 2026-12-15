/**
 * 2D rigs of sprites: kept per sprite (one skeleton for all its costumes; each costume says which of its shapes
 * follow which bone), saved in the project as `extensionStorage.cozierRig2d`.
 *
 * Posing on the stage: a posed sprite (or clone) gets its own picture, made from its costume with the pose applied.
 * Poses are like graphic effects: they belong to the running project and are cleared when it stops.
 */
import {
    apply, boneNamed, inv, isRestPose, lerpPose, mul, normalizeRig, poseKey, posedSvgText, rotate, scale, worldOf
} from './rig-math';

const KEY = 'cozierRig2d';

let rigs = {}; // sprite name -> rig
let vmRef = null;
const listeners = new Set();
let version = 0;

const notify = () => {
    version++;
    listeners.forEach(fn => fn());
};
const subscribe = fn => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};
const getVersion = () => version;

/** Something you built changed: refresh and tell the editor (restore points, leave warning). */
const changed = () => {
    notify();
    if (vmRef) vmRef.runtime.emitProjectChanged();
};

const EMPTY = normalizeRig(null);
const rigOf = target => (target && target.sprite && rigs[target.sprite.name]) || EMPTY;
const hasRig = target => !!(target && target.sprite && rigs[target.sprite.name] &&
    rigs[target.sprite.name].bones.length);

const setRig = (target, rig) => {
    if (!target || !target.sprite) return;
    rigs = Object.assign({}, rigs, {[target.sprite.name]: normalizeRig(rig)});
    // eslint-disable-next-line no-use-before-define
    target.runtime.targets.filter(t => t.sprite === target.sprite).forEach(t => markDirty(t));
    changed();
};

const costumeOf = target => target && target.getCostumes()[target.currentCostume];
const bindingOf = (target, costume = costumeOf(target)) => (costume && rigOf(target).costumes[costume.name]) || null;

/* ---------- Stage <-> costume coordinates ---------- */

/** The matrix from costume coordinates (y down, from the rotation center) to the stage (y up). */
const stageMatrix = target => {
    const k = target.size / 100;
    let m = [1, 0, 0, -1, target.x, target.y]; // flip y
    let turn = 0;
    let flip = 1;
    if (target.rotationStyle === 'all around') turn = target.direction - 90;
    else if (target.rotationStyle === 'left-right' && target.direction < 0) flip = -1;
    m = mul(m, rotate(turn));
    m = mul(m, scale(flip * k, k));
    const costume = costumeOf(target);
    const res = (costume && costume.bitmapResolution) || 1;
    return mul(m, scale(1 / res));
};
const toCostume = (target, x, y) => apply(inv(stageMatrix(target)), x, y);
const toStage = (target, x, y) => apply(stageMatrix(target), x, y);

/* ---------- Posing on the stage ---------- */

const looks = new WeakMap(); // target -> {skinId, key}
const dirty = new Set();

const poseOf = target => target.cozierPose || {};

const markDirty = target => {
    if (target && !target.isStage) dirty.add(target);
};

const showCostume = target => {
    const look = looks.get(target);
    const costume = costumeOf(target);
    if (!look || !vmRef || !vmRef.renderer || !costume) return;
    if (look.shown) vmRef.renderer.updateDrawableSkinId(target.drawableID, costume.skinId);
    look.shown = false;
};

/** Draw a target with its pose (or its plain costume). */
const render = target => {
    const renderer = vmRef && vmRef.renderer;
    if (!renderer || target.drawableID === undefined || target.drawableID === null) return;
    const costume = costumeOf(target);
    const binding = bindingOf(target, costume);
    const pose = poseOf(target);
    if (!costume || costume.dataFormat !== 'svg' || !binding || isRestPose(pose)) {
        showCostume(target);
        return;
    }
    let look = looks.get(target);
    if (!look) {
        look = {skinId: null, key: '', shown: false};
        looks.set(target, look);
    }
    const key = `${costume.assetId}|${costume.name}|${poseKey(pose)}|${version}`;
    const center = [costume.rotationCenterX, costume.rotationCenterY];
    if (key !== look.key) {
        let text;
        try {
            text = posedSvgText(costume.asset.decodeText(), rigOf(target), binding, pose, center);
        } catch (e) {
            showCostume(target);
            return;
        }
        if (look.skinId === null) look.skinId = renderer.createSVGSkin(text, center);
        else renderer.updateSVGSkin(look.skinId, text, center);
        look.key = key;
    }
    renderer.updateDrawableSkinId(target.drawableID, look.skinId);
    look.shown = true;
    target.runtime.requestRedraw();
};

const flush = () => {
    if (!dirty.size) return;
    const list = Array.from(dirty);
    dirty.clear();
    list.forEach(render);
};

const forget = target => {
    const look = looks.get(target);
    if (look && look.skinId !== null && vmRef && vmRef.renderer) {
        showCostume(target);
        vmRef.renderer.destroySkin(look.skinId);
    }
    looks.delete(target);
    dirty.delete(target);
};

/** Change a target's pose (shown before the next frame is drawn). */
const setPose = (target, pose) => {
    if (!target || target.isStage) return;
    target.cozierPose = isRestPose(pose) ? null : pose;
    markDirty(target);
    if (target.runtime) target.runtime.requestRedraw();
};

const clearPoses = runtime => {
    runtime.targets.forEach(t => {
        if (t.cozierPose || looks.has(t)) {
            t.cozierPose = null;
            forget(t);
        }
    });
};

/* ---------- Glides between poses ---------- */

const glides = new WeakMap(); // target -> {from, to, start, ms, ease}

const glideTo = (target, to, secs, ease) => {
    glides.set(target, {from: poseOf(target), to, start: performance.now(), ms: Math.max(1, secs * 1000), ease});
};

const stepGlides = runtime => {
    runtime.targets.forEach(t => {
        const g = glides.get(t);
        if (!g) return;
        const k = Math.min(1, (performance.now() - g.start) / g.ms);
        setPose(t, lerpPose(g.from, g.to, g.ease ? g.ease(k) : k));
        if (k >= 1) glides.delete(t);
    });
};

const isGliding = target => glides.has(target);
const stopGlide = target => glides.delete(target);

/* ---------- Saving and loading ---------- */

const load = runtime => {
    const data = runtime.extensionStorage && runtime.extensionStorage[KEY];
    rigs = {};
    Object.entries((data && data.sprites) || {}).forEach(([name, rig]) => {
        rigs[name] = normalizeRig(rig);
    });
    clearPoses(runtime);
    notify();
};

let patched = false;
const patchTargets = runtime => {
    if (patched || !runtime.targets.length) return;
    patched = true;
    const proto = Object.getPrototypeOf(runtime.targets[0]);
    // The VM puts the costume's own picture back when the costume changes: pose it again right away
    ['setCostume', 'updateAllDrawableProperties'].forEach(name => {
        const original = proto[name];
        proto[name] = function (...args) {
            const result = original.apply(this, args);
            if (this.cozierPose) {
                const look = looks.get(this);
                if (look) look.shown = false;
                render(this);
            }
            return result;
        };
    });
    const dispose = proto.dispose;
    proto.dispose = function (...args) {
        forget(this);
        return dispose.apply(this, args);
    };
};

/**
 * Hook the VM once.
 * @param {VirtualMachine} vm the VM
 */
const installRig2D = vm => {
    if (vmRef) return;
    vmRef = vm;
    const runtime = vm.runtime;
    patchTargets(runtime);
    runtime.on('targetWasCreated', (target, source) => {
        patchTargets(runtime);
        if (source && source.cozierPose) {
            target.cozierPose = source.cozierPose;
            markDirty(target);
        }
    });
    runtime.on('PROJECT_LOADED', () => load(runtime));
    runtime.on('PROJECT_STOP_ALL', () => {
        clearPoses(runtime);
    });
    runtime.on('AFTER_EXECUTE', () => {
        stepGlides(runtime);
        flush();
    });
    // A costume edited while posed: draw it again
    vm.on('PROJECT_CHANGED', () => runtime.targets.forEach(t => t.cozierPose && markDirty(t)));

    const toJSON = vm.toJSON;
    vm.toJSON = function (optTargetId, ...rest) {
        const json = toJSON.call(this, optTargetId, ...rest);
        if (optTargetId) {
            // One sprite (export, backpack): its rig goes along
            const target = runtime.getTargetById(optTargetId);
            if (!hasRig(target)) return json;
            const one = JSON.parse(json);
            one.extensionStorage = Object.assign({}, one.extensionStorage, {[KEY]: {rig: rigOf(target)}});
            return JSON.stringify(one);
        }
        const names = new Set(runtime.targets.filter(t => t.isOriginal).map(t => t.sprite.name));
        const sprites = {};
        Object.keys(rigs).forEach(name => {
            if (names.has(name) && rigs[name].bones.length) sprites[name] = rigs[name];
        });
        if (!Object.keys(sprites).length) return json;
        const obj = JSON.parse(json);
        obj.extensionStorage = Object.assign({}, obj.extensionStorage, {[KEY]: {sprites}});
        return JSON.stringify(obj);
    };

    const addSprite = vm.addSprite;
    vm.addSprite = function (...args) {
        return addSprite.apply(this, args).then(result => {
            const target = vm.editingTarget;
            const stored = target && target.extensionStorage && target.extensionStorage[KEY];
            if (stored) {
                delete target.extensionStorage[KEY];
                if (stored.rig) setRig(target, stored.rig);
            }
            return result;
        });
    };
    const duplicateSprite = vm.duplicateSprite;
    vm.duplicateSprite = function (targetId, ...rest) {
        const from = runtime.getTargetById(targetId);
        const rig = hasRig(from) ? rigOf(from) : null;
        return duplicateSprite.call(this, targetId, ...rest).then(result => {
            if (rig && vm.editingTarget && vm.editingTarget !== from) setRig(vm.editingTarget, rig);
            return result;
        });
    };
    const renameSprite = vm.renameSprite;
    vm.renameSprite = function (targetId, ...rest) {
        const target = runtime.getTargetById(targetId);
        const before = target && target.sprite.name;
        const result = renameSprite.call(this, targetId, ...rest);
        if (before && rigs[before] && target.sprite.name !== before) {
            rigs = Object.assign({}, rigs, {[target.sprite.name]: rigs[before]});
            delete rigs[before];
            notify();
        }
        return result;
    };
    const deleteSprite = vm.deleteSprite;
    vm.deleteSprite = function (targetId, ...rest) {
        const target = runtime.getTargetById(targetId);
        if (target && rigs[target.sprite.name]) {
            rigs = Object.assign({}, rigs);
            delete rigs[target.sprite.name];
            notify();
        }
        return deleteSprite.call(this, targetId, ...rest);
    };
    // Costumes are bound by name: follow renames
    const renameCostume = vm.renameCostume;
    vm.renameCostume = function (index, newName, ...rest) {
        const target = vm.editingTarget;
        const costume = target && target.getCostumes()[index];
        const before = costume && costume.name;
        const result = renameCostume.call(this, index, newName, ...rest);
        const rig = target && rigs[target.sprite.name];
        if (rig && before && rig.costumes[before] && costume.name !== before) {
            const costumes = Object.assign({}, rig.costumes, {[costume.name]: rig.costumes[before]});
            delete costumes[before];
            rigs = Object.assign({}, rigs, {[target.sprite.name]: Object.assign({}, rig, {costumes})});
            notify();
        }
        return result;
    };
};

const getRigVm = () => vmRef;

/** Where a bone is on the stage: {x, y, tipX, tipY, angle (Scratch direction)}. */
const boneOnStage = (target, name) => {
    const rig = rigOf(target);
    const bone = boneNamed(rig, name);
    if (!bone) return null;
    const w = worldOf(rig, poseOf(target))[bone.id];
    const [x, y] = toStage(target, w.x, w.y);
    const [tipX, tipY] = toStage(target, w.tipX, w.tipY);
    return {x, y, tipX, tipY, angle: 90 - (Math.atan2(tipY - y, tipX - x) * 180 / Math.PI)};
};

export {
    KEY, bindingOf, boneOnStage, changed, costumeOf, getRigVm, getVersion, glideTo, hasRig, installRig2D, isGliding,
    poseOf, rigOf, setPose, setRig, stopGlide, subscribe, toCostume, toStage
};

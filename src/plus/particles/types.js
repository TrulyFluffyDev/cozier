/**
 * Particle types live in the project (runtime.extensionStorage.cozierParticles), so they travel
 * with the .sb3. "My presets" live on this device and can be reused in any project.
 */
import {PRESETS} from './engine';

const KEY = 'cozierParticles';
const MY_PRESETS_KEY = 'cozier:particle-presets';

const listeners = new Set();
let version = 0;

const subscribe = fn => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};
const getVersion = () => version;
const notify = () => {
    version++;
    listeners.forEach(fn => fn(version));
};

const getTypes = runtime => {
    const stored = runtime.extensionStorage && runtime.extensionStorage[KEY];
    return (stored && stored.types && typeof stored.types === 'object') ? stored.types : {};
};

const setTypes = (runtime, types) => {
    runtime.extensionStorage[KEY] = Object.assign({}, runtime.extensionStorage[KEY], {types});
    runtime.emitProjectChanged();
    notify();
};

/**
 * Settings of one of the project's particle types.
 * @param {Runtime} runtime the runtime
 * @param {string} name type name
 * @returns {?object} settings (partial, not normalized), or null if the project doesn't have it
 */
const resolveType = (runtime, name) => {
    const types = getTypes(runtime);
    return Object.prototype.hasOwnProperty.call(types, name) ? types[name] : null;
};

const typeNames = runtime => Object.keys(getTypes(runtime));

/** Every place in the project's blocks where a particle type is picked. */
const usesOf = (runtime, targets = runtime.targets) => {
    const uses = [];
    new Set(targets.map(t => t.blocks)).forEach(blocks => Object.keys(blocks._blocks).forEach(id => {
        const b = blocks._blocks[id];
        if (b.opcode === `${KEY}_menu_types` && b.fields.types) uses.push({blocks, field: b.fields.types});
    }));
    return uses;
};

/** Blocks keep working when a type gets another name. */
const renameInBlocks = (runtime, from, to) => {
    usesOf(runtime).forEach(({blocks, field}) => {
        if (field.value !== from) return;
        field.value = to;
        blocks.resetCache();
    });
};

/** Blocks used to work with presets that weren't in the project: projects made back then get the ones they use. */
const addUsedPresets = runtime => {
    const types = getTypes(runtime);
    const missing = {};
    usesOf(runtime).forEach(({field}) => {
        if (!types[field.value] && PRESETS[field.value]) missing[field.value] = Object.assign({}, PRESETS[field.value]);
    });
    if (!Object.keys(missing).length) return;
    runtime.extensionStorage[KEY] = Object.assign({}, runtime.extensionStorage[KEY],
        {types: Object.assign({}, types, missing)});
};

const getMyPresets = () => {
    try {
        const data = JSON.parse(localStorage.getItem(MY_PRESETS_KEY));
        return data && typeof data === 'object' ? data : {};
    } catch (e) {
        return {};
    }
};

const setMyPresets = presets => {
    try {
        localStorage.setItem(MY_PRESETS_KEY, JSON.stringify(presets));
    } catch (e) {
        // storage full or blocked
    }
    notify();
};

/**
 * Types are saved even before any Particles block is used (the VM only saves extension storage
 * for extensions with blocks in the project, so add it to the JSON ourselves).
 * @param {VM} vm the VM
 */
const installSaveHook = vm => {
    if (vm.cozierParticlesSaveHook) return;
    vm.cozierParticlesSaveHook = true;
    const toJSON = vm.toJSON;
    vm.toJSON = function (optTargetId, ...rest) {
        const json = toJSON.call(this, optTargetId, ...rest);
        const types = getTypes(vm.runtime);
        if (!Object.keys(types).length) return json;
        const obj = JSON.parse(json);
        if (optTargetId) {
            // One sprite (backpack, export): the particles its blocks use come along
            const used = {};
            const target = vm.runtime.getTargetById(optTargetId);
            usesOf(vm.runtime, target ? [target] : []).forEach(({field}) => {
                if (types[field.value]) used[field.value] = types[field.value];
            });
            if (!Object.keys(used).length) return json;
            obj.extensionStorage = Object.assign({}, obj.extensionStorage, {[KEY]: {types: used}});
            return JSON.stringify(obj);
        }
        obj.extensionStorage = Object.assign({}, obj.extensionStorage, {[KEY]: vm.runtime.extensionStorage[KEY]});
        return JSON.stringify(obj);
    };
    const addSprite = vm.addSprite;
    vm.addSprite = function (...args) {
        const kept = vm.runtime.extensionStorage;
        return addSprite.apply(this, args).then(result => {
            // The VM replaces the project's storage with the one of the sprite file
            vm.runtime.extensionStorage = kept;
            const stored = vm.editingTarget && vm.editingTarget.extensionStorage;
            if (stored && stored[KEY] && stored[KEY].types) {
                // What the project already has stays as it is
                setTypes(vm.runtime, Object.assign({}, stored[KEY].types, getTypes(vm.runtime)));
                delete stored[KEY];
            }
            return result;
        });
    };
    // A new project brings its own types
    vm.runtime.on('PROJECT_LOADED', () => {
        addUsedPresets(vm.runtime);
        notify();
    });
    // The menus of the blocks list what the project has
    let shown = '';
    subscribe(() => {
        const now = typeNames(vm.runtime).join('\n');
        if (now === shown) return;
        shown = now;
        vm.extensionManager.refreshBlocks(KEY);
    });
};

export {
    KEY,
    subscribe,
    getVersion,
    getTypes,
    setTypes,
    resolveType,
    typeNames,
    renameInBlocks,
    getMyPresets,
    setMyPresets,
    installSaveHook
};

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
 * Settings for a type name: a project type, else a built-in preset, else sparks.
 * @param {Runtime} runtime the runtime
 * @param {string} name type name
 * @returns {object} settings (partial, not normalized)
 */
const resolveType = (runtime, name) => getTypes(runtime)[name] || PRESETS[name] || PRESETS.sparks;

const typeNames = runtime => {
    const own = Object.keys(getTypes(runtime));
    return own.concat(Object.keys(PRESETS).filter(n => own.indexOf(n) === -1));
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
        if (optTargetId || !Object.keys(types).length) return json;
        const obj = JSON.parse(json);
        obj.extensionStorage = Object.assign({}, obj.extensionStorage, {[KEY]: vm.runtime.extensionStorage[KEY]});
        return JSON.stringify(obj);
    };
    // A new project brings its own types
    vm.runtime.on('PROJECT_LOADED', notify);
};

export {
    KEY,
    subscribe,
    getVersion,
    getTypes,
    setTypes,
    resolveType,
    typeNames,
    getMyPresets,
    setMyPresets,
    installSaveHook
};

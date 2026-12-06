/**
 * Devices: which kind of device the game runs on, and per-device stage sizes saved in the project.
 *
 * Sizes are stored in a minimized comment on the Stage (the same way TurboWarp stores its own
 * settings), so they travel with the .sb3 file even if no Devices blocks are used.
 */

import {getState} from './store';

const CATEGORIES = [
    {id: 'phone', label: 'Phone'},
    {id: 'tablet', label: 'Tablet'},
    {id: 'desktop', label: 'Desktop / laptop'},
    {id: 'tv', label: 'TV'}
];

// Device preview frames -> category
const PREVIEW_CATEGORY = {
    'phone': 'phone',
    'small-phone': 'phone',
    'tablet': 'tablet',
    'laptop': 'desktop',
    'tv': 'tv'
};

const MARKER = '// _snowfall_devices_';
const HEADER = 'SnowFall Mod: stage size for each device. Change it in Device preview.\n';

const isTouch = () => typeof window !== 'undefined' && (
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    navigator.maxTouchPoints > 0
);

/**
 * @returns {string} 'phone' | 'tablet' | 'desktop' | 'tv' for the real device
 */
const detectCategory = () => {
    const shortSide = Math.min(window.screen.width, window.screen.height);
    if (isTouch()) {
        if (shortSide < 600) return 'phone';
        if (shortSide < 1100) return 'tablet';
    }
    if (!isTouch() && window.screen.width >= 2500 && /TV|SmartTV|Tizen|WebOS/i.test(navigator.userAgent)) return 'tv';
    return 'desktop';
};

/**
 * Device the project should behave as: the previewed device while Device preview is open.
 * @returns {string} category id
 */
const currentCategory = () => {
    const state = getState();
    if (state.stageHost === 'device') return PREVIEW_CATEGORY[state.device.id] || 'phone';
    return detectCategory();
};

const currentOrientation = () => {
    const state = getState();
    if (state.stageHost === 'device') {
        const native = state.device.id === 'laptop' || state.device.id === 'tv';
        return native || state.device.landscape ? 'landscape' : 'portrait';
    }
    return window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait';
};

const findComment = stage => Object.values(stage.comments || {})
    .find(c => typeof c.text === 'string' && c.text.includes(MARKER));

/**
 * @param {object} vm VM
 * @returns {Object<string, {width: number, height: number}>} saved sizes by category
 */
const getProfiles = vm => {
    const stage = vm.runtime.getTargetForStage();
    const comment = stage && findComment(stage);
    if (!comment) return {};
    try {
        const json = comment.text.slice(comment.text.indexOf('{'), comment.text.lastIndexOf('}') + 1);
        const parsed = JSON.parse(json);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
        return {};
    }
};

/**
 * @param {object} vm VM
 * @param {Object<string, {width: number, height: number}>} profiles sizes by category
 */
const setProfiles = (vm, profiles) => {
    const stage = vm.runtime.getTargetForStage();
    if (!stage) return;
    const existing = findComment(stage);
    const empty = Object.keys(profiles).length === 0;
    if (empty) {
        if (existing) stage.deleteComment(existing.id);
    } else {
        const text = `${HEADER}${JSON.stringify(profiles)} ${MARKER}`;
        if (existing) {
            existing.text = text;
        } else {
            const id = `snowfall-devices-${Math.random().toString(36)
                .slice(2)}`;
            stage.createComment(id, null, text, 0, 0, 360, 120, true);
        }
    }
    vm.runtime.emitProjectChanged();
    if (vm.editingTarget === stage) vm.emitWorkspaceUpdate();
};

const clampSize = n => Math.max(16, Math.min(4096, Math.round(Number(n) || 0)));

export {
    CATEGORIES,
    PREVIEW_CATEGORY,
    detectCategory,
    currentCategory,
    currentOrientation,
    isTouch,
    getProfiles,
    setProfiles,
    clampSize
};

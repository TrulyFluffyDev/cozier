/**
 * Read and write the selected costume as a canvas, for costume editor Add-ons.
 * Bitmap costumes are edited at their real resolution (Scratch stores them at 2x).
 * Vector costumes are converted to bitmap when an add-on changes them.
 */

import {setState} from '../store';

const undoStack = [];
const MAX_UNDO = 10;
const listeners = new Set();

const notify = () => listeners.forEach(fn => fn(undoStack.length));
const onUndoChange = fn => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};

const loadImage = src => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not read the costume image'));
    image.src = src;
});

const svgToDataURL = svg => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;

/**
 * @param {object} vm VM
 * @returns {{target: object, index: number, costume: object}|null} the costume being edited
 */
const getSelected = vm => {
    const target = vm.editingTarget;
    if (!target) return null;
    const index = target.currentCostume;
    const costume = target.getCostumes()[index];
    return costume ? {target, index, costume} : null;
};

const isVector = vm => {
    const selected = getSelected(vm);
    return !!(selected && selected.costume.dataFormat === 'svg');
};

/**
 * @param {object} vm VM
 * @returns {Promise<{canvas: HTMLCanvasElement, centerX: number, centerY: number, index: number}>} costume pixels
 */
const readCostume = vm => {
    const selected = getSelected(vm);
    if (!selected) return Promise.reject(new Error('No costume selected'));
    const {index, costume, target} = selected;
    const data = vm.getCostume(index);
    const vector = costume.dataFormat === 'svg';
    const scale = vector ? 2 : 1;
    return loadImage(vector ? svgToDataURL(data) : data).then(image => {
        const width = Math.max(1, Math.ceil((image.naturalWidth || image.width) * scale));
        const height = Math.max(1, Math.ceil((image.naturalHeight || image.height) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(image, 0, 0, width, height);
        return {
            canvas,
            index,
            targetId: target.id,
            centerX: (costume.rotationCenterX || 0) * scale,
            centerY: (costume.rotationCenterY || 0) * scale
        };
    });
};

const bumpRevision = () => setState(s => ({costumeRevision: (s.costumeRevision || 0) + 1}));

const writeRaw = (vm, index, canvas, centerX, centerY) => {
    const ctx = canvas.getContext('2d');
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const target = vm.editingTarget;
    const costume = target && target.getCostumes()[index];
    const previousAsset = costume && costume.asset;
    vm.updateBitmap(index, imageData, centerX, centerY, 2);
    // The VM encodes the new image in the background. Reload the paint editor once it's stored,
    // otherwise the editor would reload the old image.
    const started = Date.now();
    const check = () => {
        const current = target && target.getCostumes()[index];
        if (!current || current.asset !== previousAsset || Date.now() - started > 3000) {
            bumpRevision();
        } else {
            setTimeout(check, 30);
        }
    };
    check();
};

/**
 * Save a new image for the selected costume (keeps an undo copy).
 * @param {object} vm VM
 * @param {{canvas, centerX, centerY, index}} before the image before the change
 * @param {{canvas, centerX, centerY}} after the new image
 */
const writeCostume = (vm, before, after) => {
    undoStack.push(before);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    writeRaw(vm, before.index, after.canvas, after.centerX, after.centerY);
    notify();
};

const undo = vm => {
    const last = undoStack.pop();
    if (!last) return;
    const selected = getSelected(vm);
    if (selected && selected.index === last.index && selected.target.id === last.targetId) {
        writeRaw(vm, last.index, last.canvas, last.centerX, last.centerY);
    }
    notify();
};

const canUndo = () => undoStack.length > 0;

const clearUndo = () => {
    undoStack.length = 0;
    notify();
};

export {
    getSelected,
    isVector,
    readCostume,
    writeCostume,
    undo,
    canUndo,
    clearUndo,
    onUndoChange,
    svgToDataURL
};

/**
 * Ready-made HUD sprites for 3D projects: text, buttons and bars drawn on top of the game.
 *
 * They are ordinary 2D sprites (drag them, script them, click them). What they look like is described
 * by `target.cozierHud` and drawn as a vector costume, so it can be changed from the inspector, and
 * from blocks while the game runs (those changes are undone on stop, like the rest of the scene).
 */

const HUD_DEFAULTS = {
    text: {text: 'Score: 0', size: 24, color: '#ffffff', back: '', pin: 'top left'},
    button: {text: 'Button', size: 18, color: '#ffffff', back: '#4c8dff', pin: 'bottom'},
    bar: {text: '', size: 16, color: '#59c06a', back: '#10131a', value: 100, max: 100, width: 160, pin: 'top right'}
};

const PINS = ['none', 'top left', 'top', 'top right', 'left', 'center', 'right', 'bottom left', 'bottom', 'bottom right'];
const MARGIN = 12;

const esc = s => String(s).replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

let measureCtx = null;
const textWidth = (text, size) => {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = `bold ${size}px "Noto Sans", "Sans Serif", sans-serif`;
    return measureCtx.measureText(text).width;
};

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * Draw a HUD element.
 * @param {object} hud its description
 * @return {{svg: string, width: number, height: number}} the costume
 */
const drawHud = hud => {
    const size = Math.max(4, Math.min(200, num(hud.size, 20)));
    if (hud.kind === 'bar') {
        const w = Math.max(10, num(hud.width, 160));
        const max = num(hud.max, 100) || 1;
        const k = Math.max(0, Math.min(1, num(hud.value, 0) / max));
        const inner = Math.max(0, (w - 4) * k);
        const r = Math.min(4, size / 2);
        return {width: w,
            height: size,
            svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${size}" viewBox="0 0 ${w} ${size}">` +
                `<rect width="${w}" height="${size}" rx="${r}" fill="${esc(hud.back || '#10131a')}" fill-opacity="0.75"/>` +
                `${inner > 0 ? `<rect x="2" y="2" width="${inner}" height="${size - 4}" rx="${Math.max(0, r - 1)}" ` +
                `fill="${esc(hud.color)}"/>` : ''}</svg>`};
    }
    const lines = String(hud.text).split('\n');
    const button = hud.kind === 'button';
    const padX = button || hud.back ? size * 0.8 : 4;
    const padY = button || hud.back ? size * 0.4 : 4;
    const line = size * 1.25;
    const w = Math.ceil(Math.max(size, ...lines.map(l => textWidth(l, size))) + (padX * 2));
    const h = Math.ceil((line * lines.length) + (padY * 2));
    const rows = lines.map((l, i) => {
        const at = `x="${w / 2}" y="${(padY + (line * i) + (size * 0.97)).toFixed(2)}" text-anchor="middle" ` +
            `font-family="Sans Serif" font-weight="bold" font-size="${size}"`;
        // A dark edge keeps plain text readable over a bright world
        const edge = hud.back ? '' : `<text ${at} fill="none" stroke="#10131a" stroke-opacity="0.65" ` +
            `stroke-width="${(size / 7).toFixed(2)}" stroke-linejoin="round">${esc(l)}</text>`;
        return `${edge}<text ${at} fill="${esc(hud.color)}">${esc(l)}</text>`;
    }).join('');
    return {width: w,
        height: h,
        svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
            `${hud.back ? `<rect width="${w}" height="${h}" rx="${button ? 6 : 4}" fill="${esc(hud.back)}"/>` : ''}` +
            `${rows}</svg>`};
};

/** Where a sprite goes when it's pinned to an edge or corner of the screen. */
const pinnedAt = (runtime, target, pin, box) => {
    const k = target.size / 100;
    const bounds = box ? null : target.getBounds();
    const w = box ? box.width * k : bounds.right - bounds.left;
    const h = box ? box.height * k : bounds.top - bounds.bottom;
    // A painted sprite's middle isn't always where its picture is
    const ox = box ? 0 : ((bounds.right + bounds.left) / 2) - target.x;
    const oy = box ? 0 : ((bounds.top + bounds.bottom) / 2) - target.y;
    const sw = (runtime.stageWidth || 480) / 2;
    const sh = (runtime.stageHeight || 360) / 2;
    let x = 0;
    let y = 0;
    if (pin.includes('left')) x = -sw + MARGIN + (w / 2);
    if (pin.includes('right')) x = sw - MARGIN - (w / 2);
    if (pin.includes('top')) y = sh - MARGIN - (h / 2);
    if (pin.includes('bottom')) y = -sh + MARGIN + (h / 2);
    return [x - ox, y - oy];
};

/** Put a sprite at an edge or corner of the screen. */
const pinTo = (runtime, target, pin, box) => {
    if (!pin || pin === 'none' || !PINS.includes(pin)) return;
    const hud = target.cozierHudLive || target.cozierHud;
    const at = pinnedAt(runtime, target, pin, box || (hud && drawHud(hud)));
    target.setXY(at[0], at[1], true);
};

/** Whether a HUD sprite is still where its pin put it (not dragged or moved since). */
const isPinned = (runtime, target) => {
    const hud = target.cozierHudLive || target.cozierHud;
    if (!hud || !hud.pin || hud.pin === 'none') return false;
    const at = pinnedAt(runtime, target, hud.pin, drawHud(hud));
    return Math.abs(at[0] - target.x) < 1.5 && Math.abs(at[1] - target.y) < 1.5;
};

/** Change how a HUD sprite looks for good (its costume). */
const editHud = (vm, target, patch) => {
    const stay = target.cozierHud && !patch.pin && !isPinned(vm.runtime, target) ? {pin: 'none'} : null;
    const hud = Object.assign({}, target.cozierHud, stay, patch);
    target.cozierHud = hud;
    const look = drawHud(hud);
    const costume = target.getCostumes()[target.currentCostume];
    vm._updateSvg(costume, look.svg, look.width / 2, look.height / 2);
    pinTo(vm.runtime, target, hud.pin, look);
    vm.runtime.requestRedraw();
    vm.runtime.emitProjectChanged();
};

/** Change how a HUD sprite looks while the game runs (each clone has its own look). */
const showHud = (runtime, target, patch) => {
    const renderer = runtime.renderer;
    const base = target.cozierHudLive || target.cozierHud || {};
    const stay = isPinned(runtime, target) ? null : {pin: 'none'};
    const hud = Object.assign({}, HUD_DEFAULTS[patch.kind || base.kind || 'text'], base, stay, patch);
    const same = target.cozierHudLive && Object.keys(patch).every(k => target.cozierHudLive[k] === patch[k]);
    target.cozierHudLive = hud;
    if (!renderer || (same && !patch.pin)) return;
    const look = drawHud(hud);
    const center = [look.width / 2, look.height / 2];
    if (typeof target.cozierHudSkin === 'number') {
        renderer.updateSVGSkin(target.cozierHudSkin, look.svg, center);
    } else {
        const id = renderer.createSVGSkin(look.svg, center);
        target.cozierHudSkin = id;
        // Pictures load a moment later: keep the old look until then, so it never blinks
        renderer._allSkins[id]._svgImage.addEventListener('load', () => {
            if (target.cozierHudSkin !== id) return;
            renderer.updateDrawableSkinId(target.drawableID, id);
            runtime.requestRedraw();
        }, {once: true});
    }
    pinTo(runtime, target, hud.pin, look);
    runtime.requestRedraw();
};

/** Back to the sprite's own costume. */
const resetHud = (runtime, target) => {
    const skin = target.cozierHudSkin;
    if (!target.cozierHudLive) return;
    const pinned = isPinned(runtime, target);
    delete target.cozierHudLive;
    delete target.cozierHudSkin;
    if (typeof skin !== 'number' || !runtime.renderer) return;
    if (runtime.targets.includes(target)) {
        target.updateAllDrawableProperties();
        if (pinned && target.cozierHud) pinTo(runtime, target, target.cozierHud.pin, drawHud(target.cozierHud));
    }
    runtime.renderer.destroySkin(skin);
};

export {
    HUD_DEFAULTS,
    PINS,
    drawHud,
    editHud,
    isPinned,
    pinTo,
    resetHud,
    showHud
};

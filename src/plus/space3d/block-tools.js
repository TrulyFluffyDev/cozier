/** Small things all 3D block categories use. */
import {objectTargets} from './state';

const icon = (fill, inner) => `data:image/svg+xml;base64,${btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">` +
    `<circle cx="20" cy="20" r="20" fill="${fill}"/>${inner}</svg>`
)}`;

const cast = {
    num: v => {
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
    },
    str: v => String(v)
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const objectMenu = (runtime, extra = []) => {
    const names = objectTargets(runtime, false).map(t => t.sprite.name);
    const items = extra.concat(names.map(n => ({text: n, value: n})));
    return items.length ? items : [{text: '(no objects yet)', value: ''}];
};

/**
 * The compiler only lets a forever loop wait for the next frame when something asked for a redraw.
 * 3D blocks change the world, not the 2D stage, so every command asks for one itself.
 * @param {function} create returns the extension class
 * @return {function} returns the wrapped class
 */
const withRedraw = create => () => {
    const Base = create();
    return class extends Base {
        constructor (runtime) {
            super(runtime);
            this.getInfo().blocks.forEach(block => {
                if (!block || block.blockType !== 'command' || typeof this[block.opcode] !== 'function') return;
                const run = this[block.opcode].bind(this);
                this[block.opcode] = (args, util) => {
                    runtime.requestRedraw();
                    return run(args, util);
                };
            });
        }
    };
};

// Short ways to write a block's arguments
const text = (defaultValue, menu) => Object.assign({type: 'string', defaultValue}, menu && {menu});
const number = defaultValue => ({type: 'number', defaultValue});

export {cast, clamp, icon, number, objectMenu, text, withRedraw};

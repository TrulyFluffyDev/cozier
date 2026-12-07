/**
 * Vector design operations for the costume editor, done directly on scratch-paint's paper.js shapes.
 * Nothing here rasterizes: every change stays a vector and goes through scratch-paint's own
 * save + undo pipeline.
 */

import paper from '@turbowarp/paper';
import {getSelectedRootItems, getSelectedLeafItems, clearSelection} from 'scratch-paint/src/helper/selection';
import {CENTER} from 'scratch-paint/src/helper/view';

// scratch-paint imports vectors at 2x, so 2 paper units = 1 costume pixel
const SCALE = 2;

const getPaintLayer = () => {
    if (!paper.project) return null;
    return paper.project.layers.find(l => l.data && l.data.isPaintingLayer) || paper.project.activeLayer;
};

/**
 * Find scratch-paint's image updater (it exports the SVG, saves it and records undo).
 * @returns {object|null} component instance with handleUpdateImage
 */
const findUpdater = () => {
    const el = document.querySelector('[class*="paint-editor_editor-container_"]');
    if (!el) return null;
    const key = Object.keys(el).find(k => k.startsWith('__reactInternalInstance$') || k.startsWith('__reactFiber$'));
    let fiber = key ? el[key] : null;
    while (fiber) {
        const node = fiber.stateNode;
        if (node && typeof node.handleUpdateImage === 'function' && typeof node.handleUpdateVector === 'function') {
            return node;
        }
        fiber = fiber.return;
    }
    return null;
};

// scratch-paint's clearSelection expects a redux callback; we refresh redux ourselves after each change
const deselectAll = () => clearSelection(() => {});

const roots = () => getSelectedRootItems().filter(item => item && item.parent);
const leaves = () => getSelectedLeafItems().filter(item => item && item.parent);

const unionBounds = items => items.reduce((acc, item) => (acc ? acc.unite(item.bounds) : item.bounds.clone()), null);

const isPathItem = item => item instanceof paper.Path || item instanceof paper.CompoundPath;

const sortBottomToTop = items => items.slice().sort((a, b) => (a.isBelow(b) ? -1 : (b.isBelow(a) ? 1 : 0)));

// ---------------------------------------------------------------------------
// Geometry (values in costume pixels; x/y = center relative to the rotation center, y up like Scratch)
// ---------------------------------------------------------------------------

const getGeometry = () => {
    const items = roots();
    if (!items.length) return null;
    const b = unionBounds(items);
    return {
        x: (b.center.x - CENTER.x) / SCALE,
        y: (CENTER.y - b.center.y) / SCALE,
        w: b.width / SCALE,
        h: b.height / SCALE,
        count: items.length
    };
};

const setGeometry = (field, value, keepRatio) => {
    const items = roots();
    if (!items.length || !isFinite(value)) return false;
    const b = unionBounds(items);
    if (field === 'x' || field === 'y') {
        const target = field === 'x' ?
            new paper.Point((value * SCALE) + CENTER.x, b.center.y) :
            new paper.Point(b.center.x, CENTER.y - (value * SCALE));
        const delta = target.subtract(b.center);
        items.forEach(item => item.translate(delta));
        return true;
    }
    const size = Math.max(0.5, value) * SCALE;
    let sx = 1;
    let sy = 1;
    if (field === 'w' && b.width > 0) sx = size / b.width;
    if (field === 'h' && b.height > 0) sy = size / b.height;
    if (keepRatio) {
        if (field === 'w') sy = sx;
        else sx = sy;
    }
    // Scale around the center so X/Y (which show the center) stay put
    items.forEach(item => item.scale(sx, sy, b.center));
    return true;
};

const rotateBy = degrees => {
    const items = roots();
    if (!items.length) return false;
    const center = unionBounds(items).center;
    items.forEach(item => item.rotate(degrees, center));
    return true;
};

const centerOnRotationPoint = () => {
    const items = roots();
    if (!items.length) return false;
    const delta = CENTER.subtract(unionBounds(items).center);
    items.forEach(item => item.translate(delta));
    return true;
};

// ---------------------------------------------------------------------------
// Align & distribute
// ---------------------------------------------------------------------------

const align = edge => {
    const items = roots();
    if (items.length < 2) return false;
    const b = unionBounds(items);
    items.forEach(item => {
        const ib = item.bounds;
        let dx = 0;
        let dy = 0;
        if (edge === 'left') dx = b.left - ib.left;
        if (edge === 'hcenter') dx = b.center.x - ib.center.x;
        if (edge === 'right') dx = b.right - ib.right;
        if (edge === 'top') dy = b.top - ib.top;
        if (edge === 'vcenter') dy = b.center.y - ib.center.y;
        if (edge === 'bottom') dy = b.bottom - ib.bottom;
        item.translate(new paper.Point(dx, dy));
    });
    return true;
};

const distribute = axis => {
    const items = roots();
    if (items.length < 3) return false;
    const horizontal = axis === 'h';
    const sorted = items.slice().sort((a, b) => (horizontal ?
        a.bounds.center.x - b.bounds.center.x :
        a.bounds.center.y - b.bounds.center.y));
    const first = sorted[0].bounds;
    const last = sorted[sorted.length - 1].bounds;
    const span = horizontal ? last.right - first.left : last.bottom - first.top;
    const total = sorted.reduce((sum, item) => sum + (horizontal ? item.bounds.width : item.bounds.height), 0);
    const gap = (span - total) / (sorted.length - 1);
    let cursor = horizontal ? first.left : first.top;
    sorted.forEach(item => {
        const ib = item.bounds;
        if (horizontal) {
            item.translate(new paper.Point(cursor - ib.left, 0));
            cursor += ib.width + gap;
        } else {
            item.translate(new paper.Point(0, cursor - ib.top));
            cursor += ib.height + gap;
        }
    });
    return true;
};

// ---------------------------------------------------------------------------
// Boolean shape operations
// ---------------------------------------------------------------------------

const canBoolean = () => {
    const items = roots();
    return items.length >= 2 && items.every(isPathItem);
};

const booleanOp = op => {
    if (!canBoolean()) return false;
    const items = sortBottomToTop(roots());
    const bottom = items[0];
    const top = items[items.length - 1];
    let result;
    if (op === 'subtract') {
        const others = items.slice(1).reduce((acc, item) => (acc ? acc.unite(item, {insert: false}) : item.clone({insert: false})), null);
        result = bottom.subtract(others, {insert: false});
    } else {
        const method = {union: 'unite', intersect: 'intersect', exclude: 'exclude'}[op];
        result = items.slice(1).reduce((acc, item) => acc[method](item, {insert: false}), items[0].clone({insert: false}));
    }
    // The bottom shape is usually the base (e.g. a body), so its color is kept
    const styleSource = bottom;
    result.style = styleSource.style;
    result.opacity = styleSource.opacity;
    result.insertAbove(top);
    items.forEach(item => item.remove());
    deselectAll();
    result.selected = true;
    return true;
};

// Join shapes into one compound shape (overlaps become holes) without merging outlines
const combine = () => {
    const items = sortBottomToTop(roots()).filter(isPathItem);
    if (items.length < 2) return false;
    const top = items[items.length - 1];
    const compound = new paper.CompoundPath({insert: false});
    compound.style = items[0].style;
    items.forEach(item => {
        const children = item instanceof paper.CompoundPath ? item.removeChildren() : [item.clone({insert: false})];
        compound.addChildren(children);
    });
    compound.insertAbove(top);
    items.forEach(item => item.remove());
    deselectAll();
    compound.selected = true;
    return true;
};

const breakApart = () => {
    const compounds = roots().filter(item => item instanceof paper.CompoundPath);
    if (!compounds.length) return false;
    deselectAll();
    compounds.forEach(compound => {
        const style = compound.style;
        const children = compound.removeChildren();
        children.forEach(child => {
            child.style = style;
            child.insertAbove(compound);
            child.selected = true;
        });
        compound.remove();
    });
    return true;
};

// ---------------------------------------------------------------------------
// Path tools
// ---------------------------------------------------------------------------

const eachPath = (fn, items) => {
    let changed = false;
    (items || leaves()).forEach(item => {
        if (item instanceof paper.Path) {
            fn(item);
            changed = true;
        } else if (item instanceof paper.CompoundPath) {
            item.children.forEach(child => fn(child));
            changed = true;
        }
    });
    return changed;
};

const pathOp = op => {
    switch (op) {
    case 'simplify':
        return eachPath(p => p.simplify(1.5));
    case 'smooth':
        return eachPath(p => p.smooth({type: 'continuous'}));
    case 'flatten':
        return eachPath(p => p.flatten(1));
    case 'reverse':
        return eachPath(p => p.reverse());
    case 'round':
        return eachPath(p => p.segments.forEach(s => {
            s.point = new paper.Point(Math.round(s.point.x / SCALE) * SCALE, Math.round(s.point.y / SCALE) * SCALE);
        }));
    }
    return false;
};

// ---------------------------------------------------------------------------
// Appearance
// ---------------------------------------------------------------------------

const getOpacity = () => {
    const items = roots();
    return items.length ? Math.round(items[0].opacity * 100) : 100;
};

const setOpacity = percent => {
    const items = roots();
    if (!items.length) return false;
    items.forEach(item => {
        item.opacity = Math.max(0, Math.min(100, percent)) / 100;
    });
    return true;
};

const setStroke = (prop, value) => {
    let changed = false;
    leaves().forEach(item => {
        if (!item.strokeColor && prop === 'dash') return;
        if (prop === 'dash') {
            const w = Math.max(1, item.strokeWidth || 1);
            if (value === 'none') item.dashArray = [];
            if (value === 'dashed') item.dashArray = [w * 3, w * 2];
            if (value === 'dotted') {
                item.dashArray = [0.01, w * 2];
                item.strokeCap = 'round';
            }
        } else if (prop === 'cap') {
            item.strokeCap = value;
        } else if (prop === 'join') {
            item.strokeJoin = value;
        }
        changed = true;
    });
    return changed;
};

// Recolor every fill, stroke and gradient stop of the selection (or the whole drawing)
const recolor = mode => {
    const layer = getPaintLayer();
    const all = layer ? layer.getItems({recursive: true}).filter(i => !i.children || !i.children.length) : [];
    const items = roots().length ? leaves() : all;
    const adjust = color => {
        if (!color) return color;
        if (color.gradient) {
            color.gradient.stops.forEach(stop => {
                stop.color = adjust(stop.color);
            });
            return color;
        }
        const c = color.clone();
        if (mode === 'hue+') c.hue += 30;
        if (mode === 'hue-') c.hue -= 30;
        if (mode === 'lighter') c.lightness = Math.min(1, c.lightness + 0.08);
        if (mode === 'darker') c.lightness = Math.max(0, c.lightness - 0.08);
        if (mode === 'saturate') c.saturation = Math.min(1, c.saturation + 0.12);
        if (mode === 'desaturate') c.saturation = Math.max(0, c.saturation - 0.12);
        if (mode === 'gray') c.saturation = 0;
        if (mode === 'invert') {
            c.red = 1 - c.red;
            c.green = 1 - c.green;
            c.blue = 1 - c.blue;
        }
        return c;
    };
    let changed = false;
    items.forEach(item => {
        if (item.fillColor) {
            item.fillColor = adjust(item.fillColor);
            changed = true;
        }
        if (item.strokeColor) {
            item.strokeColor = adjust(item.strokeColor);
            changed = true;
        }
    });
    return changed;
};

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

const typeLabel = item => {
    if (item instanceof paper.Group) return 'Group';
    if (item instanceof paper.PointText) return 'Text';
    if (item instanceof paper.CompoundPath) return 'Compound shape';
    if (item instanceof paper.Raster) return 'Image';
    if (item instanceof paper.Path) {
        if (item.closed && item.segments.length === 4) return item.hasHandles() ? 'Ellipse' : 'Rectangle';
        return item.closed ? 'Shape' : 'Line';
    }
    return 'Item';
};

const listLayers = () => {
    const layer = getPaintLayer();
    if (!layer) return [];
    return layer.children.slice().reverse()
        .filter(item => !(item.data && item.data.isHelperItem))
        .map(item => ({
            item,
            id: item.id,
            label: item.name || typeLabel(item),
            visible: item.visible,
            locked: item.locked,
            selected: item.selected || item.fullySelected
        }));
};

const selectOnly = item => {
    deselectAll();
    if (!item.locked) item.selected = true;
};

const moveLayer = (item, direction) => {
    if (direction === 'up' && item.nextSibling) {
        item.insertAbove(item.nextSibling);
        return true;
    }
    if (direction === 'down' && item.previousSibling) {
        item.insertBelow(item.previousSibling);
        return true;
    }
    return false;
};

/**
 * Save the drawing through scratch-paint (export + undo) after a change.
 * @returns {boolean} whether the save could be triggered
 */
const commit = () => {
    const updater = findUpdater();
    if (!updater) return false;
    updater.handleUpdateImage();
    if (paper.view) paper.view.update();
    return true;
};

// ---------------------------------------------------------------------------
// Effects (baked as editable vector shapes placed under / around the art)
// ---------------------------------------------------------------------------

const targetsOrAll = () => {
    const items = roots();
    if (items.length) return items;
    const layer = getPaintLayer();
    return layer ? layer.children.filter(i => !(i.data && i.data.isHelperItem) && i.visible) : [];
};

const paintAll = (item, color, width) => {
    const apply = i => {
        if (i.children && i.children.length && !(i instanceof paper.CompoundPath)) {
            i.children.slice().forEach(apply);
            return;
        }
        // Invisible helpers (e.g. a transparent full-size box) must not become part of the effect
        const hasFill = i.fillColor && i.fillColor.alpha > 0;
        const hasStroke = i.strokeColor && i.strokeColor.alpha > 0 && i.strokeWidth > 0;
        if ((!hasFill && !hasStroke) || !i.visible || i.opacity === 0) {
            i.remove();
            return;
        }
        i.fillColor = color;
        if (width) {
            i.strokeColor = color;
            i.strokeWidth = width;
            i.strokeJoin = 'round';
            i.strokeCap = 'round';
        } else {
            i.strokeColor = i.strokeColor ? color : null;
        }
        i.dashArray = [];
    };
    apply(item);
};

/**
 * Add an outline, drop shadow or glow behind the selection (or whole costume).
 * @param {string} kind outline | shadow | glow
 * @param {object} opts {color, size} size in costume pixels
 * @returns {boolean} changed
 */
const addEffect = (kind, opts = {}) => {
    const items = sortBottomToTop(targetsOrAll());
    if (!items.length) return false;
    const size = (opts.size || 3) * SCALE;
    const bottom = items[0];
    const make = (color, width, offset, opacity) => {
        const copy = new paper.Group(items.map(i => i.clone({insert: false})));
        paintAll(copy, new paper.Color(color), width);
        if (offset) copy.translate(offset);
        copy.opacity = opacity;
        copy.name = `${kind[0].toUpperCase()}${kind.slice(1)}`;
        copy.insertBelow(bottom);
        return copy;
    };
    if (kind === 'outline') make(opts.color || '#1b1f29', size * 2, null, 1);
    if (kind === 'shadow') make(opts.color || '#000000', 0, new paper.Point(size, size), 0.3);
    if (kind === 'glow') {
        make(opts.color || '#8ccaf2', size * 4, null, 0.18);
        make(opts.color || '#8ccaf2', size * 2, null, 0.3);
    }
    return true;
};

// Mirror copy (symmetry) around the rotation center, or N copies around it
const mirror = axis => {
    const items = roots();
    if (!items.length) return false;
    items.forEach(item => {
        const copy = item.clone();
        copy.scale(axis === 'h' ? -1 : 1, axis === 'v' ? -1 : 1, CENTER);
        copy.insertAbove(item);
    });
    return true;
};

const radialRepeat = count => {
    const items = roots();
    if (!items.length || count < 2) return false;
    items.forEach(item => {
        for (let k = 1; k < count; k++) {
            const copy = item.clone();
            copy.rotate((360 / count) * k, CENTER);
        }
    });
    return true;
};

// ---------------------------------------------------------------------------
// Performance
// ---------------------------------------------------------------------------

const allLeaves = () => {
    const layer = getPaintLayer();
    const isLeaf = i => !i.children || i.children.length === 0 || i instanceof paper.CompoundPath;
    return layer ? layer.getItems({recursive: true}).filter(i => !(i.data && i.data.isHelperItem) && isLeaf(i)) : [];
};

const stats = () => {
    let points = 0;
    let paths = 0;
    let images = 0;
    allLeaves().forEach(i => {
        if (i instanceof paper.Raster) images++;
        if (i instanceof paper.Path) {
            paths++;
            points += i.segments.length;
        }
        if (i instanceof paper.CompoundPath) {
            paths++;
            i.children.forEach(c => {
                points += c.segments ? c.segments.length : 0;
            });
        }
    });
    return {points, paths, images};
};

// Simplify every path a little: same look, far fewer points
const optimize = () => {
    let changed = false;
    allLeaves().forEach(i => {
        const list = i instanceof paper.CompoundPath ? i.children : [i];
        list.forEach(p => {
            if (p instanceof paper.Path && p.segments.length > 8) {
                p.simplify(1.5);
                changed = true;
            }
        });
    });
    return changed;
};
// Clipping mask: the bottom selected shape clips everything above it (stays editable)
const clipMask = () => {
    const items = sortBottomToTop(roots());
    if (items.length < 2) return false;
    const top = items[items.length - 1];
    const group = new paper.Group();
    group.insertAbove(top);
    group.addChildren(items);
    group.clipped = true;
    group.name = 'Clipping mask';
    deselectAll();
    group.selected = true;
    return true;
};

const releaseMask = () => {
    let changed = false;
    roots().forEach(item => {
        if (!(item instanceof paper.Group) || !item.clipped) return;
        const kids = item.children.slice();
        kids.forEach(k => {
            k.clipMask = false;
        });
        if (kids[0] && !kids[0].fillColor && !kids[0].strokeColor) kids[0].fillColor = '#cccccc';
        item.clipped = false;
        kids.forEach(k => k.insertBelow(item));
        item.remove();
        changed = true;
    });
    return changed;
};

export {
    SCALE,
    getPaintLayer,
    getGeometry,
    setGeometry,
    rotateBy,
    centerOnRotationPoint,
    align,
    distribute,
    canBoolean,
    booleanOp,
    combine,
    breakApart,
    pathOp,
    getOpacity,
    setOpacity,
    setStroke,
    recolor,
    listLayers,
    selectOnly,
    moveLayer,
    commit,
    roots,
    leaves,
    addEffect,
    mirror,
    radialRepeat,
    stats,
    optimize,
    clipMask,
    releaseMask
};

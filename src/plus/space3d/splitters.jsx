/**
 * Drag handles on the 3D editor's panel edges: left column, right column and output height.
 * Sizes are kept in localStorage so the layout stays the way you left it.
 */
import React, {useEffect} from 'react';

import styles from './engine.css';

const KEY = 'cozier:engine-layout';

const LIMITS = {
    left: [180, 460],
    right: [200, 480],
    bottom: [36, 520]
};

const VARS = {left: '--engine-left', right: '--engine-right', bottom: '--engine-bottom'};

const clamp = (side, v) => Math.max(LIMITS[side][0], Math.min(LIMITS[side][1], Math.round(v)));

const readLayout = () => {
    try {
        return JSON.parse(localStorage.getItem(KEY)) || {};
    } catch (e) {
        return {};
    }
};

const applyLayout = layout => {
    const root = document.documentElement.style;
    Object.keys(VARS).forEach(side => {
        if (layout[side]) root.setProperty(VARS[side], `${layout[side]}px`);
        else root.removeProperty(VARS[side]);
    });
};

/** Current size of a panel in px (as drawn). */
const measure = side => {
    const sel = {left: '[data-tour="tree"]', right: '[data-tour="inspector"]', bottom: '[data-engine-output]'}[side];
    const el = document.querySelector(sel);
    if (!el) return 0;
    const r = (side === 'left' ? el.parentElement : el).getBoundingClientRect();
    return side === 'bottom' ? r.height : r.width;
};

const startDrag = (side, e) => {
    e.preventDefault();
    const start = side === 'bottom' ? e.clientY : e.clientX;
    const from = measure(side);
    const layout = readLayout();
    document.documentElement.classList.add('cozier-resizing');
    const onMove = ev => {
        const delta = (side === 'bottom' ? ev.clientY : ev.clientX) - start;
        // Left grows to the right; right and the output grow towards the middle
        layout[side] = clamp(side, side === 'left' ? from + delta : from - delta);
        applyLayout(layout);
    };
    const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        document.documentElement.classList.remove('cozier-resizing');
        try {
            localStorage.setItem(KEY, JSON.stringify(layout));
        } catch (err) {
            // not saved; the layout still applies for now
        }
        window.dispatchEvent(new Event('resize'));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
};

const reset = side => {
    const layout = readLayout();
    delete layout[side];
    applyLayout(layout);
    try {
        localStorage.setItem(KEY, JSON.stringify(layout));
    } catch (e) {
        // ignore
    }
    window.dispatchEvent(new Event('resize'));
};

const Splitters = () => {
    useEffect(() => {
        applyLayout(readLayout());
        return () => applyLayout({});
    }, []);
    return ['left', 'right', 'bottom'].map(side => (
        <div
            key={side}
            className={`${styles.splitter} ${styles[`split-${side}`]}`}
            title="Drag to resize · double-click to reset"
            onPointerDown={e => startDrag(side, e)}
            onDoubleClick={() => reset(side)}
        />
    ));
};

export default Splitters;

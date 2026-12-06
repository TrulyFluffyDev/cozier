/**
 * Workspace look & layout preferences: the refreshed "Cozier look" (optional) and Focus mode.
 */

import {getState, setState} from './store';

const LOOK_KEY = 'cozier:look';

const readLook = () => {
    try {
        return localStorage.getItem(LOOK_KEY) !== 'off';
    } catch (e) {
        return true;
    }
};

setState({look: readLook(), focus: false});

const setLook = on => {
    try {
        localStorage.setItem(LOOK_KEY, on ? 'on' : 'off');
    } catch (e) {
        // ignore
    }
    setState({look: on});
};

const toggleLook = () => setLook(!getState().look);

const toggleFocus = () => {
    setState(s => ({focus: !s.focus}));
    // Let Blockly and the stage measure their new size
    setTimeout(() => window.dispatchEvent(new Event('resize')), 0);
};

/**
 * Apply look classes to <html>.
 * @param {{look: boolean, focus: boolean}} state plus state
 * @param {boolean} isDark whether the GUI theme is dark
 */
const applyLookClasses = (state, isDark) => {
    const root = document.documentElement;
    root.classList.toggle('cozier-look', !!state.look);
    root.classList.toggle('cozier-dark', !!isDark);
    root.classList.toggle('cozier-light', !isDark);
    root.classList.toggle('cozier-focus-code', !!state.focus);
};

export {
    setLook,
    toggleLook,
    toggleFocus,
    applyLookClasses
};

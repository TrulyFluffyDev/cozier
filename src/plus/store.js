// Small observable store for the "plus" editor features.
// Kept separate from redux so our additions stay isolated from upstream TurboWarp code.

import {useEffect, useState} from 'react';

const listeners = new Set();

let state = {
    paletteOpen: false,
    textBlocks: null, // null | {mode: 'import' | 'export', text: string}
    findUses: null, // null | {kind, id, name, targetId}
    // Where the stage is currently displayed: 'main' | 'popout' | 'device'
    stageHost: 'main',
    device: {
        id: 'phone',
        landscape: true,
        controls: true
    }
};

const getState = () => state;

const setState = patch => {
    state = Object.assign({}, state, typeof patch === 'function' ? patch(state) : patch);
    for (const listener of listeners) listener(state);
};

const subscribe = listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

const usePlusState = () => {
    const [current, setCurrent] = useState(state);
    useEffect(() => subscribe(setCurrent), []);
    return current;
};

// Actions registered by other parts of the GUI (menu bar, blocks...) so the
// command palette can trigger them without importing those components.
const actions = {};
const registerActions = obj => Object.assign(actions, obj);
const unregisterActions = names => names.forEach(name => delete actions[name]);
const getAction = name => actions[name] || null;

export {
    getState,
    setState,
    subscribe,
    usePlusState,
    registerActions,
    unregisterActions,
    getAction
};

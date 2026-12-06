/**
 * Cozier plugin API: lets anyone add their own tools to the costume editor.
 *
 * A plugin is a plain .js file. It receives `cozier` and calls cozier.addDesignTool:
 *
 *     cozier.addDesignTool({
 *         label: 'Make it pink',
 *         hint: 'fills the selection with pink',
 *         run: ({paper, ops}) => {
 *             ops.leaves().forEach(item => { item.fillColor = '#ff8fc8'; });
 *             return true; // true = save the change (undoable)
 *         }
 *     });
 *
 * Plugins are remembered on this device and run each time the editor starts.
 */

import paper from '@turbowarp/paper';
import * as ops from './vector/vector-ops';

const STORAGE_KEY = 'cozier:plugins';
const tools = [];
const listeners = new Set();
const emit = () => listeners.forEach(fn => fn(tools.slice()));

const api = {
    version: 1,
    paper,
    ops,
    addDesignTool (tool) {
        if (!tool || typeof tool.run !== 'function' || !tool.label) throw new Error('A tool needs a label and a run function');
        tools.push(tool);
        emit();
    }
};

const runPlugin = (name, source) => {
    try {
        // eslint-disable-next-line no-new-func
        new Function('cozier', source)(api);
        return null;
    } catch (e) {
        return `${name}: ${e.message}`;
    }
};

const saved = () => {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
    } catch (e) {
        return [];
    }
};

let started = false;
const start = () => {
    if (started) return;
    started = true;
    window.cozier = api;
    saved().forEach(p => runPlugin(p.name, p.source));
};

const installFromFile = file => file.text().then(source => {
    const error = runPlugin(file.name, source);
    if (!error) {
        const list = saved().filter(p => p.name !== file.name);
        list.push({name: file.name, source});
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    }
    return error;
});

const removeAll = () => {
    localStorage.removeItem(STORAGE_KEY);
    tools.length = 0;
    emit();
};

const getTools = () => tools.slice();
const onToolsChanged = fn => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};

export {start, installFromFile, removeAll, getTools, onToolsChanged, saved as installedPlugins};

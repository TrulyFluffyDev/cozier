import PropTypes from 'prop-types';
import React, {useEffect, useMemo, useRef, useState} from 'react';

import {setState} from '../store';
import {listSearchables, describeQuery, KIND_LABELS} from '../find-uses';
import {vmBlockToText} from '../blocks-text';
import {jumpToBlock, refs} from '../workspace';
import styles from '../plus.css';

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl';

/**
 * Score how well a label matches the query. Every query word must appear somewhere.
 * @param {string} label item label
 * @param {Array<string>} words lower-case query words
 * @returns {number} score, or -1 when it doesn't match
 */
const scoreItem = (label, words) => {
    const lower = label.toLowerCase();
    let score = 0;
    for (const word of words) {
        const index = lower.indexOf(word);
        if (index === -1) return -1;
        score += index === 0 ? 30 : (lower[index - 1] === ' ' ? 20 : 5);
    }
    return score - (label.length / 100);
};

const buildCommands = ({vm, run}) => {
    const commands = [];
    const add = (group, label, action, extra) => commands.push(Object.assign({group, label, action}, extra));

    // ---- Project ----
    add('Run', 'Run project (green flag)', () => vm.greenFlag(), {keys: ''});
    add('Run', 'Stop all', () => vm.stopAll());
    add('Run', `${vm.runtime.turboMode ? 'Turn off' : 'Turn on'} turbo mode`, () => vm.setTurboMode(!vm.runtime.turboMode));
    add('File', 'New project', () => run('newProject'));
    add('File', 'Load project from your computer', () => run('openFile'), {keys: `${MOD}+O`});
    add('File', 'Save project', () => run('saveProject'), {keys: `${MOD}+S`});
    add('File', 'Restore points', () => run('restorePoints'));

    // ---- Editor ----
    add('Editor', 'Go to Code tab', () => run('showCodeTab'));
    add('Editor', 'Go to Costumes tab', () => run('showCostumesTab'));
    add('Editor', 'Go to Sounds tab', () => run('showSoundsTab'));
    add('Editor', 'Choose a sprite from the library', () => run('openSpriteLibrary'));
    add('Editor', 'Add an extension', () => run('openExtensionLibrary'));
    add('Editor', 'Clean up blocks', () => run('cleanUpBlocks'));
    add('Editor', 'Add blocks from text…', () => setState({textBlocks: {mode: 'import', text: ''}}));
    add('Editor', 'Copy all scripts as text', () => run('copyAllScriptsAsText'));
    add('Editor', 'View this sprite’s code as text', () => setState({textBlocks: {mode: 'export', text: ''}}));
    add('Editor', 'Switch light / dark mode', () => run('toggleDarkMode'));
    add('Editor', 'Focus mode: hide the stage to code full width', () => run('toggleFocus'), {keys: `${MOD}+Shift+F`});
    add('Editor', 'Turn the Cozier look on / off', () => run('toggleLook'));
    add('Editor', 'SLEEPR account…', () => setState({sleeprDialog: true}));
    add('Editor', 'Addon settings', () => run('addonSettings'));
    add('Editor', 'Advanced settings', () => run('advancedSettings'));

    // ---- Preview ----
    add('Preview', 'Device preview (phone, tablet…)', () => setState({stageHost: 'device'}));
    add('Preview', 'Pop out the stage into its own window', () => setState({stageHost: 'popout'}));
    add('Preview', 'Full screen stage', () => run('fullScreen'));
    add('Preview', 'Small stage', () => run('smallStage'));
    add('Preview', 'Normal stage', () => run('normalStage'));

    // ---- Sprites ----
    for (const target of vm.runtime.targets) {
        if (!target.isOriginal) continue;
        const name = target.isStage ? 'Stage' : target.getName();
        add('Sprite', `Go to ${target.isStage ? 'the Stage' : `sprite: ${name}`}`, () => {
            run('showCodeTab');
            vm.setEditingTarget(target.id);
        });
    }

    // ---- Scripts of the current sprite ----
    const editing = vm.editingTarget;
    if (editing) {
        const toolboxXML = refs.getToolboxXML();
        const blocks = editing.blocks._blocks;
        for (const id of editing.blocks.getScripts()) {
            const block = blocks[id];
            if (!block || block.shadow) continue;
            let text;
            try {
                text = vmBlockToText(blocks, id, toolboxXML);
            } catch (e) {
                text = block.opcode;
            }
            add('Script', text, () => jumpToBlock(editing.id, id), {mono: true});
        }
    }

    // ---- Find all uses ----
    for (const query of listSearchables(vm)) {
        const detail = query.owner && (query.kind === 'procedure' || query.local) ? `in ${query.owner}` : '';
        add('Find uses', `Find uses of ${describeQuery(query)}`, () => setState({findUses: query}), {
            detail,
            keywords: KIND_LABELS[query.kind]
        });
    }
    return commands;
};

const CommandPalette = ({vm, run}) => {
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState(0);
    const inputRef = useRef(null);
    const listRef = useRef(null);

    const commands = useMemo(() => buildCommands({vm, run}), [vm]);

    const results = useMemo(() => {
        const words = query.toLowerCase().split(/\s+/)
            .filter(Boolean);
        if (!words.length) {
            // Without a query, hide the long tail (scripts & search entries) to keep it tidy
            return commands.filter(c => c.group !== 'Find uses' && c.group !== 'Script').slice(0, 60);
        }
        return commands
            .map(c => ({c, s: scoreItem(`${c.label} ${c.group} ${c.keywords || ''}`, words)}))
            .filter(r => r.s >= 0)
            .sort((a, b) => b.s - a.s)
            .slice(0, 80)
            .map(r => r.c);
    }, [commands, query]);

    useEffect(() => {
        if (inputRef.current) inputRef.current.focus();
    }, []);

    useEffect(() => setSelected(0), [query]);

    useEffect(() => {
        const list = listRef.current;
        const el = list && list.children[selected];
        if (el && el.scrollIntoView) el.scrollIntoView({block: 'nearest'});
    }, [selected]);

    const close = () => setState({paletteOpen: false});

    const execute = item => {
        if (!item) return;
        close();
        // Let the palette close before running (some actions open modals)
        setTimeout(() => {
            try {
                item.action();
            } catch (e) {
                console.error(e); // eslint-disable-line no-console
            }
        }, 0);
    };

    const onKeyDown = e => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSelected(s => Math.min(results.length - 1, s + 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSelected(s => Math.max(0, s - 1));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            execute(results[selected]);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            close();
        }
        e.stopPropagation();
    };

    return (
        <div
            className={styles.overlay}
            onMouseDown={e => {
                if (e.target === e.currentTarget) close();
            }}
        >
            <div
                className={styles.palette}
                role="dialog"
                aria-label="Command palette"
            >
                <div className={styles.paletteInputRow}>
                    <span aria-hidden="true">{'⌕'}</span>
                    <input
                        ref={inputRef}
                        className={styles.paletteInput}
                        placeholder="Type a command, sprite, script, variable…"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={onKeyDown}
                        spellCheck={false}
                    />
                    <span className={styles.kbd}>{'Esc'}</span>
                </div>
                <div
                    className={styles.paletteList}
                    ref={listRef}
                >
                    {results.length === 0 ? (
                        <div className={styles.paletteEmpty}>{'No matching commands'}</div>
                    ) : results.map((item, index) => (
                        <div
                            key={`${item.group}:${item.label}:${index}`}
                            className={`${styles.paletteItem} ${index === selected ? styles.selected : ''}`}
                            onMouseMove={() => index !== selected && setSelected(index)}
                            onClick={() => execute(item)}
                        >
                            <span className={styles.badge}>{item.group}</span>
                            <span
                                className={styles.paletteItemLabel}
                                style={item.mono ? {fontFamily: 'Consolas, Menlo, monospace'} : null}
                            >
                                {item.label}
                                {item.detail ? <span className={styles.paletteItemDetail}>{item.detail}</span> : null}
                            </span>
                            {item.keys ? <span className={styles.kbd}>{item.keys}</span> : null}
                        </div>
                    ))}
                </div>
                <div className={styles.paletteFooter}>
                    <span>{'↑↓ to move'}</span>
                    <span>{'Enter to run'}</span>
                    <span>{'Tip: type a sprite, script or variable name'}</span>
                </div>
            </div>
        </div>
    );
};

CommandPalette.propTypes = {
    run: PropTypes.func.isRequired,
    vm: PropTypes.shape({
        runtime: PropTypes.object
    }).isRequired
};

export {MOD};
export default CommandPalette;

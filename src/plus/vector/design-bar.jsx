/**
 * The costume editor's design bar: precise, Figma-style vector tools shown as an extra row inside
 * the costume editor (vector costumes only; nothing here turns a costume into a bitmap).
 */

import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import ReactDOM from 'react-dom';
import {connect} from 'react-redux';
import paper from '@turbowarp/paper';

import {getSelectedLeafItems} from 'scratch-paint/src/helper/selection';
import {setSelectedItems} from 'scratch-paint/src/reducers/selected-items';
import downloadBlob from '../../lib/download-blob';
import {copyText} from '../workspace';
import * as ops from './vector-ops';
import * as batch from './costume-batch';
import * as plugins from '../plugins';
import * as packs from './asset-packs';
import styles from './design-bar.css';
import RigView from '../rig2d/rig-view.jsx';

const Icon = ({d, title}) => (
    <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        {title ? <title>{title}</title> : null}
        <path d={d} />
    </svg>
);
Icon.propTypes = {d: PropTypes.string, title: PropTypes.string};

const ICONS = {
    left: 'M2 1v14M5 4h8v3H5zM5 9h5v3H5z',
    hcenter: 'M8 1v14M3 4h10v3H3zM5 9h6v3H5z',
    right: 'M14 1v14M3 4h8v3H3zM6 9h5v3H6z',
    top: 'M1 2h14M4 5v8h3V5zM9 5v5h3V5z',
    vcenter: 'M1 8h14M4 3v10h3V3zM9 5v6h3V5z',
    bottom: 'M1 14h14M4 3v8h3V3zM9 6v5h3V6z',
    distH: 'M1 2v12M15 2v12M5 5h2v6H5zM9 5h2v6H9z',
    distV: 'M2 1h12M2 15h12M5 5v2h6V5zM5 9v2h6V9z',
    union: 'M2 2h7v4h5v8H6v-4H2z',
    subtract: 'M2 2h8v8H2zM10 6h4v8H6v-4',
    intersect: 'M2 2h8v8H2zM6 6h8v8H6zM6 6h4v4H6z',
    exclude: 'M2 2h8v4H6v4H2zM10 6h4v8H6v-4h4z',
    rotL: 'M3 7a5 5 0 1 1 1.5 5M3 3v4h4',
    rotR: 'M13 7a5 5 0 1 0-1.5 5M13 3v4H9',
    center: 'M8 2v12M2 8h12M8 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5',
    link: 'M6.5 9.5l3-3M5 8L3.5 9.5a2.1 2.1 0 0 0 3 3L8 11M11 8l1.5-1.5a2.1 2.1 0 0 0-3-3L8 5',
    eye: 'M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5zM8 6a2 2 0 1 1 0 4 2 2 0 0 1 0-4',
    eyeOff: 'M2 2l12 12M6.5 4.2A7 7 0 0 1 8 4c4.5 0 7 4 7 4a12 12 0 0 1-2 2.4M10 12.6A6 6 0 0 1 8 13c-4.5 0-7-5-7-5a12 12 0 0 1 3-3.4',
    lock: 'M4 7h8v7H4zM5.5 7V5a2.5 2.5 0 0 1 5 0v2',
    unlock: 'M4 7h8v7H4zM5.5 7V5a2.5 2.5 0 0 1 4.8-1',
    up: 'M8 13V3M4 7l4-4 4 4',
    arrange: 'M2.5 2.5h6v6h-6zM7.5 7.5h6v6h-6z',
    rig: 'M3 13l4-5 6 2M3 13a1.5 1.5 0 1 0 0 .01M7 8a1.5 1.5 0 1 0 0 .01M13 10a1.5 1.5 0 1 0 0 .01M7 2.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
    path: 'M2.5 12.5c3-9 8 1 11-9M1.5 11.5h2v2h-2zM12.5 2.5h2v2h-2z',
    style: 'M2 3.5h12M2 8h12M2 12.5h12',
    colors: 'M8 2a6 6 0 1 0 0 12c1 0 1.5-.8 1-1.6-.6-1 .1-2.4 1.4-2.4H12a2 2 0 0 0 2-2A6 6 0 0 0 8 2zM5 7.5h.01M7 4.5h.01M10.5 5h.01',
    effects: 'M8 1.5l1.6 4.9L14.5 8l-4.9 1.6L8 14.5l-1.6-4.9L1.5 8l4.9-1.6z',
    layers: 'M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3',
    costumes: 'M5.5 2L2 4l1.5 3L5 6.2V14h6V6.2l1.5.8L14 4l-3.5-2a2.5 2.5 0 0 1-5 0z',
    packs: 'M2 5l6-3 6 3v6l-6 3-6-3zM2 5l6 3 6-3M8 8v6',
    history: 'M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v3h3M8 5v3l2 1.5',
    export: 'M8 10V2M5 5l3-3 3 3M2.5 10v3.5h11V10',
    plugins: 'M6 1.5v3M10 1.5v3M4 4.5h8v3a4 4 0 0 1-8 0zM8 11.5v3',
    down: 'M8 3v10M4 9l4 4 4-4'
};

const round = n => Math.round(n * 10) / 10;

// Number input that commits on Enter / blur and supports arrow keys (Shift = 10x)
const NumberField = ({label, value, onCommit, disabled, title}) => {
    const [draft, setDraft] = useState(null);
    const shown = draft === null ? (value === null ? '' : String(round(value))) : draft;
    const commit = () => {
        if (draft !== null && draft.trim() !== '' && !isNaN(Number(draft))) onCommit(Number(draft));
        setDraft(null);
    };
    return (
        <label
            className={styles.field}
            title={title}
        >
            <span className={styles.fieldLabel}>{label}</span>
            <input
                className={styles.fieldInput}
                disabled={disabled}
                value={shown}
                onChange={e => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={e => {
                    e.stopPropagation();
                    if (e.key === 'Enter') e.target.blur();
                    if (e.key === 'Escape') {
                        setDraft(null);
                        e.target.blur();
                    }
                    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && value !== null) {
                        e.preventDefault();
                        const step = (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
                        onCommit(round(value) + step);
                        setDraft(null);
                    }
                }}
            />
        </label>
    );
};
NumberField.propTypes = {
    disabled: PropTypes.bool,
    label: PropTypes.string,
    onCommit: PropTypes.func,
    title: PropTypes.string,
    value: PropTypes.number
};

const ToolButton = ({icon, label, title, onClick, disabled, active}) => (
    <button
        className={`${styles.tool} ${active ? styles.active : ''}`}
        title={title}
        aria-label={title}
        disabled={disabled}
        onClick={onClick}
    >
        {icon ? <Icon d={ICONS[icon]} /> : null}
        {label ? <span>{label}</span> : null}
    </button>
);
ToolButton.propTypes = {
    active: PropTypes.bool,
    disabled: PropTypes.bool,
    icon: PropTypes.string,
    label: PropTypes.string,
    onClick: PropTypes.func,
    title: PropTypes.string
};

// A tool-rail button whose panel opens beside it (fixed, so the scrolling rail never clips it)
const Menu = ({label, title, children, wide}) => {
    const [open, setOpen] = useState(false);
    const [place, setPlace] = useState(null);
    const ref = useRef(null);
    const icon = ICONS[String(label).split(' ')[0].toLowerCase()];
    const toggle = () => {
        if (!open && ref.current) {
            const r = ref.current.getBoundingClientRect();
            const top = Math.max(8, Math.min(r.top - 6, window.innerHeight - 380));
            setPlace({left: r.right + 10, top, maxHeight: window.innerHeight - top - 12});
        }
        setOpen(!open);
    };
    useEffect(() => {
        if (!open) return;
        const onDown = e => {
            if (ref.current && !ref.current.contains(e.target)) setOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open]);
    return (
        <div
            className={styles.menuWrap}
            ref={ref}
        >
            <button
                className={`${styles.railButton} ${open ? styles.active : ''}`}
                title={`${label}: ${title}`}
                aria-label={label}
                onClick={toggle}
            >
                {icon ? <Icon d={icon} /> : <span>{label}</span>}
            </button>
            {open ? (
                <div
                    className={`${styles.popover} ${wide ? styles.wide : ''}`}
                    style={place}
                >
                    <div className={styles.popTitle}>{label}</div>
                    {typeof children === 'function' ? children(() => setOpen(false)) : children}
                </div>
            ) : null}
        </div>
    );
};
Menu.propTypes = {
    children: PropTypes.oneOfType([PropTypes.node, PropTypes.func]),
    label: PropTypes.string,
    title: PropTypes.string,
    wide: PropTypes.bool
};

const MenuItem = ({children, onClick, disabled, hint}) => (
    <button
        className={styles.menuItem}
        disabled={disabled}
        onClick={onClick}
    >
        <span>{children}</span>
        {hint ? <span className={styles.menuHint}>{hint}</span> : null}
    </button>
);
MenuItem.propTypes = {
    children: PropTypes.node,
    disabled: PropTypes.bool,
    hint: PropTypes.string,
    onClick: PropTypes.func
};

const svgToPNG = (svg, scale) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.ceil(image.width * scale));
        canvas.height = Math.max(1, Math.ceil(image.height * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(resolve, 'image/png');
    };
    image.onerror = reject;
    image.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
});

const RECOLORS = [
    ['hue+', 'Shift hue →'], ['hue-', 'Shift hue ←'], ['lighter', 'Lighter'], ['darker', 'Darker'],
    ['saturate', 'More vivid'], ['desaturate', 'More muted'], ['gray', 'Grayscale'], ['invert', 'Invert colors']
];

const pickFile = accept => new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
});

const DesignBar = ({vm, isVector, selectedItems, onSelectionChanged, toolHost, canvasHost}) => {
    const [, setTick] = useState(0);
    const [keepRatio, setKeepRatio] = useState(true);
    const [effectColor, setEffectColor] = useState('#1b1f29');
    const [effectSize, setEffectSize] = useState(3);
    const [picked, setPicked] = useState(null); // costume indexes for batch edits (null = current only)
    const [renamePattern, setRenamePattern] = useState('walk_##');
    const [pluginTools, setPluginTools] = useState(plugins.getTools());
    const [rigOpen, setRigOpen] = useState(false);
    const refresh = () => setTick(t => t + 1);

    // Keep the numbers fresh after dragging/resizing on the canvas
    useEffect(() => {
        const onUp = () => setTimeout(refresh, 0);
        document.addEventListener('mouseup', onUp);
        document.addEventListener('keyup', onUp);
        plugins.start();
        const off = plugins.onToolsChanged(setPluginTools);
        return () => {
            document.removeEventListener('mouseup', onUp);
            document.removeEventListener('keyup', onUp);
            off();
        };
    }, []);

    // The editor is vector-first: hide "Convert to Bitmap" while a vector costume is open
    useEffect(() => {
        document.documentElement.classList.toggle('cozier-paint-vector', !!isVector);
        return () => document.documentElement.classList.remove('cozier-paint-vector');
    }, [isVector]);

    if (!isVector) {
        return canvasHost ? ReactDOM.createPortal(
            <div className={styles.selectionBar}>
                <span className={styles.notice}>
                    {'Design tools work on vector costumes, which stay sharp at any size.'}
                </span>
                <button
                    className={styles.tool}
                    onClick={() => {
                        const button = document.querySelector('[class*="paint-editor_bitmap-button_"]');
                        if (button) button.click();
                    }}
                ><span>{'Convert to Vector'}</span></button>
            </div>,
            canvasHost
        ) : null;
    }

    const run = fn => (...args) => {
        if (fn(...args)) {
            ops.commit();
            onSelectionChanged();
        }
        refresh();
    };

    const geometry = ops.getGeometry();
    const count = selectedItems ? selectedItems.length : 0;
    const rootCount = geometry ? geometry.count : 0;
    const none = !geometry;

    const target = vm.editingTarget;
    const costumes = batch.costumesOf(vm);
    const current = target ? target.currentCostume : 0;
    const chosen = picked && picked.length ? picked : [current];
    const costumeName = () => (costumes[current] ? costumes[current].name : 'costume');
    const costumeSVG = () => (target ? vm.getCostume(current) : '');
    const batchRun = (op, arg) => {
        // Save any unsaved canvas work first so it isn't lost when the editor reloads
        ops.commit();
        setTimeout(() => {
            batch.apply(vm, chosen, op, arg);
            refresh();
        }, 0);
    };
    const tags = batch.tags(vm);
    const perf = ops.stats();
    const svgSize = costumeSVG().length;
    const heavy = perf.points > 3000 || svgSize > 150 * 1024;
    const snaps = batch.snapshotsOf(vm, current);

    return (
        <React.Fragment>
            {toolHost ? ReactDOM.createPortal(
                <div className={styles.rail}>
                    <button
                        className={`${styles.railButton} ${rigOpen ? styles.active : ''}`}
                        title="Rig: bones, poses and frames for this costume"
                        aria-label="Rig"
                        onClick={() => {
                            // save what's on the canvas first, so the rig sees it
                            ops.commit();
                            setRigOpen(!rigOpen);
                        }}
                    >
                        <Icon d={ICONS.rig} />
                    </button>
                    <Menu label="Arrange" title="Rotate, center, mirror and repeat">
                        {close => (
                            <React.Fragment>
                                {[15, -15, 90, -90, 180].map(deg => (
                                    <MenuItem key={deg} disabled={none} onClick={() => run(ops.rotateBy)(deg)}>
                                        {`Rotate ${Math.abs(deg)}°${deg > 0 ? ' right' : ' left'}`}
                                    </MenuItem>
                                ))}
                                <MenuItem
                                    disabled={none} hint="onto the rotation center" onClick={() => {
                                        run(ops.centerOnRotationPoint)(); close();
                                    }}
                                >{'Center'}</MenuItem>
                                <div className={styles.menuLabel}>{'Symmetry'}</div>
                                <MenuItem
                                    disabled={none} hint="left ↔ right copy" onClick={() => {
                                        run(ops.mirror)('h'); close();
                                    }}
                                >{'Mirror copy across'}</MenuItem>
                                <MenuItem
                                    disabled={none} hint="top ↕ bottom copy" onClick={() => {
                                        run(ops.mirror)('v'); close();
                                    }}
                                >{'Mirror copy down'}</MenuItem>
                                {[3, 4, 6, 8, 12].map(n => (
                                    <MenuItem
                                        key={n} disabled={none} hint="around the rotation center" onClick={() => {
                                            run(ops.radialRepeat)(n); close();
                                        }}
                                    >{`Radial repeat ×${n}`}</MenuItem>
                                ))}
                            </React.Fragment>
                        )}
                    </Menu>
                    <Menu label="Path" title="Shape and path tools">
                        {close => (
                            <React.Fragment>
                                <MenuItem
                                    disabled={rootCount < 2} hint="holes where shapes overlap" onClick={() => {
                                        run(ops.combine)(); close();
                                    }}
                                >{'Combine shapes'}</MenuItem>
                                <MenuItem
                                    disabled={none} hint="split a combined shape" onClick={() => {
                                        run(ops.breakApart)(); close();
                                    }}
                                >{'Break apart'}</MenuItem>
                                <MenuItem
                                    disabled={none} hint="fewer points, same look" onClick={() => {
                                        run(ops.pathOp)('simplify'); close();
                                    }}
                                >{'Simplify'}</MenuItem>
                                <MenuItem
                                    disabled={none} hint="round off sharp corners" onClick={() => {
                                        run(ops.pathOp)('smooth'); close();
                                    }}
                                >{'Smooth'}</MenuItem>
                                <MenuItem
                                    disabled={none} hint="curves to straight lines" onClick={() => {
                                        run(ops.pathOp)('flatten'); close();
                                    }}
                                >{'Flatten curves'}</MenuItem>
                                <MenuItem
                                    disabled={none} hint="crisp, pixel-aligned points" onClick={() => {
                                        run(ops.pathOp)('round'); close();
                                    }}
                                >{'Snap points to pixels'}</MenuItem>
                                <MenuItem
                                    disabled={none} hint="flip path direction" onClick={() => {
                                        run(ops.pathOp)('reverse'); close();
                                    }}
                                >{'Reverse path'}</MenuItem>
                                <MenuItem
                                    disabled={rootCount < 2} hint="bottom shape clips the rest" onClick={() => {
                                        run(ops.clipMask)(); close();
                                    }}
                                >{'Clipping mask'}</MenuItem>
                                <MenuItem
                                    disabled={none} hint="undo a clipping mask" onClick={() => {
                                        run(ops.releaseMask)(); close();
                                    }}
                                >{'Release mask'}</MenuItem>
                                <div className={styles.menuNote}>{'Edit points with the Reshape tool (second tool). Gradients are in the Fill color picker.'}</div>
                            </React.Fragment>
                        )}
                    </Menu>
                    <Menu label="Style" title="Opacity and outline style" wide>
                        {() => (
                            <div className={styles.menuBody}>
                                <label className={styles.sliderRow}>
                                    <span>{'Opacity'}</span>
                                    <input
                                        type="range" min={0} max={100} disabled={none} defaultValue={ops.getOpacity()}
                                        onChange={e => {
                                            ops.setOpacity(Number(e.target.value));
                                            if (paper.view) paper.view.update();
                                        }}
                                        onMouseUp={() => run(() => true)()}
                                        onKeyUp={() => run(() => true)()}
                                    />
                                </label>
                                <div className={styles.menuLabel}>{'Outline'}</div>
                                <div className={styles.chips}>
                                    {['none', 'dashed', 'dotted'].map(v => (
                                        <button key={v} className={styles.chip} disabled={none} onClick={() => run(ops.setStroke)('dash', v)}>{v === 'none' ? 'Solid' : v[0].toUpperCase() + v.slice(1)}</button>
                                    ))}
                                </div>
                                <div className={styles.menuLabel}>{'Line ends'}</div>
                                <div className={styles.chips}>
                                    {['butt', 'round', 'square'].map(v => (
                                        <button key={v} className={styles.chip} disabled={none} onClick={() => run(ops.setStroke)('cap', v)}>{v === 'butt' ? 'Flat' : v[0].toUpperCase() + v.slice(1)}</button>
                                    ))}
                                </div>
                                <div className={styles.menuLabel}>{'Corners'}</div>
                                <div className={styles.chips}>
                                    {['miter', 'round', 'bevel'].map(v => (
                                        <button key={v} className={styles.chip} disabled={none} onClick={() => run(ops.setStroke)('join', v)}>{v === 'miter' ? 'Sharp' : v[0].toUpperCase() + v.slice(1)}</button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </Menu>
                    <Menu label="Colors" title="Recolor the selection, or the whole costume when nothing is selected">
                        {() => (
                            <React.Fragment>
                                <div className={styles.menuNote}>{count ? 'Changes the selected shapes' : 'Changes the whole costume'}</div>
                                {RECOLORS.map(([mode, label]) => (
                                    <MenuItem key={mode} onClick={() => run(ops.recolor)(mode)}>{label}</MenuItem>
                                ))}
                            </React.Fragment>
                        )}
                    </Menu>
                    <Menu label="Effects" title="Outline, shadow and glow as editable vector shapes" wide>
                        {close => (
                            <div className={styles.menuBody}>
                                <div className={styles.menuNote}>{count ? 'Adds the effect behind the selection' : 'Adds the effect behind the whole costume'}</div>
                                <label className={styles.sliderRow}>
                                    <span>{'Color'}</span>
                                    <input type="color" value={effectColor} onChange={e => setEffectColor(e.target.value)} />
                                </label>
                                <label className={styles.sliderRow}>
                                    <span>{`Size ${effectSize}px`}</span>
                                    <input type="range" min={1} max={16} value={effectSize} onChange={e => setEffectSize(Number(e.target.value))} />
                                </label>
                                <div className={styles.chips}>
                                    {['outline', 'shadow', 'glow'].map(kind => (
                                        <button
                                            key={kind} className={styles.chip}
                                            onClick={() => {
                                                run(ops.addEffect)(kind, {color: effectColor, size: effectSize}); close();
                                            }}
                                        >{kind[0].toUpperCase() + kind.slice(1)}</button>
                                    ))}
                                </div>
                                <div className={styles.menuNote}>{'Each effect is its own layer: restyle, move or delete it any time.'}</div>
                            </div>
                        )}
                    </Menu>
                    <Menu label="Layers" title="Every shape in this costume, top to bottom" wide>
                        {() => <LayersList onChange={run(() => true)} />}
                    </Menu>
                    <Menu label={picked && picked.length > 1 ? `Costumes (${picked.length})` : 'Costumes'} title="Edit several costumes at once, rename them, group them by name" wide>
                        {() => (
                            <div className={styles.menuBody}>
                                <div className={styles.menuLabel}>{'Edit these costumes'}</div>
                                <div className={styles.chips}>
                                    <button className={styles.chip} onClick={() => setPicked(costumes.map((c, i) => i))}>{'All'}</button>
                                    <button className={styles.chip} onClick={() => setPicked(null)}>{'Just this one'}</button>
                                </div>
                                {Object.keys(tags).length ? (
                                    <div className={styles.chips}>
                                        {Object.keys(tags).slice(0, 4)
                                            .map(t => (
                                                <button key={t} className={styles.chip} title={`Every costume named ${t}…`} onClick={() => setPicked(tags[t])}>{`${t} (${tags[t].length})`}</button>
                                            ))}
                                    </div>
                                ) : null}
                                <div className={styles.costumeList}>
                                    {costumes.map((c, i) => (
                                        <label key={`${i}-${c.name}`} className={styles.costumeRow}>
                                            <input
                                                type="checkbox"
                                                checked={chosen.indexOf(i) !== -1}
                                                onChange={e => {
                                                    const set = new Set(chosen);
                                                    if (e.target.checked) set.add(i); else set.delete(i);
                                                    setPicked(Array.from(set).sort((a, b) => a - b));
                                                }}
                                            />
                                            <span className={styles.layerName}>{c.name}</span>
                                            {c.dataFormat === 'svg' ? null : <span className={styles.menuHint}>{'bitmap, skipped'}</span>}
                                        </label>
                                    ))}
                                </div>
                                <div className={styles.menuLabel}>{`Apply to ${chosen.length} costume${chosen.length === 1 ? '' : 's'}`}</div>
                                <div className={styles.chips}>
                                    <button className={styles.chip} onClick={() => batchRun('flipH')}>{'Flip ↔'}</button>
                                    <button className={styles.chip} onClick={() => batchRun('flipV')}>{'Flip ↕'}</button>
                                    <button className={styles.chip} onClick={() => batchRun('scale', 1.1)}>{'Bigger'}</button>
                                    <button className={styles.chip} onClick={() => batchRun('scale', 1 / 1.1)}>{'Smaller'}</button>
                                </div>
                                <div className={styles.chips}>
                                    <button className={styles.chip} title="Move the art 1px (pivot stays)" onClick={() => batchRun('nudge', [-1, 0])}>{'←'}</button>
                                    <button className={styles.chip} onClick={() => batchRun('nudge', [1, 0])}>{'→'}</button>
                                    <button className={styles.chip} onClick={() => batchRun('nudge', [0, 1])}>{'↑'}</button>
                                    <button className={styles.chip} onClick={() => batchRun('nudge', [0, -1])}>{'↓'}</button>
                                    <button className={styles.chip} title="Put the rotation center in the middle" onClick={() => batchRun('pivotCenter')}>{'Pivot ⊕'}</button>
                                </div>
                                <div className={styles.chips}>
                                    {RECOLORS.slice(0, 4).map(([mode, label]) => (
                                        <button key={mode} className={styles.chip} onClick={() => batchRun('recolor', mode)}>{label}</button>
                                    ))}
                                </div>
                                <div className={styles.menuLabel}>{'Rename in order (# = number)'}</div>
                                <div className={styles.chips}>
                                    <input
                                        className={styles.textInput} value={renamePattern}
                                        onChange={e => setRenamePattern(e.target.value)} onKeyDown={e => e.stopPropagation()}
                                    />
                                    <button
                                        className={styles.chip} onClick={() => {
                                            batch.rename(vm, chosen, renamePattern, 1); refresh();
                                        }}
                                    >{'Rename'}</button>
                                </div>
                                <div className={styles.menuNote}>{'Names like walk_01…walk_12 group into tags that animation clips can play.'}</div>
                            </div>
                        )}
                    </Menu>
                    <Menu label="Packs" title="Asset packs: reusable groups of costumes with tags and license info" wide>
                        {() => <PacksPanel vm={vm} chosen={chosen} />}
                    </Menu>
                    <Menu label="History" title="Snapshots of this costume you can compare and restore" wide>
                        {() => (
                            <div className={styles.menuBody}>
                                <button
                                    className={styles.chip} onClick={() => {
                                        ops.commit(); setTimeout(() => {
                                            batch.snapshot(vm, current, 'Snapshot'); refresh();
                                        }, 0);
                                    }}
                                >{'Save snapshot now'}</button>
                                {snaps.length ? snaps.map((s, i) => (
                                    <div key={i} className={styles.snap}>
                                        <img className={styles.snapThumb} alt="" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(s.svg)}`} />
                                        <span className={styles.layerName}>{`${s.label} · ${s.time.toLocaleTimeString()}`}</span>
                                        <button className={styles.chip} onClick={() => batch.restore(vm, current, s)}>{'Restore'}</button>
                                    </div>
                                )) : <div className={styles.menuNote}>{'No snapshots yet. Batch edits save one automatically. Kept until you close the editor.'}</div>}
                            </div>
                        )}
                    </Menu>
                    <Menu label="Export" title="Save or copy this costume">
                        {close => (
                            <React.Fragment>
                                <MenuItem
                                    onClick={() => {
                                        downloadBlob(`${costumeName()}.svg`, new Blob([costumeSVG()], {type: 'image/svg+xml'})); close();
                                    }}
                                >{'Download SVG'}</MenuItem>
                                <MenuItem
                                    hint="2× size" onClick={() => {
                                        svgToPNG(costumeSVG(), 2).then(blob => downloadBlob(`${costumeName()}.png`, blob)); close();
                                    }}
                                >{'Download PNG'}</MenuItem>
                                <MenuItem
                                    onClick={() => {
                                        copyText(costumeSVG()); close();
                                    }}
                                >{'Copy SVG code'}</MenuItem>
                            </React.Fragment>
                        )}
                    </Menu>
                    <Menu label="Plugins" title="Tools made by you or the community">
                        {close => (
                            <React.Fragment>
                                {pluginTools.map((tool, i) => (
                                    <MenuItem
                                        key={i} hint={tool.hint} onClick={() => {
                                            run(() => tool.run({paper, ops}))(); close();
                                        }}
                                    >{tool.label}</MenuItem>
                                ))}
                                {pluginTools.length ? null : <div className={styles.menuNote}>{'No plugins yet. A plugin is a .js file that calls cozier.addDesignTool({label, run}).'}</div>}
                                <MenuItem
                                    hint=".js file"
                                    onClick={() => {
                                        close();
                                        pickFile('.js,text/javascript').then(file => file && plugins.installFromFile(file))
                                            .then(error => {
                                                // eslint-disable-next-line no-alert
                                                if (error) alert(`That plugin didn't load: ${error}`);
                                            });
                                    }}
                                >{'Add a plugin…'}</MenuItem>
                                {plugins.installedPlugins().length ? (
                                    <MenuItem
                                        onClick={() => {
                                            plugins.removeAll(); close();
                                        }}
                                    >{'Remove all plugins'}</MenuItem>
                                ) : null}
                            </React.Fragment>
                        )}
                    </Menu>
                </div>,
                toolHost
            ) : null}
            {canvasHost && rigOpen ? ReactDOM.createPortal(
                <RigView
                    vm={vm}
                    onClose={() => setRigOpen(false)}
                />,
                canvasHost
            ) : null}
            {canvasHost ? ReactDOM.createPortal(
                <React.Fragment>
                    {none ? null : (<div className={styles.selectionBar}>
                        {none ? null : (
                            <div className={styles.group}>
                                <NumberField label="X" title="Horizontal position of the selection's center (from the rotation center)" disabled={none} value={geometry ? geometry.x : null} onCommit={v => run(ops.setGeometry)('x', v)} />
                                <NumberField label="Y" title="Vertical position of the selection's center (up is positive, like Scratch)" disabled={none} value={geometry ? geometry.y : null} onCommit={v => run(ops.setGeometry)('y', v)} />
                                <NumberField label="W" title="Width in pixels" disabled={none} value={geometry ? geometry.w : null} onCommit={v => run(ops.setGeometry)('w', v, keepRatio)} />
                                <NumberField label="H" title="Height in pixels" disabled={none} value={geometry ? geometry.h : null} onCommit={v => run(ops.setGeometry)('h', v, keepRatio)} />
                                <ToolButton icon="link" title={keepRatio ? 'Keep proportions: on' : 'Keep proportions: off'} active={keepRatio} onClick={() => setKeepRatio(!keepRatio)} />
                            </div>
                        )}
                        {rootCount > 1 ? (
                            <div className={styles.group}>
                                <ToolButton icon="left" title="Align left edges" disabled={rootCount < 2} onClick={() => run(ops.align)('left')} />
                                <ToolButton icon="hcenter" title="Align horizontal centers" disabled={rootCount < 2} onClick={() => run(ops.align)('hcenter')} />
                                <ToolButton icon="right" title="Align right edges" disabled={rootCount < 2} onClick={() => run(ops.align)('right')} />
                                <ToolButton icon="top" title="Align top edges" disabled={rootCount < 2} onClick={() => run(ops.align)('top')} />
                                <ToolButton icon="vcenter" title="Align vertical centers" disabled={rootCount < 2} onClick={() => run(ops.align)('vcenter')} />
                                <ToolButton icon="bottom" title="Align bottom edges" disabled={rootCount < 2} onClick={() => run(ops.align)('bottom')} />
                                <ToolButton icon="distH" title="Space evenly left to right (3+ shapes)" disabled={rootCount < 3} onClick={() => run(ops.distribute)('h')} />
                                <ToolButton icon="distV" title="Space evenly top to bottom (3+ shapes)" disabled={rootCount < 3} onClick={() => run(ops.distribute)('v')} />
                            </div>
                        ) : null}
                        {ops.canBoolean() ? (
                            <div className={styles.group}>
                                <ToolButton icon="union" title="Union: merge shapes into one" disabled={!ops.canBoolean()} onClick={() => run(ops.booleanOp)('union')} />
                                <ToolButton icon="subtract" title="Subtract: cut the top shapes out of the bottom one" disabled={!ops.canBoolean()} onClick={() => run(ops.booleanOp)('subtract')} />
                                <ToolButton icon="intersect" title="Intersect: keep only where shapes overlap" disabled={!ops.canBoolean()} onClick={() => run(ops.booleanOp)('intersect')} />
                                <ToolButton icon="exclude" title="Exclude: remove where shapes overlap" disabled={!ops.canBoolean()} onClick={() => run(ops.booleanOp)('exclude')} />
                            </div>
                        ) : null}
                    </div>)}
                    <div className={styles.end}>
                        <span
                            className={`${styles.perf} ${heavy ? styles.perfHeavy : ''}`}
                            title={`${perf.paths} shapes · ${perf.points} points · ${(svgSize / 1024).toFixed(1)} KB${heavy ? ' · heavy: try Optimize' : ''}`}
                        >
                            {`${perf.points} pts · ${(svgSize / 1024).toFixed(0)} KB`}
                        </span>
                        {heavy || perf.points > 400 ? (
                            <ToolButton label="Optimize" title="Simplify every path: same look, fewer points (undo with Ctrl+Z)" onClick={run(ops.optimize)} />
                        ) : null}
                    </div>
                </React.Fragment>,
                canvasHost
            ) : null}
        </React.Fragment>
    );
};

// Asset packs: save the checked costumes as a pack, search packs, add them to this sprite, share as files
const PacksPanel = ({vm, chosen}) => {
    const [list, setList] = useState(null);
    const [query, setQuery] = useState('');
    const [name, setName] = useState('');
    const [tags, setTags] = useState('');
    const [license, setLicense] = useState(packs.LICENSES[0]);
    const [message, setMessage] = useState('');
    const reload = () => packs.listPacks().then(setList, () => setList([]));
    useEffect(() => {
        reload();
    }, []);
    const stop = e => e.stopPropagation();
    const done = text => {
        setMessage(text);
        reload();
    };
    const shown = (list || []).filter(p => packs.matches(p, query));
    return (
        <div className={styles.menuBody}>
            <input className={styles.textInput} placeholder="Search packs, tags, licenses…" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={stop} />
            <div className={styles.costumeList}>
                {list === null ? <div className={styles.menuNote}>{'Loading…'}</div> : null}
                {list && !shown.length ? <div className={styles.menuNote}>{list.length ? 'No pack matches.' : 'No packs yet. Save some costumes below.'}</div> : null}
                {shown.map(p => (
                    <div key={p.id} className={styles.snap}>
                        <img className={styles.snapThumb} alt="" src={p.items[0] ? p.items[0].data : ''} />
                        <span className={styles.layerName} title={`${p.license}${p.tags.length ? ` · ${p.tags.join(', ')}` : ''}`}>
                            {`${p.name} (${p.items.length})`}
                            <span className={styles.menuHint}>{` ${p.license}`}</span>
                        </span>
                        <button className={styles.chip} title="Add these costumes to this sprite" onClick={() => packs.addPackToSprite(vm, p).then(() => done(`Added ${p.name}`))}>{'Add'}</button>
                        <button className={styles.chip} title="Save as a .cozierpack file to share" onClick={() => downloadBlob(`${p.name}.cozierpack`, packs.exportPack(p))}>{'↓'}</button>
                        <button className={styles.chip} title="Delete this pack" onClick={() => packs.deletePack(p.id).then(() => done(`Deleted ${p.name}`))}>{'✕'}</button>
                    </div>
                ))}
            </div>
            <div className={styles.menuLabel}>{`Save ${chosen.length} checked costume${chosen.length === 1 ? '' : 's'} as a pack`}</div>
            <input className={styles.textInput} placeholder="Pack name" value={name} onChange={e => setName(e.target.value)} onKeyDown={stop} />
            <input className={styles.textInput} placeholder="Tags, comma separated (e.g. hero, walk)" value={tags} onChange={e => setTags(e.target.value)} onKeyDown={stop} />
            <div className={styles.chips}>
                <select className={styles.textInput} value={license} onChange={e => setLicense(e.target.value)}>
                    {packs.LICENSES.map(l => <option key={l} value={l}>{l}</option>)}
                </select>
                <button
                    className={styles.chip}
                    onClick={() => packs.createPack(vm, chosen, {name: name || 'My pack', tags, license}).then(p => done(`Saved ${p.name}`))}
                >{'Save pack'}</button>
            </div>
            <button
                className={styles.chip}
                onClick={() => pickFile('.cozierpack,application/json').then(file => file && packs.importPackFile(file))
                    .then(p => p && done(`Imported ${p.name}`), e => setMessage(e.message))}
            >{'Import a pack file…'}</button>
            {message ? <div className={styles.menuNote}>{message}</div> : null}
            <div className={styles.menuNote}>{'Pick which costumes to save in the Costumes menu. Packs stay on this device; share them as files.'}</div>
        </div>
    );
};
PacksPanel.propTypes = {chosen: PropTypes.arrayOf(PropTypes.number), vm: PropTypes.object};

const LayersList = ({onChange}) => {
    const [, setTick] = useState(0);
    const [renaming, setRenaming] = useState(null);
    const layers = ops.listLayers();
    const update = () => {
        onChange();
        setTick(t => t + 1);
    };
    if (!layers.length) return <div className={styles.menuNote}>{'This costume is empty.'}</div>;
    return (
        <div className={styles.layers}>
            {layers.map(({item, id, label, visible, locked, selected}) => (
                <div
                    key={id}
                    className={`${styles.layer} ${selected ? styles.layerSelected : ''}`}
                    onClick={() => {
                        ops.selectOnly(item);
                        update();
                    }}
                >
                    {renaming === id ? (
                        <input
                            className={styles.fieldInput}
                            autoFocus
                            defaultValue={item.name || ''}
                            placeholder={label}
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => {
                                e.stopPropagation();
                                if (e.key === 'Enter') e.target.blur();
                            }}
                            onBlur={e => {
                                item.name = e.target.value.trim() || null;
                                setRenaming(null);
                                update();
                            }}
                        />
                    ) : (
                        <span
                            className={styles.layerName}
                            title="Double-click to rename"
                            onDoubleClick={e => {
                                e.stopPropagation();
                                setRenaming(id);
                            }}
                        >{label}</span>
                    )}
                    <button
                        className={styles.iconTool} title="Move up" onClick={e => {
                            e.stopPropagation(); if (ops.moveLayer(item, 'up')) update();
                        }}
                    ><Icon d={ICONS.up} /></button>
                    <button
                        className={styles.iconTool} title="Move down" onClick={e => {
                            e.stopPropagation(); if (ops.moveLayer(item, 'down')) update();
                        }}
                    ><Icon d={ICONS.down} /></button>
                    <button
                        className={styles.iconTool} title={visible ? 'Hide' : 'Show'} onClick={e => {
                            e.stopPropagation(); item.visible = !item.visible; update();
                        }}
                    ><Icon d={visible ? ICONS.eye : ICONS.eyeOff} /></button>
                    <button
                        className={styles.iconTool} title={locked ? 'Unlock' : 'Lock (can’t be selected on the canvas)'} onClick={e => {
                            e.stopPropagation(); item.locked = !item.locked; if (item.locked) item.selected = false; update();
                        }}
                    ><Icon d={locked ? ICONS.lock : ICONS.unlock} /></button>
                </div>
            ))}
        </div>
    );
};
LayersList.propTypes = {onChange: PropTypes.func};

DesignBar.propTypes = {
    canvasHost: PropTypes.instanceOf(Element),
    isVector: PropTypes.bool,
    onSelectionChanged: PropTypes.func,
    selectedItems: PropTypes.arrayOf(PropTypes.object), // eslint-disable-line react/forbid-prop-types
    toolHost: PropTypes.instanceOf(Element),
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const mapStateToProps = state => ({
    isVector: !!(state.scratchPaint && state.scratchPaint.format && String(state.scratchPaint.format).indexOf('VECTOR') === 0),
    selectedItems: state.scratchPaint ? state.scratchPaint.selectedItems : []
});

const mapDispatchToProps = dispatch => ({
    onSelectionChanged: () => dispatch(setSelectedItems(getSelectedLeafItems(), false))
});

export default connect(mapStateToProps, mapDispatchToProps)(DesignBar);

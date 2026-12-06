/**
 * The costume editor's design bar: precise, Figma-style vector tools shown as an extra row inside
 * the costume editor (vector costumes only; nothing here turns a costume into a bitmap).
 */

import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';
import {connect} from 'react-redux';
import paper from '@turbowarp/paper';

import {getSelectedLeafItems} from 'scratch-paint/src/helper/selection';
import {setSelectedItems} from 'scratch-paint/src/reducers/selected-items';
import downloadBlob from '../../lib/download-blob';
import {copyText} from '../workspace';
import * as ops from './vector-ops';
import styles from './design-bar.css';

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

// Small dropdown that opens under its button
const Menu = ({label, title, children, wide}) => {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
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
                className={`${styles.tool} ${open ? styles.active : ''}`}
                title={title}
                onClick={() => setOpen(!open)}
            >
                <span>{label}</span>
                <span className={styles.caret}>{'▾'}</span>
            </button>
            {open ? (
                <div className={`${styles.popover} ${wide ? styles.wide : ''}`}>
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

const DesignBar = ({vm, isVector, selectedItems, onSelectionChanged}) => {
    const [, setTick] = useState(0);
    const [keepRatio, setKeepRatio] = useState(true);
    const refresh = () => setTick(t => t + 1);

    // Keep the numbers fresh after dragging/resizing on the canvas
    useEffect(() => {
        const onUp = () => setTimeout(refresh, 0);
        document.addEventListener('mouseup', onUp);
        document.addEventListener('keyup', onUp);
        return () => {
            document.removeEventListener('mouseup', onUp);
            document.removeEventListener('keyup', onUp);
        };
    }, []);

    if (!isVector) {
        return (
            <div className={styles.bar}>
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
            </div>
        );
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

    const costumeName = () => {
        const t = vm.editingTarget;
        return t ? t.getCostumes()[t.currentCostume].name : 'costume';
    };
    const costumeSVG = () => {
        const t = vm.editingTarget;
        return t ? vm.getCostume(t.currentCostume) : '';
    };

    return (
        <div className={styles.bar}>
            <div className={styles.group}>
                <NumberField label="X" title="Horizontal position of the selection's center (from the rotation center)" disabled={none} value={geometry ? geometry.x : null} onCommit={v => run(ops.setGeometry)('x', v)} />
                <NumberField label="Y" title="Vertical position of the selection's center (up is positive, like Scratch)" disabled={none} value={geometry ? geometry.y : null} onCommit={v => run(ops.setGeometry)('y', v)} />
                <NumberField label="W" title="Width in pixels" disabled={none} value={geometry ? geometry.w : null} onCommit={v => run(ops.setGeometry)('w', v, keepRatio)} />
                <NumberField label="H" title="Height in pixels" disabled={none} value={geometry ? geometry.h : null} onCommit={v => run(ops.setGeometry)('h', v, keepRatio)} />
                <ToolButton icon="link" title={keepRatio ? 'Keep proportions: on' : 'Keep proportions: off'} active={keepRatio} onClick={() => setKeepRatio(!keepRatio)} />
            </div>
            <div className={styles.group}>
                <ToolButton icon="rotL" title="Rotate 15° left (hold the Rotate menu for more)" disabled={none} onClick={() => run(ops.rotateBy)(-15)} />
                <ToolButton icon="rotR" title="Rotate 15° right" disabled={none} onClick={() => run(ops.rotateBy)(15)} />
                <ToolButton icon="center" title="Move the selection onto the rotation center" disabled={none} onClick={run(ops.centerOnRotationPoint)} />
            </div>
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
            <div className={styles.group}>
                <ToolButton icon="union" title="Union: merge shapes into one" disabled={!ops.canBoolean()} onClick={() => run(ops.booleanOp)('union')} />
                <ToolButton icon="subtract" title="Subtract: cut the top shapes out of the bottom one" disabled={!ops.canBoolean()} onClick={() => run(ops.booleanOp)('subtract')} />
                <ToolButton icon="intersect" title="Intersect: keep only where shapes overlap" disabled={!ops.canBoolean()} onClick={() => run(ops.booleanOp)('intersect')} />
                <ToolButton icon="exclude" title="Exclude: remove where shapes overlap" disabled={!ops.canBoolean()} onClick={() => run(ops.booleanOp)('exclude')} />
            </div>
            <div className={styles.group}>
                <Menu label="Rotate" title="Rotate precisely">
                    {close => (
                        <React.Fragment>
                            {[90, -90, 180, 45, -45].map(deg => (
                                <MenuItem
                                    key={deg} disabled={none} onClick={() => {
                                        run(ops.rotateBy)(deg); close();
                                    }}
                                >
                                    {`Rotate ${deg > 0 ? '' : '−'}${Math.abs(deg)}°${deg > 0 ? ' right' : ' left'}`}
                                </MenuItem>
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
                        </React.Fragment>
                    )}
                </Menu>
                <Menu label="Style" title="Opacity and outline style" wide>
                    {() => (
                        <div className={styles.menuBody}>
                            <label className={styles.sliderRow}>
                                <span>{'Opacity'}</span>
                                <input
                                    type="range"
                                    min={0}
                                    max={100}
                                    disabled={none}
                                    defaultValue={ops.getOpacity()}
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
                            <MenuItem onClick={() => run(ops.recolor)('hue+')}>{'Shift hue →'}</MenuItem>
                            <MenuItem onClick={() => run(ops.recolor)('hue-')}>{'Shift hue ←'}</MenuItem>
                            <MenuItem onClick={() => run(ops.recolor)('lighter')}>{'Lighter'}</MenuItem>
                            <MenuItem onClick={() => run(ops.recolor)('darker')}>{'Darker'}</MenuItem>
                            <MenuItem onClick={() => run(ops.recolor)('saturate')}>{'More vivid'}</MenuItem>
                            <MenuItem onClick={() => run(ops.recolor)('desaturate')}>{'More muted'}</MenuItem>
                            <MenuItem onClick={() => run(ops.recolor)('gray')}>{'Grayscale'}</MenuItem>
                            <MenuItem onClick={() => run(ops.recolor)('invert')}>{'Invert colors'}</MenuItem>
                        </React.Fragment>
                    )}
                </Menu>
                <Menu label="Layers" title="Every shape in this costume, top to bottom" wide>
                    {() => <LayersList onChange={run(() => true)} />}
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
                                onClick={() => {
                                    svgToPNG(costumeSVG(), 2).then(blob => downloadBlob(`${costumeName()}.png`, blob)); close();
                                }} hint="2× size"
                            >{'Download PNG'}</MenuItem>
                            <MenuItem
                                onClick={() => {
                                    copyText(costumeSVG()); close();
                                }}
                            >{'Copy SVG code'}</MenuItem>
                        </React.Fragment>
                    )}
                </Menu>
            </div>
            <span className={styles.status}>
                {count ? `${rootCount} selected` : 'Nothing selected'}
            </span>
        </div>
    );
};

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
    isVector: PropTypes.bool,
    onSelectionChanged: PropTypes.func,
    selectedItems: PropTypes.arrayOf(PropTypes.object), // eslint-disable-line react/forbid-prop-types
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

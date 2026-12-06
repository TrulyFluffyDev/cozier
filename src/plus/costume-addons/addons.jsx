/**
 * Costume editor "Add-ons": optional tools that extend the costume editor.
 * Each add-on is a small panel; people choose which ones to show.
 */

import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useRef, useState} from 'react';

import downloadBlob from '../../lib/download-blob';
import {readCostume, writeCostume, undo, canUndo, onUndoChange, isVector, getSelected} from './costume-image';
import styles from '../plus.css';

const STORAGE_KEY = 'snowfall:costume-addons';

const canvasToBlob = canvas => new Promise(resolve => canvas.toBlob(resolve, 'image/png'));

const newCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
};

/**
 * Keep a fresh copy of the selected costume; reloads when the costume changes.
 * @param {object} vm VM
 * @returns {[object|null, Function]} the costume pixels and a reload function
 */
const useCostumeSource = vm => {
    const [source, setSource] = useState(null);
    const reload = useCallback(() => {
        readCostume(vm).then(setSource, () => setSource(null));
    }, [vm]);
    useEffect(() => {
        reload();
        let timer = null;
        const onUpdate = () => {
            clearTimeout(timer);
            timer = setTimeout(reload, 250);
        };
        vm.on('targetsUpdate', onUpdate);
        return () => {
            clearTimeout(timer);
            vm.off('targetsUpdate', onUpdate);
        };
    }, [reload]);
    return [source, reload];
};

const useUndoAvailable = () => {
    const [available, setAvailable] = useState(canUndo());
    useEffect(() => onUndoChange(() => setAvailable(canUndo())), []);
    return available;
};

const VectorNotice = ({vm}) => (isVector(vm) ? (
    <div className={styles.notice}>
        {'This is a vector costume. Applying a change here turns it into a bitmap costume.'}
    </div>
) : null);

VectorNotice.propTypes = {vm: PropTypes.object}; // eslint-disable-line react/forbid-prop-types

const UndoButton = ({vm}) => {
    const available = useUndoAvailable();
    return (
        <button
            className={styles.button}
            disabled={!available}
            title="Undo the last Add-on change"
            onClick={() => undo(vm)}
        >{'Undo'}</button>
    );
};

UndoButton.propTypes = {vm: PropTypes.object}; // eslint-disable-line react/forbid-prop-types

// ---------------------------------------------------------------------------
// Adjustments
// ---------------------------------------------------------------------------

const DEFAULT_ADJUST = {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    hue: 0,
    blur: 0,
    opacity: 100,
    invert: false,
    grayscale: false,
    sepia: false
};

const filterString = (a, blurScale = 1) => [
    `brightness(${100 + a.brightness}%)`,
    `contrast(${100 + a.contrast}%)`,
    `saturate(${100 + a.saturation}%)`,
    `hue-rotate(${a.hue}deg)`,
    a.blur ? `blur(${a.blur * blurScale}px)` : '',
    a.invert ? 'invert(1)' : '',
    a.grayscale ? 'grayscale(1)' : '',
    a.sepia ? 'sepia(1)' : '',
    `opacity(${a.opacity}%)`
].filter(Boolean).join(' ');

const filterSupported = typeof CanvasRenderingContext2D !== 'undefined' &&
    'filter' in CanvasRenderingContext2D.prototype;

const SLIDERS = [
    {key: 'brightness', label: 'Brightness', min: -100, max: 100},
    {key: 'contrast', label: 'Contrast', min: -100, max: 100},
    {key: 'saturation', label: 'Saturation', min: -100, max: 100},
    {key: 'hue', label: 'Hue', min: -180, max: 180, unit: '°'},
    {key: 'blur', label: 'Blur', min: 0, max: 20, unit: 'px'},
    {key: 'opacity', label: 'Opacity', min: 0, max: 100, unit: '%'}
];

const Adjustments = ({vm}) => {
    const [source] = useCostumeSource(vm);
    const [adjust, setAdjust] = useState(DEFAULT_ADJUST);
    const previewRef = useRef(null);

    useEffect(() => {
        const preview = previewRef.current;
        if (!preview || !source) return;
        const max = 220;
        const k = Math.min(1, max / Math.max(source.canvas.width, source.canvas.height));
        preview.width = Math.max(1, Math.round(source.canvas.width * k));
        preview.height = Math.max(1, Math.round(source.canvas.height * k));
        const ctx = preview.getContext('2d');
        ctx.clearRect(0, 0, preview.width, preview.height);
        ctx.filter = filterString(adjust, k);
        ctx.drawImage(source.canvas, 0, 0, preview.width, preview.height);
    }, [source, adjust]);

    const changed = JSON.stringify(adjust) !== JSON.stringify(DEFAULT_ADJUST);

    const apply = () => {
        if (!source) return;
        const out = newCanvas(source.canvas.width, source.canvas.height);
        const ctx = out.getContext('2d');
        ctx.filter = filterString(adjust);
        ctx.drawImage(source.canvas, 0, 0);
        writeCostume(vm, source, {canvas: out, centerX: source.centerX, centerY: source.centerY});
        setAdjust(DEFAULT_ADJUST);
    };

    if (!filterSupported) {
        return <div className={styles.addonBody}><div className={styles.notice}>{'Your browser does not support image adjustments yet.'}</div></div>;
    }

    return (
        <React.Fragment>
            <div className={styles.addonBody}>
                <div className={styles.previewBox}><canvas ref={previewRef} /></div>
                <VectorNotice vm={vm} />
                {SLIDERS.map(s => (
                    <label
                        key={s.key}
                        className={styles.sliderRow}
                    >
                        <span>{s.label}</span>
                        <input
                            type="range"
                            min={s.min}
                            max={s.max}
                            value={adjust[s.key]}
                            onChange={e => setAdjust(Object.assign({}, adjust, {[s.key]: Number(e.target.value)}))}
                            onDoubleClick={() => setAdjust(Object.assign({}, adjust, {[s.key]: DEFAULT_ADJUST[s.key]}))}
                        />
                        <span className={styles.sliderValue}>{`${adjust[s.key]}${s.unit || ''}`}</span>
                    </label>
                ))}
                <div className={styles.buttonGrid}>
                    {['invert', 'grayscale', 'sepia'].map(key => (
                        <label
                            key={key}
                            className={styles.check}
                        >
                            <input
                                type="checkbox"
                                checked={adjust[key]}
                                onChange={e => setAdjust(Object.assign({}, adjust, {[key]: e.target.checked}))}
                            />
                            {key === 'grayscale' ? 'Black & white' : key[0].toUpperCase() + key.slice(1)}
                        </label>
                    ))}
                </div>
            </div>
            <div className={styles.addonFooter}>
                <UndoButton vm={vm} />
                <button
                    className={styles.button}
                    disabled={!changed}
                    onClick={() => setAdjust(DEFAULT_ADJUST)}
                >{'Reset'}</button>
                <button
                    className={`${styles.button} ${styles.primary}`}
                    disabled={!changed || !source}
                    onClick={apply}
                >{'Apply'}</button>
            </div>
        </React.Fragment>
    );
};

Adjustments.propTypes = {vm: PropTypes.object}; // eslint-disable-line react/forbid-prop-types

// ---------------------------------------------------------------------------
// Transform
// ---------------------------------------------------------------------------

const transforms = {
    flipH: src => {
        const out = newCanvas(src.canvas.width, src.canvas.height);
        const ctx = out.getContext('2d');
        ctx.translate(out.width, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(src.canvas, 0, 0);
        return {canvas: out, centerX: src.canvas.width - src.centerX, centerY: src.centerY};
    },
    flipV: src => {
        const out = newCanvas(src.canvas.width, src.canvas.height);
        const ctx = out.getContext('2d');
        ctx.translate(0, out.height);
        ctx.scale(1, -1);
        ctx.drawImage(src.canvas, 0, 0);
        return {canvas: out, centerX: src.centerX, centerY: src.canvas.height - src.centerY};
    },
    rotateCW: src => {
        const {width: w, height: h} = src.canvas;
        const out = newCanvas(h, w);
        const ctx = out.getContext('2d');
        ctx.translate(h, 0);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(src.canvas, 0, 0);
        return {canvas: out, centerX: h - src.centerY, centerY: src.centerX};
    },
    rotateCCW: src => {
        const {width: w, height: h} = src.canvas;
        const out = newCanvas(h, w);
        const ctx = out.getContext('2d');
        ctx.translate(0, w);
        ctx.rotate(-Math.PI / 2);
        ctx.drawImage(src.canvas, 0, 0);
        return {canvas: out, centerX: src.centerY, centerY: w - src.centerX};
    },
    trim: src => {
        const {width: w, height: h} = src.canvas;
        const data = src.canvas.getContext('2d').getImageData(0, 0, w, h).data;
        let minX = w;
        let minY = h;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                if (data[(((y * w) + x) * 4) + 3] > 0) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (maxX < 0) return null;
        const out = newCanvas(maxX - minX + 1, maxY - minY + 1);
        out.getContext('2d').drawImage(src.canvas, -minX, -minY);
        return {canvas: out, centerX: src.centerX - minX, centerY: src.centerY - minY};
    },
    center: src => ({canvas: src.canvas, centerX: src.canvas.width / 2, centerY: src.canvas.height / 2}),
    resize: (src, percent) => {
        const k = percent / 100;
        const out = newCanvas(src.canvas.width * k, src.canvas.height * k);
        const ctx = out.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(src.canvas, 0, 0, out.width, out.height);
        return {canvas: out, centerX: src.centerX * k, centerY: src.centerY * k};
    }
};

const Transform = ({vm}) => {
    const [percent, setPercent] = useState(50);
    const [busy, setBusy] = useState(false);
    const [size, setSize] = useState(null);
    const [source] = useCostumeSource(vm);

    useEffect(() => {
        if (source) setSize(`${source.canvas.width}×${source.canvas.height} px`);
    }, [source]);

    const run = (name, arg) => {
        setBusy(true);
        readCostume(vm)
            .then(src => {
                const result = transforms[name](src, arg);
                if (result) writeCostume(vm, src, result);
            })
            .finally(() => setBusy(false));
    };

    const button = (name, label, title) => (
        <button
            className={styles.button}
            disabled={busy}
            title={title}
            onClick={() => run(name)}
        >{label}</button>
    );

    return (
        <React.Fragment>
            <div className={styles.addonBody}>
                <VectorNotice vm={vm} />
                <div className={styles.addonSectionTitle}>{'Flip & rotate'}</div>
                <div className={styles.buttonGrid}>
                    {button('flipH', '⇋ Flip sideways', 'Mirror left to right')}
                    {button('flipV', '⇵ Flip upside down', 'Mirror top to bottom')}
                    {button('rotateCCW', '⟲ Rotate left', 'Rotate 90° counter-clockwise')}
                    {button('rotateCW', '⟳ Rotate right', 'Rotate 90° clockwise')}
                </div>
                <div className={styles.addonSectionTitle}>{'Size'}</div>
                <div className={styles.muted}>{size ? `Now: ${size}` : ''}</div>
                <div className={styles.sliderRow}>
                    <span>{'Scale to'}</span>
                    <input
                        type="range"
                        min={10}
                        max={400}
                        step={5}
                        value={percent}
                        onChange={e => setPercent(Number(e.target.value))}
                    />
                    <span className={styles.sliderValue}>{`${percent}%`}</span>
                </div>
                <button
                    className={styles.button}
                    disabled={busy || percent === 100}
                    onClick={() => run('resize', percent)}
                >{`Resize to ${percent}%`}</button>
                <div className={styles.addonSectionTitle}>{'Tidy up'}</div>
                <div className={styles.buttonGrid}>
                    {button('trim', '✂ Trim edges', 'Remove empty space around the drawing')}
                    {button('center', '⊕ Center point', 'Put the rotation center in the middle')}
                </div>
            </div>
            <div className={styles.addonFooter}>
                <UndoButton vm={vm} />
            </div>
        </React.Fragment>
    );
};

Transform.propTypes = {vm: PropTypes.object}; // eslint-disable-line react/forbid-prop-types

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const Export = ({vm}) => {
    const [message, setMessage] = useState('');
    const selected = getSelected(vm);
    const name = selected ? selected.costume.name : 'costume';
    const vector = isVector(vm);

    const flash = text => {
        setMessage(text);
        setTimeout(() => setMessage(''), 2000);
    };

    const downloadPNG = () => readCostume(vm)
        .then(src => canvasToBlob(src.canvas))
        .then(blob => downloadBlob(`${name}.png`, blob));

    const downloadOriginal = () => {
        const sel = getSelected(vm);
        if (!sel) return;
        const asset = sel.costume.asset;
        const type = sel.costume.dataFormat === 'svg' ? 'image/svg+xml' : `image/${sel.costume.dataFormat}`;
        downloadBlob(`${name}.${sel.costume.dataFormat}`, new Blob([asset.data], {type}));
    };

    const copy = () => {
        if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
            flash('Copying images is not supported in this browser.');
            return;
        }
        readCostume(vm)
            .then(src => canvasToBlob(src.canvas))
            .then(blob => navigator.clipboard.write([new ClipboardItem({'image/png': blob})]))
            .then(() => flash('Copied!'), () => flash('Could not copy the image.'));
    };

    const downloadAll = () => {
        const sel = getSelected(vm);
        if (!sel) return;
        sel.target.getCostumes().forEach((costume, i) => {
            setTimeout(() => {
                const type = costume.dataFormat === 'svg' ? 'image/svg+xml' : `image/${costume.dataFormat}`;
                downloadBlob(`${costume.name}.${costume.dataFormat}`, new Blob([costume.asset.data], {type}));
            }, i * 250);
        });
    };

    return (
        <div className={styles.addonBody}>
            <div className={styles.addonSectionTitle}>{'This costume'}</div>
            <button
                className={styles.button}
                onClick={downloadPNG}
            >{'Download as PNG'}</button>
            <button
                className={styles.button}
                onClick={downloadOriginal}
            >{vector ? 'Download as SVG (vector)' : 'Download original file'}</button>
            <button
                className={styles.button}
                onClick={copy}
            >{'Copy image to clipboard'}</button>
            <div className={styles.addonSectionTitle}>{'Whole sprite'}</div>
            <button
                className={styles.button}
                onClick={downloadAll}
            >{'Download every costume'}</button>
            {message ? <div className={styles.notice}>{message}</div> : null}
        </div>
    );
};

Export.propTypes = {vm: PropTypes.object}; // eslint-disable-line react/forbid-prop-types

// ---------------------------------------------------------------------------
// Registry + rail
// ---------------------------------------------------------------------------

const ADDONS = [
    {
        id: 'adjust',
        name: 'Adjustments',
        icon: '◐',
        description: 'Brightness, contrast, saturation, hue, blur, opacity and color effects with a live preview.',
        Component: Adjustments
    },
    {
        id: 'transform',
        name: 'Transform',
        icon: '⟳',
        description: 'Flip, rotate by 90°, resize, trim empty edges and center the rotation point.',
        Component: Transform
    },
    {
        id: 'export',
        name: 'Export',
        icon: '⇩',
        description: 'Download costumes as PNG or their original file, or copy them to the clipboard.',
        Component: Export
    }
];

const loadEnabled = () => {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
        if (saved && typeof saved === 'object') return saved;
    } catch (e) {
        // ignore
    }
    return {};
};

const ManageAddons = ({enabled, onToggle}) => (
    <div className={styles.addonBody}>
        <div className={styles.hint}>{'Choose which Add-ons appear in the costume editor.'}</div>
        {ADDONS.map(addon => (
            <label
                key={addon.id}
                className={styles.addonCard}
            >
                <span className={styles.addonCardIcon}>{addon.icon}</span>
                <span className={styles.addonCardText}>
                    <b>{addon.name}</b>
                    {addon.description}
                </span>
                <input
                    type="checkbox"
                    checked={enabled[addon.id] !== false}
                    onChange={e => onToggle(addon.id, e.target.checked)}
                />
            </label>
        ))}
    </div>
);

ManageAddons.propTypes = {
    enabled: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    onToggle: PropTypes.func
};

const CostumeAddons = ({vm}) => {
    const [enabled, setEnabled] = useState(loadEnabled);
    const [open, setOpen] = useState(null);

    const toggle = (id, on) => {
        const next = Object.assign({}, enabled, {[id]: on});
        setEnabled(next);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch (e) {
            // ignore
        }
        if (!on && open === id) setOpen(null);
    };

    const visible = ADDONS.filter(a => enabled[a.id] !== false);
    const active = ADDONS.find(a => a.id === open);

    return (
        <React.Fragment>
            {open ? (
                <div className={styles.addonPanel}>
                    <div className={styles.dialogHeader}>
                        <span className={styles.dialogTitle}>{active ? active.name : 'Add-ons'}</span>
                        <button
                            className={styles.iconButton}
                            aria-label="Close"
                            onClick={() => setOpen(null)}
                        >{'✕'}</button>
                    </div>
                    {active ? <active.Component vm={vm} /> : (
                        <ManageAddons
                            enabled={enabled}
                            onToggle={toggle}
                        />
                    )}
                </div>
            ) : null}
            <div className={styles.addonsRail}>
                {visible.map(addon => (
                    <button
                        key={addon.id}
                        className={`${styles.railButton} ${open === addon.id ? styles.active : ''}`}
                        title={addon.name}
                        aria-label={addon.name}
                        onClick={() => setOpen(open === addon.id ? null : addon.id)}
                    >{addon.icon}</button>
                ))}
                <button
                    className={`${styles.railButton} ${open === 'manage' ? styles.active : ''}`}
                    title="Manage Add-ons"
                    aria-label="Manage Add-ons"
                    onClick={() => setOpen(open === 'manage' ? null : 'manage')}
                >{'⚙'}</button>
                <span className={styles.railLabel}>{'Add-ons'}</span>
            </div>
        </React.Fragment>
    );
};

CostumeAddons.propTypes = {
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default CostumeAddons;

import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';

import {DEFAULTS, PRESETS, normalize, update, look, emit, spawn} from './engine';
import {subscribe, getTypes, setTypes, renameInBlocks, getMyPresets, setMyPresets} from './types';
import Icon from '../space3d/icons.jsx';
import Menu from '../space3d/menu.jsx';
import {Row, Section, Select, Toggle} from '../space3d/fields.jsx';
import ui from '../space3d/engine.css';
import styles from './particles-tab.css';

// [key, label, min, max, step]
const SECTIONS = [
    ['Emission', true, [
        ['rate', 'Per second', 0, 300, 1],
        ['life', 'Lifetime s', 0.05, 10, 0.05]
    ]],
    ['Motion', true, [
        ['speed', 'Speed', 0, 30, 0.1],
        ['direction', 'Direction °', -180, 180, 1],
        ['spread', 'Spread °', 0, 360, 1],
        ['gravity', 'Gravity', -1, 1, 0.01]
    ]],
    ['Size', true, [
        ['size', 'Start', 0.5, 80, 0.5],
        ['endSize', 'End', 0, 80, 0.5]
    ]],
    ['Variety', false, [
        ['lifeVar', 'Lifetime %', 0, 100, 1],
        ['speedVar', 'Speed %', 0, 100, 1],
        ['sizeVar', 'Size %', 0, 100, 1],
        ['hueVar', 'Color °', 0, 180, 1]
    ]],
    ['More', false, [
        ['burst', 'Start burst', 0, 300, 1],
        ['max', 'Most alive', 10, 3000, 10],
        ['areaW', 'Area width', 0, 480, 1],
        ['areaH', 'Area height', 0, 360, 1],
        ['wind', 'Wind', -1, 1, 0.01],
        ['drag', 'Drag %', 0, 20, 0.5],
        ['opacity', 'Opacity %', 0, 100, 1],
        ['endOpacity', 'End opacity', 0, 100, 1]
    ]]
];
const BACKGROUNDS = [['dark', 'Dark'], ['light', 'Light'], ['stage', 'Backdrop']];

const clean = s => {
    const out = {};
    Object.keys(DEFAULTS).forEach(k => {
        out[k] = s[k];
    });
    return out;
};

const uniqueName = (names, base) => {
    if (names.indexOf(base) === -1) return base;
    let i = 2;
    while (names.indexOf(`${base} ${i}`) !== -1) i++;
    return `${base} ${i}`;
};

const swatchOf = preset => {
    const s = normalize(preset);
    return `linear-gradient(135deg, ${s.color}, ${s.endColor})`;
};

/** A slider with a number you can also type. */
const Field = ({field: [key, label, min, max, step], value, onChange}) => (
    <Row label={label}>
        <div className={ui.slider}>
            <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={e => onChange(key, Number(e.target.value))}
            />
            <input
                className={styles.number}
                type="number"
                step={step}
                value={value}
                onChange={e => onChange(key, Number(e.target.value))}
            />
        </div>
    </Row>
);
Field.propTypes = {
    field: PropTypes.array, // eslint-disable-line react/forbid-prop-types
    onChange: PropTypes.func,
    value: PropTypes.number
};

// Live preview: the same engine the blocks use, drawn with canvas 2D
const Preview = ({settings, vm, bg, onBg}) => {
    const canvasRef = useRef(null);
    const areaRef = useRef(null);
    const [fit, setFit] = useState(null);
    const state = useRef({particles: [], emitter: {acc: 0, count: 0}, x: 0, y: 0, paused: false});
    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    const [count, setCount] = useState(0);
    const [paused, setPaused] = useState(false);
    const W = vm.runtime.stageWidth || 480;
    const H = vm.runtime.stageHeight || 360;

    useEffect(() => {
        const st = state.current;
        st.particles = [];
        if (settings) for (let i = 0; i < settings.burst; i++) st.particles.push(spawn(settings, st.x, st.y));
    }, [settings && settings.burst]);

    // Fit the preview into its area at the stage's aspect ratio
    useEffect(() => {
        const area = areaRef.current;
        if (!area || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => {
            const aw = area.clientWidth;
            const ah = area.clientHeight;
            if (!aw || !ah) return;
            const w = Math.min(aw, ah * W / H);
            setFit({width: Math.floor(w), height: Math.floor(w * H / W)});
        });
        observer.observe(area);
        return () => observer.disconnect();
    }, [W, H]);

    useEffect(() => {
        let frame = 0;
        let last = performance.now();
        let shown = -1;
        const tick = now => {
            frame = requestAnimationFrame(tick);
            const st = state.current;
            const canvas = canvasRef.current;
            const s = settingsRef.current;
            if (!canvas || !s) return;
            const dt = Math.min(0.1, (now - last) / 1000);
            last = now;
            if (!st.paused) {
                st.emitter.count = st.particles.length;
                emit(st.emitter, s, st.x, st.y, dt, st.particles);
                st.particles = update(st.particles, dt);
            }
            const rect = canvas.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            if (canvas.width !== Math.round(rect.width * dpr)) {
                canvas.width = Math.round(rect.width * dpr);
                canvas.height = Math.round(rect.height * dpr);
            }
            const k = canvas.width / W;
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            const toX = x => (x + (W / 2)) * k;
            const toY = y => ((H / 2) - y) * k;
            const rgba = (c, a) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
            ctx.lineCap = 'round';
            for (const p of st.particles) {
                const {size, rgba: c} = look(p);
                if (c[3] <= 0) continue;
                if (p.s.glow) {
                    ctx.fillStyle = rgba(c, c[3] * 0.2);
                    ctx.beginPath();
                    ctx.arc(toX(p.x), toY(p.y), size * 1.5 * k, 0, Math.PI * 2);
                    ctx.fill();
                }
                if (p.s.shape === 'streak') {
                    ctx.strokeStyle = rgba(c, c[3]);
                    ctx.lineWidth = size * k;
                    ctx.beginPath();
                    ctx.moveTo(toX(p.px), toY(p.py));
                    ctx.lineTo(toX(p.x), toY(p.y));
                    ctx.stroke();
                } else {
                    ctx.fillStyle = rgba(c, c[3]);
                    ctx.beginPath();
                    ctx.arc(toX(p.x), toY(p.y), size * 0.5 * k, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            // emitter marker
            ctx.strokeStyle = 'rgba(128,160,200,0.7)';
            ctx.lineWidth = 1.5 * (window.devicePixelRatio || 1);
            ctx.beginPath();
            ctx.arc(toX(st.x), toY(st.y), 6 * (window.devicePixelRatio || 1), 0, Math.PI * 2);
            ctx.stroke();
            if (st.particles.length !== shown) {
                shown = st.particles.length;
                setCount(shown);
            }
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, []);

    const moveEmitter = e => {
        if (e.type === 'pointermove' && !e.buttons) return;
        const rect = canvasRef.current.getBoundingClientRect();
        state.current.x = (((e.clientX - rect.left) / rect.width) * W) - (W / 2);
        state.current.y = (H / 2) - (((e.clientY - rect.top) / rect.height) * H);
    };
    const burst = () => {
        const st = state.current;
        const n = settings.burst || 30;
        for (let i = 0; i < n; i++) st.particles.push(spawn(settings, st.x, st.y));
    };
    const stage = vm.runtime.getTargetForStage();
    const backdrop = stage && stage.getCostumes()[stage.currentCostume];
    const background = {
        dark: '#0e1015',
        light: '#ffffff',
        stage: backdrop ? `center / 100% 100% url("${backdrop.asset.encodeDataURI()}") #fff` : '#fff'
    }[bg];

    return (
        <div className={styles.previewWrap}>
            <div
                className={styles.stageArea}
                ref={areaRef}
            >
                <canvas
                    className={styles.canvas}
                    ref={canvasRef}
                    style={Object.assign({background}, fit)}
                    title="Drag to move the emitter"
                    onPointerDown={moveEmitter}
                    onPointerMove={moveEmitter}
                />
            </div>
            <div className={ui.transport}>
                <button
                    className={classNames(ui.tool, {[ui.toolOn]: !paused})}
                    title={paused ? 'Play' : 'Pause'}
                    onClick={() => {
                        state.current.paused = !paused;
                        setPaused(!paused);
                    }}
                ><Icon name={paused ? 'play' : 'pause'} /></button>
                <button
                    className={ui.tool}
                    title="Burst"
                    onClick={burst}
                ><Icon name="sparkle" /></button>
                <button
                    className={ui.tool}
                    title="Clear"
                    onClick={() => {
                        state.current.particles = [];
                    }}
                ><Icon name="trash" /></button>
                <span className={ui.clock}>{count}</span>
                <span className={ui.grow} />
                <Select
                    value={bg}
                    options={BACKGROUNDS}
                    onChange={onBg}
                />
            </div>
        </div>
    );
};
Preview.propTypes = {
    bg: PropTypes.string,
    onBg: PropTypes.func,
    settings: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object // eslint-disable-line react/forbid-prop-types
};

// Open the Code tab on the Particles blocks
const showParticleBlocks = onActivateTab => {
    onActivateTab(0);
    setTimeout(() => {
        const label = Array.from(document.querySelectorAll('.scratchCategoryMenuItemLabel'))
            .find(el => el.textContent.trim() === 'Particles');
        if (label) label.closest('.scratchCategoryMenuItem').click();
    }, 250);
};

const ParticlesTab = ({vm, onActivateTab}) => {
    const runtime = vm.runtime;
    const [, setVersion] = useState(0);
    useEffect(() => subscribe(setVersion), []);
    const types = getTypes(runtime);
    const names = Object.keys(types);
    const [selected, setSelected] = useState(names[0] || null);
    const [naming, setNaming] = useState(null);
    const [bg, setBg] = useState('dark');
    const name = types[selected] ? selected : names[0] || null;
    const settings = name ? normalize(types[name]) : null;
    const myPresets = getMyPresets();

    const create = (base, preset) => {
        const n = uniqueName(names, base);
        setTypes(runtime, Object.assign({}, types, {[n]: clean(normalize(preset))}));
        setSelected(n);
    };
    const change = (key, value) => {
        setTypes(runtime, Object.assign({}, types, {[name]: Object.assign({}, clean(settings), {[key]: value})}));
    };
    const rename = (from, next) => {
        const n = String(next).trim()
            .slice(0, 40);
        if (!n || n === from || names.indexOf(n) !== -1) return;
        const out = {};
        names.forEach(k => {
            out[k === from ? n : k] = types[k];
        });
        renameInBlocks(runtime, from, n);
        setTypes(runtime, out);
        setSelected(n);
    };
    const remove = n => {
        // eslint-disable-next-line no-alert
        if (!window.confirm(`Delete the particle type "${n}"? Blocks that use it won't show anything.`)) return;
        const out = Object.assign({}, types);
        delete out[n];
        setTypes(runtime, out);
        setSelected(Object.keys(out)[0] || null);
    };
    const keep = () => setMyPresets(Object.assign({}, myPresets, {[name]: clean(settings)}));
    const forget = p => {
        const next = Object.assign({}, myPresets);
        delete next[p];
        setMyPresets(next);
        setVersion(v => v - 0.5);
    };
    const own = Object.keys(myPresets);
    const presetItems = Object.keys(PRESETS).map(p => ({label: p,
        swatch: swatchOf(PRESETS[p]),
        onClick: () => create(p, PRESETS[p])}));
    const addItems = [
        {title: 'Presets'},
        ...presetItems,
        ...(own.length ? [{title: 'Mine'}] : []),
        ...own.map(p => ({label: p, swatch: swatchOf(myPresets[p]), onClick: () => create(p, myPresets[p])}))
    ];
    const moreItems = settings ? [
        {label: 'Show its blocks', icon: 'code', onClick: () => showParticleBlocks(onActivateTab)},
        {label: 'Duplicate', icon: 'copy', onClick: () => create(name, settings)},
        myPresets[name] ? {label: 'Remove from my presets', onClick: () => forget(name)} :
            {label: 'Add to my presets', hint: 'For other projects on this device', onClick: keep},
        '-',
        {label: 'Delete', icon: 'trash', onClick: () => remove(name)}
    ] : [];

    return (
        <div className={styles.tab}>
            <div className={classNames(ui.dock, styles.list)}>
                <div className={ui.dockHead}>
                    <span className={ui.inspectTitle}>{'Particles'}</span>
                    <Menu
                        columns
                        icon="plus"
                        title="New particle type"
                        items={addItems}
                    />
                </div>
                <div className={ui.tree}>
                    {names.map(n => (
                        <div
                            key={n}
                            className={classNames(ui.item, {[ui.itemSelected]: n === name})}
                            onClick={() => setSelected(n)}
                            onDoubleClick={() => setNaming(n)}
                        >
                            <i
                                className={styles.swatch}
                                style={{background: swatchOf(types[n])}}
                            />
                            {naming === n ? (
                                <input
                                    autoFocus
                                    className={ui.itemInput}
                                    defaultValue={n}
                                    onBlur={e => {
                                        setNaming(null);
                                        rename(n, e.target.value);
                                    }}
                                    onKeyDown={e => {
                                        if (e.key === 'Enter') e.target.blur();
                                        if (e.key === 'Escape') setNaming(null);
                                    }}
                                />
                            ) : <span className={ui.itemName}>{n}</span>}
                        </div>
                    ))}
                </div>
            </div>

            {settings ? (
                <Preview
                    bg={bg}
                    settings={settings}
                    vm={vm}
                    onBg={setBg}
                />
            ) : (
                <div className={styles.emptyBig}>
                    <div className={styles.presetGrid}>
                        {presetItems.map(p => (
                            <button
                                key={p.label}
                                className={ui.menuItem}
                                onClick={() => p.onClick()}
                            >
                                <i
                                    className={styles.swatch}
                                    style={{background: p.swatch}}
                                />
                                <span>{p.label}</span>
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {settings ? (
                <div className={classNames(ui.dock, styles.props)}>
                    <div className={ui.dockHead}>
                        <span className={ui.inspectTitle}>{name}</span>
                        <Menu
                            icon="more"
                            title="More"
                            items={moreItems}
                        />
                    </div>
                    <div className={ui.inspectBody}>
                        <Section title="Look">
                            <Row label="Color">
                                {[['color', 'Color at the start'], ['endColor', 'Color at the end']].map(([k, title]) => (
                                    <input
                                        key={k}
                                        className={ui.color}
                                        title={title}
                                        type="color"
                                        value={settings[k]}
                                        onChange={e => change(k, e.target.value)}
                                    />
                                ))}
                            </Row>
                            <Row label="Shape">
                                <Select
                                    value={settings.shape}
                                    options={[['dot', 'Dots'], ['streak', 'Streaks']]}
                                    onChange={v => change('shape', v)}
                                />
                            </Row>
                            <Row label="Glow">
                                <Toggle
                                    value={!!settings.glow}
                                    onChange={v => change('glow', v)}
                                />
                            </Row>
                        </Section>
                        {SECTIONS.map(([title, open, fields]) => (
                            <Section
                                key={title}
                                title={title}
                                defaultOpen={open}
                            >
                                {fields.map(f => (
                                    <Field
                                        key={f[0]}
                                        field={f}
                                        value={settings[f[0]]}
                                        onChange={change}
                                    />
                                ))}
                            </Section>
                        ))}
                    </div>
                </div>
            ) : null}
        </div>
    );
};

ParticlesTab.propTypes = {
    onActivateTab: PropTypes.func,
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default ParticlesTab;

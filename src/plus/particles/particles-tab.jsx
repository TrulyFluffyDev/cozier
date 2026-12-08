import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';

import {DEFAULTS, PRESETS, normalize, update, look, emit, spawn} from './engine';
import {subscribe, getTypes, setTypes, getMyPresets, setMyPresets} from './types';
import styles from './particles-tab.css';

// [key, label, min, max, step, simple?]
const SECTIONS = [
    ['Emission', [
        ['rate', 'Rate / second', 0, 300, 1, true],
        ['burst', 'Burst on start', 0, 300, 1, false],
        ['life', 'Lifetime (s)', 0.05, 10, 0.05, true],
        ['lifeVar', 'Lifetime variety %', 0, 100, 1, false],
        ['max', 'Max alive', 10, 3000, 10, false]
    ]],
    ['Motion', [
        ['speed', 'Speed', 0, 30, 0.1, true],
        ['speedVar', 'Speed variety %', 0, 100, 1, false],
        ['direction', 'Direction °', -180, 180, 1, true],
        ['spread', 'Spread °', 0, 360, 1, true],
        ['gravity', 'Gravity', -1, 1, 0.01, true],
        ['wind', 'Wind', -1, 1, 0.01, false],
        ['drag', 'Drag %', 0, 20, 0.5, false],
        ['areaW', 'Spawn area width', 0, 480, 1, false],
        ['areaH', 'Spawn area height', 0, 360, 1, false]
    ]],
    ['Look', [
        ['size', 'Start size', 0.5, 80, 0.5, true],
        ['endSize', 'End size', 0, 80, 0.5, true],
        ['sizeVar', 'Size variety %', 0, 100, 1, false],
        ['opacity', 'Start opacity %', 0, 100, 1, false],
        ['endOpacity', 'End opacity %', 0, 100, 1, false],
        ['hueVar', 'Color variety °', 0, 180, 1, false]
    ]]
];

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

const Field = ({field, value, onChange}) => {
    const [key, label, min, max, step] = field;
    return (
        <label className={styles.field}>
            <span className={styles.fieldLabel}>{label}</span>
            <input
                className={styles.range}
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
        </label>
    );
};
Field.propTypes = {
    field: PropTypes.array, // eslint-disable-line react/forbid-prop-types
    onChange: PropTypes.func,
    value: PropTypes.number
};

// Live preview: the same engine the blocks use, drawn with canvas 2D
const Preview = ({settings, vm, bg}) => {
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
            <div className={styles.previewBar}>
                <button
                    className={styles.button}
                    onClick={() => {
                        state.current.paused = !paused;
                        setPaused(!paused);
                    }}
                >{paused ? '▶ Play' : '❚❚ Pause'}</button>
                <button
                    className={styles.button}
                    onClick={burst}
                >{'✷ Burst'}</button>
                <button
                    className={styles.button}
                    onClick={() => {
                        state.current.particles = [];
                    }}
                >{'Clear'}</button>
                <span className={styles.muted}>{`${count} alive · drag to move`}</span>
            </div>
        </div>
    );
};
Preview.propTypes = {
    bg: PropTypes.string,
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
    const [advanced, setAdvanced] = useState(false);
    const [bg, setBg] = useState('dark');
    const [newOpen, setNewOpen] = useState(false);
    const name = types[selected] ? selected : names[0] || null;
    const settings = name ? normalize(types[name]) : null;
    const myPresets = getMyPresets();

    const create = (base, preset) => {
        const n = uniqueName(names, base);
        setTypes(runtime, Object.assign({}, types, {[n]: clean(normalize(preset))}));
        setSelected(n);
        setNewOpen(false);
    };
    const change = (key, value) => {
        setTypes(runtime, Object.assign({}, types, {[name]: Object.assign({}, clean(settings), {[key]: value})}));
    };
    const rename = next => {
        const n = String(next).trim()
            .slice(0, 40);
        if (!n || n === name || names.indexOf(n) !== -1) return;
        const out = {};
        names.forEach(k => {
            out[k === name ? n : k] = types[k];
        });
        setTypes(runtime, out);
        setSelected(n);
    };
    const remove = () => {
        // eslint-disable-next-line no-alert
        if (!window.confirm(`Delete the particle type "${name}"? Blocks that use it will fall back to sparks.`)) return;
        const out = Object.assign({}, types);
        delete out[name];
        setTypes(runtime, out);
        setSelected(Object.keys(out)[0] || null);
    };

    return (
        <div className={styles.tab}>
            <div className={styles.list}>
                <div className={styles.listHead}>
                    <span className={styles.title}>{'Particles'}</span>
                    <div className={styles.newWrap}>
                        <button
                            className={styles.primary}
                            onClick={() => setNewOpen(!newOpen)}
                        >{'+ New'}</button>
                        {newOpen ? (
                            <div className={styles.menu}>
                                <div className={styles.menuLabel}>{'Presets'}</div>
                                {Object.keys(PRESETS).map(p => (
                                    <button
                                        key={p}
                                        className={styles.menuItem}
                                        onClick={() => create(p, PRESETS[p])}
                                    >
                                        <span
                                            className={styles.swatch}
                                            style={{background: `linear-gradient(135deg, ${normalize(PRESETS[p]).color}, ${normalize(PRESETS[p]).endColor})`}}
                                        />
                                        {p}
                                    </button>
                                ))}
                                {Object.keys(myPresets).length ? <div className={styles.menuLabel}>{'My presets'}</div> : null}
                                {Object.keys(myPresets).map(p => (
                                    <div
                                        key={p}
                                        className={styles.menuRow}
                                    >
                                        <button
                                            className={styles.menuItem}
                                            onClick={() => create(p, myPresets[p])}
                                        >
                                            <span
                                                className={styles.swatch}
                                                style={{background: `linear-gradient(135deg, ${normalize(myPresets[p]).color}, ${normalize(myPresets[p]).endColor})`}}
                                            />
                                            {p}
                                        </button>
                                        <button
                                            className={styles.iconButton}
                                            title="Remove from my presets"
                                            onClick={() => {
                                                const next = Object.assign({}, myPresets);
                                                delete next[p];
                                                setMyPresets(next);
                                            }}
                                        >{'✕'}</button>
                                    </div>
                                ))}
                            </div>
                        ) : null}
                    </div>
                </div>
                {names.length ? names.map(n => {
                    const s = normalize(types[n]);
                    return (
                        <button
                            key={n}
                            className={`${styles.item} ${n === name ? styles.itemSelected : ''}`}
                            onClick={() => setSelected(n)}
                        >
                            <span
                                className={styles.swatch}
                                style={{background: `linear-gradient(135deg, ${s.color}, ${s.endColor})`}}
                            />
                            <span className={styles.itemName}>{n}</span>
                        </button>
                    );
                }) : (
                    <div className={styles.empty}>
                        {'No particle types yet. Click '}<b>{'+ New'}</b>{' and pick a preset to start.'}
                    </div>
                )}
            </div>

            <div className={styles.center}>
                {settings ? (
                    <React.Fragment>
                        <div className={styles.centerBar}>
                            <input
                                key={name}
                                className={styles.nameInput}
                                defaultValue={name}
                                title="Name used by the Particles blocks"
                                onBlur={e => rename(e.target.value)}
                                onKeyDown={e => {
                                    if (e.key === 'Enter') e.target.blur();
                                }}
                            />
                            <span className={styles.spacer} />
                            {['dark', 'light', 'stage'].map(b => (
                                <button
                                    key={b}
                                    className={`${styles.chip} ${bg === b ? styles.chipOn : ''}`}
                                    onClick={() => setBg(b)}
                                >{b}</button>
                            ))}
                        </div>
                        <Preview
                            bg={bg}
                            settings={settings}
                            vm={vm}
                        />
                        <div className={styles.codeHint}>
                            <span>{'Use it in code: '}</span>
                            <code className={styles.block}>{`start [${name}] particles on me`}</code>
                            <code className={styles.block}>{`burst (30) [${name}] particles on me`}</code>
                            <button
                                className={styles.primary}
                                onClick={() => showParticleBlocks(onActivateTab)}
                            >{'Show Particles blocks'}</button>
                        </div>
                    </React.Fragment>
                ) : (
                    <div className={styles.emptyBig}>
                        <div className={styles.emptyTitle}>{'Design particles for your game'}</div>
                        <div className={styles.muted}>{'Pick a preset, tweak it with a live preview, then play it from code with the Particles blocks.'}</div>
                        <div className={styles.presetGrid}>
                            {Object.keys(PRESETS).map(p => (
                                <button
                                    key={p}
                                    className={styles.presetCard}
                                    onClick={() => create(p, PRESETS[p])}
                                >
                                    <span
                                        className={styles.presetSwatch}
                                        style={{background: `radial-gradient(circle, ${normalize(PRESETS[p]).color}, ${normalize(PRESETS[p]).endColor} 60%, transparent 70%)`}}
                                    />
                                    {p}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {settings ? (
                <div className={styles.props}>
                    <div className={styles.propsHead}>
                        <button
                            className={`${styles.chip} ${advanced ? '' : styles.chipOn}`}
                            onClick={() => setAdvanced(false)}
                        >{'Simple'}</button>
                        <button
                            className={`${styles.chip} ${advanced ? styles.chipOn : ''}`}
                            onClick={() => setAdvanced(true)}
                        >{'Advanced'}</button>
                    </div>
                    <div className={styles.section}>
                        <div className={styles.sectionTitle}>{'Color'}</div>
                        <div className={styles.colors}>
                            <label className={styles.colorField}>
                                <input
                                    type="color"
                                    value={settings.color}
                                    onChange={e => change('color', e.target.value)}
                                />
                                <span>{'Start'}</span>
                            </label>
                            <span className={styles.muted}>{'→'}</span>
                            <label className={styles.colorField}>
                                <input
                                    type="color"
                                    value={settings.endColor}
                                    onChange={e => change('endColor', e.target.value)}
                                />
                                <span>{'End'}</span>
                            </label>
                        </div>
                        <div className={styles.toggles}>
                            <label>
                                <input
                                    type="checkbox"
                                    checked={settings.glow}
                                    onChange={e => change('glow', e.target.checked)}
                                />
                                {' Glow'}
                            </label>
                            <select
                                className={styles.select}
                                value={settings.shape}
                                onChange={e => change('shape', e.target.value)}
                            >
                                <option value="dot">{'Dots'}</option>
                                <option value="streak">{'Streaks'}</option>
                            </select>
                        </div>
                    </div>
                    {SECTIONS.map(([title, fields]) => (
                        <div
                            key={title}
                            className={styles.section}
                        >
                            <div className={styles.sectionTitle}>{title}</div>
                            {fields.filter(f => advanced || f[5]).map(f => (
                                <Field
                                    key={f[0]}
                                    field={f}
                                    value={settings[f[0]]}
                                    onChange={change}
                                />
                            ))}
                        </div>
                    ))}
                    <div className={styles.propsFoot}>
                        <button
                            className={styles.button}
                            onClick={() => create(name, settings)}
                        >{'Duplicate'}</button>
                        <button
                            className={styles.button}
                            title="Keep this in your presets for other projects (on this device)"
                            onClick={() => setMyPresets(Object.assign({}, myPresets, {[name]: clean(settings)}))}
                        >{'Save to my presets'}</button>
                        <button
                            className={styles.danger}
                            onClick={remove}
                        >{'Delete'}</button>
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

/**
 * The Lighting tab: lighting laid out like a lighting desk. Looks along the top set the mood in one click; the
 * viewport shows the scene with the game's screen effects, with a sun clock to drag the time of day; the mixer at
 * the bottom has a channel strip for the sun, the sky, every placed light and the camera (exposure), each with a
 * fader, on/off and solo; the column on the right has everything about the picked channel.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, {useEffect, useRef, useState} from 'react';

import LightView from './light-view';
import {NumberField, Row, Section, Select, Slider, Toggle} from './fields.jsx';
import {
    FOG_KINDS, LIGHT_KINDS, LIGHT_NAMES, LOOKS, PATTERNS, SHADOW_QUALITY, SKY_STYLES, TONES, getSolo, kelvinToHex,
    lightColor, lookPatch, setSolo, subscribeSolo
} from './lighting';
import {addLight, getWorld, objectTargets, removeLight, subscribe, updateLight, updateLighting, updateWorld} from './state';
import styles from './lighting.css';

const useWorld = () => {
    const [, set] = useState(0);
    useEffect(() => subscribe(() => set(n => n + 1)), []);
    useEffect(() => subscribeSolo(() => set(n => n + 1)), []);
    return getWorld();
};

const clockText = time => {
    const t = ((time % 24) + 24) % 24;
    const h = Math.floor(t);
    const m = Math.round((t - h) * 60) % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

/** The sun's color now: its temperature, or warmer near sunrise and sunset. */
const sunColorOf = (w, g) => {
    if (g.sunKelvin > 0) return kelvinToHex(g.sunKelvin);
    const dusk = Math.max(0, 1 - (Math.abs(Math.sin((w.time - 6) / 12 * Math.PI)) * 3));
    return kelvinToHex(5800 - (dusk * 3000));
};

/* ---------- Sun clock: a 24-hour dial, noon at the top. Drag the sun round it. ---------- */

const SunClock = ({time, sky, onChange}) => {
    const ref = useRef(null);
    const size = 108;
    const c = size / 2;
    const r = 40;
    const a = ((time - 12) / 24) * Math.PI * 2;
    const sx = c + (Math.sin(a) * r);
    const sy = c - (Math.cos(a) * r);
    const drag = e => {
        e.preventDefault();
        const move = ev => {
            const box = ref.current.getBoundingClientRect();
            const dx = ev.clientX - (box.left + (box.width / 2));
            const dy = ev.clientY - (box.top + (box.height / 2));
            const t = 12 + (Math.atan2(dx, -dy) / (Math.PI * 2) * 24);
            onChange(Math.round((((t % 24) + 24) % 24) * 4) / 4);
        };
        move(e);
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };
    const up = time > 6 && time < 18;
    return (
        <svg
            ref={ref}
            className={styles.clock}
            viewBox={`0 0 ${size} ${size}`}
            onPointerDown={drag}
            role="slider"
            aria-label="Time of day"
            aria-valuenow={time}
        >
            <defs>
                <clipPath id="cozier-clock-day"><rect
                    x="0"
                    y="0"
                    width={size}
                    height={c}
                /></clipPath>
            </defs>
            <circle
                cx={c}
                cy={c}
                r={r + 8}
                className={styles.clockNight}
            />
            <circle
                cx={c}
                cy={c}
                r={r + 8}
                fill={sky}
                clipPath="url(#cozier-clock-day)"
            />
            <line
                x1={c - r - 8}
                x2={c + r + 8}
                y1={c}
                y2={c}
                className={styles.clockHorizon}
            />
            {[0, 6, 12, 18].map(h => {
                const ha = ((h - 12) / 24) * Math.PI * 2;
                return (
                    <text
                        key={h}
                        x={c + (Math.sin(ha) * (r - 12))}
                        y={c - (Math.cos(ha) * (r - 12)) + 3}
                        className={styles.clockMark}
                    >{h}</text>
                );
            })}
            <circle
                cx={sx}
                cy={sy}
                r={7}
                className={up ? styles.clockSun : styles.clockMoon}
            />
            <text
                x={c}
                y={c + 14}
                className={styles.clockTime}
            >{clockText(time)}</text>
        </svg>
    );
};

SunClock.propTypes = {
    onChange: PropTypes.func,
    sky: PropTypes.string,
    time: PropTypes.number
};

/* ---------- Mixer: one strip per light ---------- */

const Fader = ({value, min, max, onChange}) => {
    const ref = useRef(null);
    const k = Math.max(0, Math.min(1, (value - min) / (max - min)));
    const drag = e => {
        e.preventDefault();
        e.stopPropagation();
        const move = ev => {
            const box = ref.current.getBoundingClientRect();
            const f = 1 - Math.max(0, Math.min(1, (ev.clientY - box.top) / box.height));
            onChange(Math.round(min + (f * (max - min))));
        };
        move(e);
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };
    return (
        <div
            ref={ref}
            className={styles.fader}
            onPointerDown={drag}
            role="slider"
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={value}
        >
            <div
                className={styles.faderFill}
                style={{height: `${k * 100}%`}}
            />
            <div
                className={styles.faderKnob}
                style={{bottom: `calc(${k * 100}% - 4px)`}}
            />
        </div>
    );
};

Fader.propTypes = {
    max: PropTypes.number,
    min: PropTypes.number,
    onChange: PropTypes.func,
    value: PropTypes.number
};

const Strip = ({id, name, kind, color, value, min, max, unit, on, picked, onPick, onChange, onToggle}) => {
    const solo = getSolo();
    return (
        <div
            className={classNames(styles.strip, {[styles.picked]: picked,
                [styles.off]: on === false,
                [styles.dim]: solo !== null && solo !== id && onToggle})}
            onPointerDown={() => onPick(id)}
        >
            <div className={styles.stripHead}>
                <span
                    className={styles.chip}
                    style={{background: color}}
                />
                <span className={styles.kind}>{kind}</span>
            </div>
            <div
                className={styles.stripName}
                title={name}
            >{name}</div>
            <Fader
                value={value}
                min={min}
                max={max}
                onChange={onChange}
            />
            <div className={styles.stripValue}>{`${Math.round(value)}${unit}`}</div>
            {onToggle ? (
                <div className={styles.stripButtons}>
                    <button
                        className={classNames(styles.mini, {[styles.miniOn]: on !== false})}
                        title={on === false ? 'Turn on' : 'Turn off'}
                        onClick={onToggle}
                    >{'●'}</button>
                    <button
                        className={classNames(styles.mini, {[styles.miniSolo]: solo === id})}
                        title="Solo: light the scene with this one only"
                        onClick={() => setSolo(id)}
                    >{'S'}</button>
                </div>
            ) : <div className={styles.stripButtons} />}
        </div>
    );
};

Strip.propTypes = {
    color: PropTypes.string,
    id: PropTypes.string,
    kind: PropTypes.string,
    max: PropTypes.number,
    min: PropTypes.number,
    name: PropTypes.string,
    on: PropTypes.bool,
    onChange: PropTypes.func,
    onPick: PropTypes.func,
    onToggle: PropTypes.func,
    picked: PropTypes.bool,
    unit: PropTypes.string,
    value: PropTypes.number
};

/* ---------- Details of the picked channel ---------- */

const ColorField = ({value, onChange}) => (
    <input
        className={styles.swatch}
        type="color"
        value={value}
        onChange={e => onChange(e.target.value)}
    />
);

ColorField.propTypes = {onChange: PropTypes.func, value: PropTypes.string};

/** Color temperature in kelvin, on a track that shows the colors. 0 means "not used". */
const Kelvin = ({value, onChange, auto}) => (
    <div className={styles.kelvinRow}>
        <Toggle
            label={auto}
            value={!value}
            onChange={v => onChange(v ? 0 : 5600)}
        />
        {value ? (
            <React.Fragment>
                <input
                    className={styles.kelvin}
                    type="range"
                    min={1500}
                    max={12000}
                    step={100}
                    value={value}
                    onChange={e => onChange(Number(e.target.value))}
                />
                <span className={styles.num}>{`${value}K`}</span>
            </React.Fragment>
        ) : null}
    </div>
);

Kelvin.propTypes = {auto: PropTypes.string, onChange: PropTypes.func, value: PropTypes.number};

const pct = v => `${Math.round(v)}%`;
const signed = v => (v > 0 ? `+${v}` : `${v}`);
const GRADES = [['saturation', 'Saturation', 0, 200], ['contrast', 'Contrast', 50, 150], ['warmth', 'Warmth', -100, 100],
    ['vignette', 'Vignette', 0, 100]];

const SunPanel = ({w, g}) => (
    <React.Fragment>
        <Section title="Sun">
            <Row label="Time">
                <Slider
                    min={0}
                    max={24}
                    step={0.25}
                    value={w.time}
                    format={clockText}
                    onChange={v => updateWorld({time: v})}
                />
            </Row>
            <Row label="Path">
                <Slider
                    min={-180}
                    max={180}
                    value={g.sunTurn}
                    format={v => `${v}°`}
                    onChange={v => updateLighting({sunTurn: v})}
                />
            </Row>
            <Row label="Color">
                <Kelvin
                    auto="By time"
                    value={g.sunKelvin}
                    onChange={v => updateLighting({sunKelvin: v})}
                />
            </Row>
        </Section>
        <Section title="Shadows">
            <Row label="Shadows">
                <Toggle
                    value={!!w.shadows}
                    onChange={v => updateWorld({shadows: v})}
                />
            </Row>
            <Row label="Softness">
                <Slider
                    min={0}
                    max={100}
                    value={g.shadowSoft}
                    format={pct}
                    onChange={v => updateLighting({shadowSoft: v})}
                />
            </Row>
            <Row label="Quality">
                <Select
                    value={g.shadowQuality}
                    options={SHADOW_QUALITY}
                    onChange={v => updateLighting({shadowQuality: v})}
                />
            </Row>
            <Row label="Reach">
                <Slider
                    min={300}
                    max={5000}
                    step={50}
                    value={g.shadowRange}
                    onChange={v => updateLighting({shadowRange: v})}
                />
            </Row>
        </Section>
    </React.Fragment>
);

SunPanel.propTypes = {g: PropTypes.object, w: PropTypes.object}; // eslint-disable-line react/forbid-prop-types

const SkyPanel = ({w, g}) => (
    <React.Fragment>
        <Section title="Sky">
            <Row label="Style">
                <Select
                    value={g.sky}
                    options={SKY_STYLES}
                    onChange={v => updateLighting({sky: v})}
                />
            </Row>
            {g.sky === 'gradient' ? (
                <Row label="Colors">
                    <ColorField
                        value={w.sky}
                        onChange={v => updateWorld({sky: v})}
                    />
                    <ColorField
                        value={w.horizon}
                        onChange={v => updateWorld({horizon: v})}
                    />
                </Row>
            ) : null}
            {g.sky === 'atmosphere' ? (
                <Row label="Haze">
                    <Slider
                        min={0}
                        max={100}
                        value={g.haze}
                        format={pct}
                        onChange={v => updateLighting({haze: v})}
                    />
                </Row>
            ) : null}
            <Row label="Fill light">
                <Slider
                    min={0}
                    max={300}
                    value={w.ambient}
                    format={pct}
                    onChange={v => updateWorld({ambient: v})}
                />
            </Row>
            <Row label="Reflections">
                <Slider
                    min={0}
                    max={300}
                    value={g.env}
                    format={pct}
                    onChange={v => updateLighting({env: v})}
                />
            </Row>
        </Section>
        <Section title="Fog">
            <Row label="Fog">
                <Toggle
                    value={!!w.fog}
                    onChange={v => updateWorld({fog: v})}
                />
                {w.fog ? (
                    <Select
                        value={g.fogKind}
                        options={FOG_KINDS}
                        onChange={v => updateLighting({fogKind: v})}
                    />
                ) : null}
            </Row>
            {w.fog ? (
                <React.Fragment>
                    <Row label="Distance">
                        <Slider
                            min={200}
                            max={12000}
                            step={50}
                            value={w.fogDistance}
                            onChange={v => updateWorld({fogDistance: v})}
                        />
                    </Row>
                    <Row label="Color">
                        <Toggle
                            label="Sky's"
                            value={!g.fogColor}
                            onChange={v => updateLighting({fogColor: v ? '' : w.horizon})}
                        />
                        {g.fogColor ? (
                            <ColorField
                                value={g.fogColor}
                                onChange={v => updateLighting({fogColor: v})}
                            />
                        ) : null}
                    </Row>
                </React.Fragment>
            ) : null}
        </Section>
    </React.Fragment>
);

SkyPanel.propTypes = {g: PropTypes.object, w: PropTypes.object}; // eslint-disable-line react/forbid-prop-types

const CameraPanel = ({g}) => (
    <React.Fragment>
        <Section title="Camera">
            <Row label="Tone">
                <Select
                    value={g.tone}
                    options={TONES}
                    onChange={v => updateLighting({tone: v})}
                />
            </Row>
            <Row label="Exposure">
                <Slider
                    min={10}
                    max={300}
                    value={g.exposure}
                    format={pct}
                    onChange={v => updateLighting({exposure: v})}
                />
            </Row>
        </Section>
        <Section title="Bloom">
            <Row label="Strength">
                <Slider
                    min={0}
                    max={200}
                    value={g.bloom}
                    format={v => (v ? pct(v) : 'Off')}
                    onChange={v => updateLighting({bloom: v})}
                />
            </Row>
            {g.bloom ? (
                <React.Fragment>
                    <Row label="From">
                        <Slider
                            min={0}
                            max={200}
                            value={g.bloomThreshold}
                            format={pct}
                            onChange={v => updateLighting({bloomThreshold: v})}
                        />
                    </Row>
                    <Row label="Spread">
                        <Slider
                            min={0}
                            max={100}
                            value={g.bloomRadius}
                            format={pct}
                            onChange={v => updateLighting({bloomRadius: v})}
                        />
                    </Row>
                </React.Fragment>
            ) : null}
        </Section>
        <Section title="Ambient occlusion">
            <Row label="Strength">
                <Slider
                    min={0}
                    max={100}
                    value={g.ao}
                    format={v => (v ? pct(v) : 'Off')}
                    onChange={v => updateLighting({ao: v})}
                />
            </Row>
        </Section>
        <Section title="Grade">
            {GRADES.map(([k, label, min, max]) => (
                <Row
                    key={k}
                    label={label}
                >
                    <Slider
                        min={min}
                        max={max}
                        value={g[k]}
                        format={k === 'warmth' ? signed : pct}
                        onChange={v => updateLighting({[k]: v})}
                    />
                </Row>
            ))}
        </Section>
    </React.Fragment>
);

CameraPanel.propTypes = {g: PropTypes.object}; // eslint-disable-line react/forbid-prop-types

const LightPanel = ({l, vm, onPick}) => {
    const set = patch => updateLight(l.id, patch);
    const objects = objectTargets(vm.runtime, false).map(t => t.sprite.name);
    return (
        <React.Fragment>
            <Section title={LIGHT_NAMES[l.kind]}>
                <Row label="Name">
                    <input
                        className={styles.text}
                        value={l.name}
                        onChange={e => set({name: e.target.value})}
                    />
                </Row>
                <Row label="Type">
                    <Select
                        value={l.kind}
                        options={LIGHT_KINDS.map(k => [k, LIGHT_NAMES[k]])}
                        onChange={v => set({kind: v})}
                    />
                    <Toggle
                        label="On"
                        value={l.on}
                        onChange={v => set({on: v})}
                    />
                </Row>
                <Row label="Color">
                    {l.kelvin ? null : (
                        <ColorField
                            value={l.color}
                            onChange={v => set({color: v})}
                        />
                    )}
                    <Kelvin
                        auto="Any color"
                        value={l.kelvin}
                        onChange={v => set({kelvin: v})}
                    />
                </Row>
                <Row label="Brightness">
                    <Slider
                        min={0}
                        max={400}
                        value={l.power}
                        format={pct}
                        onChange={v => set({power: v})}
                    />
                </Row>
                {l.kind === 'area' ? (
                    <Row label="Size">
                        <NumberField
                            label="W"
                            value={l.width}
                            onChange={v => set({width: Math.max(1, v)})}
                        />
                        <NumberField
                            label="H"
                            value={l.height}
                            onChange={v => set({height: Math.max(1, v)})}
                        />
                    </Row>
                ) : (
                    <Row label="Reach">
                        <Slider
                            min={50}
                            max={5000}
                            step={10}
                            value={l.range}
                            onChange={v => set({range: v})}
                        />
                    </Row>
                )}
                {l.kind === 'spot' ? (
                    <React.Fragment>
                        <Row label="Cone">
                            <Slider
                                min={2}
                                max={85}
                                value={l.cone}
                                format={v => `${v}°`}
                                onChange={v => set({cone: v})}
                            />
                        </Row>
                        <Row label="Edge">
                            <Slider
                                min={0}
                                max={100}
                                value={l.soft}
                                format={pct}
                                onChange={v => set({soft: v})}
                            />
                        </Row>
                        <Row label="Pattern">
                            <Select
                                value={l.pattern}
                                options={PATTERNS}
                                onChange={v => set({pattern: v})}
                            />
                        </Row>
                    </React.Fragment>
                ) : null}
                {l.kind === 'area' ? null : (
                    <Row label="Shadows">
                        <Toggle
                            value={l.shadows}
                            onChange={v => set({shadows: v})}
                        />
                    </Row>
                )}
                <Row label="Flicker">
                    <Slider
                        min={0}
                        max={100}
                        value={l.flicker}
                        format={v => (v ? pct(v) : 'Off')}
                        onChange={v => set({flicker: v})}
                    />
                </Row>
            </Section>
            <Section title="Place">
                <Row label="Follow">
                    <Select
                        value={l.follow}
                        options={[['', 'Nothing']].concat(objects.map(n => [n, n]))}
                        onChange={v => set({follow: v})}
                    />
                </Row>
                <Row label={l.follow ? 'Offset' : 'Position'}>
                    {['x', 'y', 'z'].map(a => (
                        <NumberField
                            key={a}
                            axis={a}
                            label={a.toUpperCase()}
                            value={l[a]}
                            onChange={v => set({[a]: v})}
                        />
                    ))}
                </Row>
                {l.kind === 'point' ? null : (
                    <Row label="Aim">
                        <NumberField
                            label="Turn"
                            value={l.yaw}
                            onChange={v => set({yaw: v})}
                        />
                        <NumberField
                            label="Tilt"
                            value={l.pitch}
                            onChange={v => set({pitch: Math.max(-90, Math.min(90, v))})}
                        />
                    </Row>
                )}
            </Section>
            <div className={styles.actions}>
                <button
                    className={styles.button}
                    onClick={() => {
                        const copy = Object.assign({}, l, {x: l.x + 60});
                        delete copy.id;
                        delete copy.name;
                        onPick(addLight(l.kind, copy));
                    }}
                >{'Duplicate'}</button>
                <button
                    className={styles.button}
                    onClick={() => {
                        removeLight(l.id);
                        onPick('sun');
                    }}
                >{'Delete'}</button>
            </div>
        </React.Fragment>
    );
};

LightPanel.propTypes = {
    l: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    onPick: PropTypes.func,
    vm: PropTypes.object // eslint-disable-line react/forbid-prop-types
};

/* ---------- The tab ---------- */

const KIND_TAGS = {point: 'BULB', spot: 'SPOT', area: 'PANEL'};

const LightingView = ({vm}) => {
    const w = useWorld();
    const g = w.lighting;
    const [picked, setPicked] = useState('sun');
    const [tool, setTool] = useState('translate');
    const viewportRef = useRef(null);
    const viewRef = useRef(null);
    const light = g.lights.find(l => l.id === picked) || null;
    const pick = id => setPicked(id || 'sun');

    useEffect(() => {
        const view = new LightView(viewportRef.current, {pick});
        viewRef.current = view;
        return () => {
            view.dispose();
            viewRef.current = null;
            if (getSolo() !== null) setSolo(getSolo());
        };
    }, []);
    useEffect(() => {
        if (viewRef.current) viewRef.current.select(light ? light.id : null, tool);
    }, [picked, tool, !!light]);

    // G moves the picked light, R aims it, Delete removes it, Escape stops a solo
    useEffect(() => {
        const onKey = e => {
            if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
            const k = e.key.toLowerCase();
            if (k === 'g') setTool('translate');
            else if (k === 'r') setTool('rotate');
            else if ((k === 'delete' || k === 'x') && light) {
                removeLight(light.id);
                setPicked('sun');
            } else if (k === 'escape' && getSolo() !== null) setSolo(getSolo());
            else return;
            e.preventDefault();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [light && light.id]);

    const add = kind => {
        const cam = viewRef.current && viewRef.current.orbit.target;
        setPicked(addLight(kind, cam ? {x: Math.round(cam.x), z: Math.round(cam.z)} : null));
    };
    const applyLook = id => {
        const patch = lookPatch(id, w);
        if (patch) updateWorld(Object.assign({}, patch.world, {lighting: patch.lighting}));
    };
    const activeLook = Object.keys(LOOKS).find(id => {
        const look = LOOKS[id];
        return Object.keys(look.world).every(k => w[k] === look.world[k]) &&
            Object.keys(look.lighting).every(k => g[k] === look.lighting[k]);
    });
    const skyNow = g.sky === 'studio' ? '#3a3e45' : w.sky;

    return (
        <div className={styles.lighting}>
            <div className={styles.bar}>
                <span className={styles.barLabel}>{'Look'}</span>
                {Object.keys(LOOKS).map(id => (
                    <button
                        key={id}
                        className={classNames(styles.look, {[styles.lookOn]: activeLook === id})}
                        onClick={() => applyLook(id)}
                    >{LOOKS[id].name}</button>
                ))}
                <span className={styles.grow} />
                <button
                    className={classNames(styles.tool, {[styles.toolOn]: tool === 'translate'})}
                    title="Move the light (G)"
                    onClick={() => setTool('translate')}
                >{'Move'}</button>
                <button
                    className={classNames(styles.tool, {[styles.toolOn]: tool === 'rotate'})}
                    title="Aim the light (R)"
                    onClick={() => setTool('rotate')}
                >{'Aim'}</button>
                <span className={styles.sep} />
                {LIGHT_KINDS.map(k => (
                    <button
                        key={k}
                        className={styles.tool}
                        onClick={() => add(k)}
                    >{`+ ${LIGHT_NAMES[k]}`}</button>
                ))}
            </div>
            <div className={styles.body}>
                <div
                    ref={viewportRef}
                    className={styles.viewport}
                >
                    <SunClock
                        time={w.time}
                        sky={skyNow}
                        onChange={v => updateWorld({time: v})}
                    />
                </div>
                <div className={styles.details}>
                    {picked === 'sun' ? (
                        <SunPanel
                            g={g}
                            w={w}
                        />
                    ) : null}
                    {picked === 'sky' ? (
                        <SkyPanel
                            g={g}
                            w={w}
                        />
                    ) : null}
                    {picked === 'camera' ? <CameraPanel g={g} /> : null}
                    {light ? (
                        <LightPanel
                            key={light.id}
                            l={light}
                            vm={vm}
                            onPick={pick}
                        />
                    ) : null}
                </div>
            </div>
            <div className={styles.mixer}>
                <Strip
                    id="sun"
                    kind="SUN"
                    name="Sun"
                    color={sunColorOf(w, g)}
                    value={w.sun}
                    min={0}
                    max={300}
                    unit="%"
                    on={g.sunOn}
                    picked={picked === 'sun'}
                    onPick={setPicked}
                    onChange={v => updateWorld({sun: v})}
                    onToggle={() => updateLighting({sunOn: !g.sunOn})}
                />
                <Strip
                    id="sky"
                    kind="SKY"
                    name="Sky"
                    color={skyNow}
                    value={w.ambient}
                    min={0}
                    max={300}
                    unit="%"
                    on={g.skyOn}
                    picked={picked === 'sky'}
                    onPick={setPicked}
                    onChange={v => updateWorld({ambient: v})}
                    onToggle={() => updateLighting({skyOn: !g.skyOn})}
                />
                {g.lights.map(l => (
                    <Strip
                        key={l.id}
                        id={l.id}
                        kind={KIND_TAGS[l.kind]}
                        name={l.name}
                        color={lightColor(l)}
                        value={l.power}
                        min={0}
                        max={400}
                        unit="%"
                        on={l.on}
                        picked={picked === l.id}
                        onPick={setPicked}
                        onChange={v => updateLight(l.id, {power: v})}
                        onToggle={() => updateLight(l.id, {on: !l.on})}
                    />
                ))}
                <span className={styles.grow} />
                <Strip
                    id="camera"
                    kind="CAMERA"
                    name="Exposure"
                    color="#9aa4b2"
                    value={g.exposure}
                    min={10}
                    max={300}
                    unit="%"
                    picked={picked === 'camera'}
                    onPick={setPicked}
                    onChange={v => updateLighting({exposure: v})}
                />
            </div>
        </div>
    );
};

LightingView.propTypes = {
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

export default LightingView;

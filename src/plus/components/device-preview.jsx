import PropTypes from 'prop-types';
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {connect} from 'react-redux';

import Stage from '../../containers/stage.jsx';
import {setState, usePlusState} from '../store';
import {CATEGORIES, PREVIEW_CATEGORY, getProfiles, setProfiles, clampSize} from '../devices';
import styles from '../plus.css';
import greenFlagIcon from '../../components/green-flag/icon--green-flag.svg';
import stopIcon from '../../components/stop-all/icon--stop-all.svg';

const DEVICES = [
    {id: 'phone', label: 'Phone', w: 390, h: 844, bezel: 12, radius: 46},
    {id: 'small-phone', label: 'Small phone', w: 360, h: 740, bezel: 12, radius: 36},
    {id: 'tablet', label: 'Tablet', w: 820, h: 1180, bezel: 18, radius: 30},
    {id: 'laptop', label: 'Laptop', w: 1440, h: 900, bezel: 14, radius: 12},
    {id: 'tv', label: 'TV', w: 1920, h: 1080, bezel: 10, radius: 6}
];

const KEYS = {
    up: {key: 'ArrowUp', keyCode: 38, label: '▲'},
    down: {key: 'ArrowDown', keyCode: 40, label: '▼'},
    left: {key: 'ArrowLeft', keyCode: 37, label: '◀'},
    right: {key: 'ArrowRight', keyCode: 39, label: '▶'},
    space: {key: ' ', keyCode: 32, label: 'Space'}
};

const PadButton = ({vm, name, size, style, round}) => {
    const [down, setDown] = useState(false);
    const info = KEYS[name];
    const send = isDown => {
        setDown(isDown);
        vm.postIOData('keyboard', {key: info.key, keyCode: info.keyCode, isDown});
    };
    return (
        <button
            className={`${styles.padButton} ${round ? styles.roundButton : ''} ${down ? styles.down : ''}`}
            style={Object.assign({width: size, height: size, fontSize: Math.max(11, size * 0.32)}, style)}
            aria-label={info.key === ' ' ? 'Space' : info.key}
            onPointerDown={e => {
                e.preventDefault();
                if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId);
                send(true);
            }}
            onPointerUp={() => send(false)}
            onPointerCancel={() => down && send(false)}
            onLostPointerCapture={() => down && send(false)}
            onContextMenu={e => e.preventDefault()}
        >{info.label}</button>
    );
};

PadButton.propTypes = {
    name: PropTypes.string,
    round: PropTypes.bool,
    size: PropTypes.number,
    style: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    vm: PropTypes.object // eslint-disable-line react/forbid-prop-types
};

const fit = (boxW, boxH, ratio) => (
    boxW / boxH > ratio ?
        {width: boxH * ratio, height: boxH} :
        {width: boxW, height: boxW / ratio}
);

const DevicePreview = ({vm, customStageSize}) => {
    const {device} = usePlusState();
    const areaRef = useRef(null);
    const [area, setArea] = useState({w: 800, h: 600});
    // The project's own stage size, restored when the preview closes
    const original = useRef({width: vm.runtime.stageWidth, height: vm.runtime.stageHeight});
    const [profiles, setProfilesState] = useState(() => getProfiles(vm));
    const [custom, setCustom] = useState(null);

    const spec = DEVICES.find(d => d.id === device.id) || DEVICES[0];
    const rotatable = spec.w < spec.h;
    const landscape = device.landscape;
    const dw = rotatable && landscape ? spec.h : spec.w;
    const dh = rotatable && landscape ? spec.w : spec.h;
    const category = PREVIEW_CATEGORY[spec.id];
    const categoryLabel = CATEGORIES.find(c => c.id === category).label;
    const profile = profiles[category] || null;
    const target = profile || original.current;

    // Size that exactly fills this screen, keeping the project's longer side
    const longSide = Math.max(original.current.width, original.current.height);
    const shortSide = Math.min(original.current.width, original.current.height);
    const fill = dw >= dh ?
        {width: Math.round(shortSide * dw / dh), height: shortSide} :
        {width: shortSide, height: Math.round(shortSide * dh / dw)};
    if (Math.max(fill.width, fill.height) < longSide) {
        const k = longSide / Math.max(fill.width, fill.height);
        fill.width = Math.round(fill.width * k);
        fill.height = Math.round(fill.height * k);
    }

    // Apply the size for this device while previewing
    useEffect(() => {
        if (vm.runtime.stageWidth !== target.width || vm.runtime.stageHeight !== target.height) {
            vm.setStageSize(target.width, target.height);
        }
    }, [target.width, target.height]);

    // Restore the project's size on close
    useEffect(() => () => {
        const {width, height} = original.current;
        if (vm.runtime.stageWidth !== width || vm.runtime.stageHeight !== height) {
            vm.setStageSize(width, height);
        }
    }, []);

    useLayoutEffect(() => {
        const measure = () => {
            if (!areaRef.current) return;
            const rect = areaRef.current.getBoundingClientRect();
            setArea({w: rect.width, h: rect.height});
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, []);

    useEffect(() => {
        const onKey = e => {
            if (e.key === 'Escape' && e.target === document.body) setState({stageHost: 'main'});
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    const saveProfile = size => {
        const next = Object.assign({}, profiles);
        if (size) {
            next[category] = {width: clampSize(size.width), height: clampSize(size.height)};
        } else {
            delete next[category];
        }
        setProfiles(vm, next);
        setProfilesState(next);
    };

    let mode = 'project';
    if (profile) {
        mode = profile.width === fill.width && profile.height === fill.height ? 'fill' : 'custom';
    }
    if (custom) mode = 'custom';

    const onModeChange = value => {
        if (value === 'project') {
            setCustom(null);
            saveProfile(null);
        } else if (value === 'fill') {
            setCustom(null);
            saveProfile(fill);
        } else {
            setCustom({width: target.width, height: target.height});
        }
    };

    const margin = 40;
    const scale = Math.min(
        (area.w - margin) / (dw + (spec.bezel * 2)),
        (area.h - margin) / (dh + (spec.bezel * 2)),
        1
    );
    const screenW = dw * scale;
    const screenH = dh * scale;
    const stage = fit(screenW, screenH, customStageSize.width / customStageSize.height);
    const forced = {width: Math.floor(stage.width), height: Math.floor(stage.height)};
    const forcedRef = useRef(forced);
    if (forcedRef.current.width !== forced.width || forcedRef.current.height !== forced.height) {
        forcedRef.current = forced;
    }

    const setDevice = patch => setState(s => ({device: Object.assign({}, s.device, patch)}));
    const padSize = Math.max(34, Math.min(screenW, screenH) * 0.11);

    return (
        <div
            className={styles.deviceOverlay}
            role="dialog"
            aria-label="Device preview"
        >
            <div className={styles.toolbar}>
                <span>{'Device preview'}</span>
                <div className={styles.tabs}>
                    {DEVICES.map(d => (
                        <button
                            key={d.id}
                            className={`${styles.tab} ${d.id === spec.id ? styles.active : ''}`}
                            onClick={() => {
                                setCustom(null);
                                setDevice({id: d.id});
                            }}
                        >{d.label}</button>
                    ))}
                </div>
                <button
                    className={styles.button}
                    disabled={!rotatable}
                    title="Rotate the device"
                    onClick={() => setDevice({landscape: !landscape})}
                >{landscape || !rotatable ? '⟲ Landscape' : '⟲ Portrait'}</button>
                <span className={styles.spacer} />
                <button
                    className={styles.iconButton}
                    title="Green flag"
                    aria-label="Green flag"
                    onClick={() => vm.greenFlag()}
                ><img src={greenFlagIcon} alt="" width={20} height={20} draggable={false} /></button>
                <button
                    className={styles.iconButton}
                    title="Stop"
                    aria-label="Stop"
                    onClick={() => vm.stopAll()}
                ><img src={stopIcon} alt="" width={20} height={20} draggable={false} /></button>
                <button
                    className={styles.button}
                    onClick={() => setState({stageHost: 'main'})}
                >{'Close'}</button>
            </div>
            <div className={styles.subbar}>
                <b>{`Stage size on ${categoryLabel.toLowerCase()}s:`}</b>
                <select
                    className={styles.input}
                    value={mode}
                    onChange={e => onModeChange(e.target.value)}
                >
                    <option value="project">{`Project size (${original.current.width}×${original.current.height})`}</option>
                    <option value="fill">{`Fill this screen (${fill.width}×${fill.height})`}</option>
                    <option value="custom">{'Custom…'}</option>
                </select>
                {mode === 'custom' ? (
                    <React.Fragment>
                        <input
                            className={`${styles.input} ${styles.sizeInput}`}
                            type="number"
                            min={16}
                            max={4096}
                            aria-label="Stage width"
                            value={(custom || target).width}
                            onChange={e => setCustom({width: e.target.value, height: (custom || target).height})}
                        />
                        <span>{'×'}</span>
                        <input
                            className={`${styles.input} ${styles.sizeInput}`}
                            type="number"
                            min={16}
                            max={4096}
                            aria-label="Stage height"
                            value={(custom || target).height}
                            onChange={e => setCustom({width: (custom || target).width, height: e.target.value})}
                        />
                        <button
                            className={`${styles.button} ${styles.primary}`}
                            disabled={!custom}
                            onClick={() => {
                                saveProfile(custom);
                                setCustom(null);
                            }}
                        >{'Apply'}</button>
                    </React.Fragment>
                ) : null}
                <span className={styles.muted}>
                    {profile ? 'Saved with the project.' : 'Uses the project’s own size.'}
                </span>
                <span className={styles.spacer} />
                <label className={styles.check}>
                    <input
                        type="checkbox"
                        checked={device.controls}
                        onChange={e => setDevice({controls: e.target.checked})}
                    />{'On-screen controls'}
                </label>
                <label className={styles.check}>
                    <input
                        type="checkbox"
                        checked={device.touch !== false}
                        onChange={e => setDevice({touch: e.target.checked})}
                    />{'Touch cursor'}
                </label>
                <span className={styles.muted}>{`${dw}×${dh} · ${Math.round(scale * 100)}%`}</span>
            </div>
            <div
                className={styles.deviceStageArea}
                ref={areaRef}
            >
                <div
                    className={styles.deviceFrame}
                    style={{
                        width: screenW,
                        height: screenH,
                        padding: spec.bezel * scale,
                        borderRadius: spec.radius * scale
                    }}
                >
                    <div
                        className={`${styles.deviceScreen} ${device.touch === false ? '' : styles.touch}`}
                        style={{borderRadius: Math.max(0, (spec.radius - spec.bezel) * scale)}}
                    >
                        <Stage
                            vm={vm}
                            stageSize="large"
                            forcedDimensions={forcedRef.current}
                        />
                        {device.controls ? (
                            <div className={styles.touchControls}>
                                <div
                                    className={styles.dpad}
                                    style={{
                                        gridTemplateColumns: `repeat(3, ${padSize}px)`,
                                        gridTemplateRows: `repeat(3, ${padSize}px)`
                                    }}
                                >
                                    <PadButton vm={vm} name="up" size={padSize} style={{gridColumn: 2, gridRow: 1}} />
                                    <PadButton vm={vm} name="left" size={padSize} style={{gridColumn: 1, gridRow: 2}} />
                                    <PadButton vm={vm} name="right" size={padSize} style={{gridColumn: 3, gridRow: 2}} />
                                    <PadButton vm={vm} name="down" size={padSize} style={{gridColumn: 2, gridRow: 3}} />
                                </div>
                                <div className={styles.actionButtons}>
                                    <PadButton round vm={vm} name="space" size={padSize * 1.5} />
                                </div>
                            </div>
                        ) : null}
                    </div>
                </div>
            </div>
        </div>
    );
};

DevicePreview.propTypes = {
    customStageSize: PropTypes.shape({
        width: PropTypes.number,
        height: PropTypes.number
    }),
    vm: PropTypes.object.isRequired // eslint-disable-line react/forbid-prop-types
};

const mapStateToProps = state => ({
    customStageSize: state.scratchGui.customStageSize
});

export default connect(mapStateToProps)(DevicePreview);

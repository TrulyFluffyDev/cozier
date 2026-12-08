/**
 * Audio editor tools for the Sounds tab: a time ruler, selection readout, precise gain,
 * normalize, custom speed, insert silence, duplicate, loop playback and WAV export.
 * Every edit goes through the sound editor's own save + undo.
 */
import PropTypes from 'prop-types';
import React, {useState} from 'react';
import WavEncoder from 'wav-encoder';

import downloadBlob from '../../lib/download-blob';
import styles from './audio-tools.css';

const clamp = v => Math.max(-1, Math.min(1, v));

const rangeOf = (len, trimStart, trimEnd) => (trimStart === null ?
    [0, len] :
    [Math.max(0, Math.floor(trimStart * len)), Math.min(len, Math.ceil(trimEnd * len))]);

const concat = (...parts) => {
    const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    parts.forEach(p => {
        out.set(p, offset);
        offset += p.length;
    });
    return out;
};

const resample = (seg, factor) => {
    const len = Math.max(1, Math.round(seg.length / factor));
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
        const pos = i * factor;
        const j = Math.floor(pos);
        const t = pos - j;
        const a = seg[Math.min(j, seg.length - 1)];
        const b = seg[Math.min(j + 1, seg.length - 1)];
        out[i] = a + ((b - a) * t);
    }
    return out;
};

const peakOf = (samples, a, b) => {
    let peak = 0;
    for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(samples[i]));
    return peak;
};

const fmt = s => `${s.toFixed(2)}s`;

const Ruler = ({duration}) => {
    if (!duration) return null;
    const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60];
    const step = steps.find(s => duration / s <= 10) || 60;
    const ticks = [];
    for (let t = 0; t <= duration + 1e-6; t += step) ticks.push(t);
    return (
        <div className={styles.ruler}>
            {ticks.map(t => (
                <span
                    key={t}
                    className={styles.tick}
                    style={{left: `${(t / duration) * 100}%`}}
                >{t.toFixed([0.5, 1, 2, 5, 10, 30, 60].indexOf(step) === -1 ? 2 : Number(step < 1))}</span>
            ))}
        </div>
    );
};
Ruler.propTypes = {duration: PropTypes.number};

const AudioTools = props => {
    const {getSamples, sampleRate, trimStart, trimEnd, playhead, loop, name} = props;
    const [db, setDb] = useState(3);
    const [speed, setSpeed] = useState(125);
    const [silence, setSilence] = useState(0.5);
    const samples = getSamples();
    const duration = samples.length / sampleRate;
    const [a, b] = rangeOf(samples.length, trimStart, trimEnd);
    const selected = trimStart !== null;
    const peak = peakOf(samples, a, b);
    const peakDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity;

    const apply = (fn, keepSelection) => {
        if (samples.length < 2) return;
        props.onApply(fn(samples, a, b), keepSelection);
    };
    const gain = factor => apply((s, x, y) => {
        const out = s.slice();
        for (let i = x; i < y; i++) out[i] = clamp(out[i] * factor);
        return out;
    }, true);

    return (
        <div className={styles.tools}>
            <Ruler duration={duration} />
            <div className={styles.bar}>
                <span
                    className={styles.readout}
                    title="Selection (drag on the waveform to select)"
                >
                    {selected ?
                        `${fmt(a / sampleRate)} – ${fmt(b / sampleRate)} (${fmt((b - a) / sampleRate)})` :
                        `All · ${fmt(duration)}`}
                    {playhead === null ? '' : ` · ▶ ${fmt(playhead * duration)}`}
                </span>
                <span
                    className={`${styles.readout} ${peak > 0.99 ? styles.hot : ''}`}
                    title="Loudest point of the selection"
                >{`Peak ${Number.isFinite(peakDb) ? peakDb.toFixed(1) : '-∞'} dB`}</span>
                <span className={styles.sep} />
                <label className={styles.group}>
                    <input
                        className={styles.num}
                        type="number"
                        step={1}
                        value={db}
                        onChange={e => setDb(Number(e.target.value))}
                    />
                    <button
                        className={styles.button}
                        title="Change the volume by this many decibels (negative = quieter)"
                        onClick={() => gain(Math.pow(10, db / 20))}
                    >{'dB gain'}</button>
                </label>
                <button
                    className={styles.button}
                    title="Make the loudest point just under the maximum"
                    disabled={peak === 0}
                    onClick={() => gain(0.98 / peak)}
                >{'Normalize'}</button>
                <label className={styles.group}>
                    <input
                        className={styles.num}
                        type="number"
                        min={25}
                        max={400}
                        step={5}
                        value={speed}
                        onChange={e => setSpeed(Number(e.target.value))}
                    />
                    <button
                        className={styles.button}
                        title="Play faster or slower (changes the pitch too)"
                        onClick={() => apply((s, x, y) => concat(
                            s.subarray(0, x),
                            resample(s.subarray(x, y), Math.max(0.25, Math.min(4, speed / 100))),
                            s.subarray(y)
                        ))}
                    >{'% speed'}</button>
                </label>
                <label className={styles.group}>
                    <input
                        className={styles.num}
                        type="number"
                        min={0.05}
                        max={10}
                        step={0.05}
                        value={silence}
                        onChange={e => setSilence(Number(e.target.value))}
                    />
                    <button
                        className={styles.button}
                        title="Insert silence at the start of the selection (or at the end of the sound)"
                        onClick={() => apply((s, x) => {
                            const at = selected ? x : s.length;
                            const gap = new Float32Array(Math.round(Math.max(0, Math.min(10, silence)) * sampleRate));
                            return concat(s.subarray(0, at), gap, s.subarray(at));
                        })}
                    >{'s silence'}</button>
                </label>
                <button
                    className={styles.button}
                    title="Repeat the selection right after itself"
                    onClick={() => apply((s, x, y) => concat(s.subarray(0, y), s.subarray(x, y), s.subarray(y)))}
                >{'Duplicate'}</button>
                <span className={styles.sep} />
                <button
                    className={`${styles.button} ${loop ? styles.on : ''}`}
                    title="Loop playback"
                    onClick={props.onToggleLoop}
                >{'⟳ Loop'}</button>
                <button
                    className={styles.button}
                    title="Download as a .wav file"
                    onClick={() => WavEncoder.encode({sampleRate, channelData: [samples]})
                        .then(buf => downloadBlob(`${name || 'sound'}.wav`, new Blob([buf], {type: 'audio/wav'})))}
                >{'Export WAV'}</button>
            </div>
        </div>
    );
};

AudioTools.propTypes = {
    getSamples: PropTypes.func.isRequired,
    loop: PropTypes.bool,
    name: PropTypes.string,
    onApply: PropTypes.func.isRequired,
    onToggleLoop: PropTypes.func,
    playhead: PropTypes.number,
    sampleRate: PropTypes.number.isRequired,
    trimEnd: PropTypes.number,
    trimStart: PropTypes.number
};

export default AudioTools;

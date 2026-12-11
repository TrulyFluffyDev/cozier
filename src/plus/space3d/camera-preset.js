/**
 * Which mouse button turns the camera in the 3D editor (Settings menu). The middle button always does;
 * preset 1 turns with the left button too, preset 2 keeps that one for picking things.
 */
import {getState, setState} from '../store';

const KEY = 'cozier:3d-camera';

const read = () => {
    try {
        return localStorage.getItem(KEY) === '2' ? 2 : 1;
    } catch (e) {
        return 1;
    }
};

setState({cameraPreset: read()});

const PRESETS = [
    [1, 'Preset 1: rotate with the left mouse button'],
    [2, 'Preset 2: rotate with the middle mouse button']
];

const setCameraPreset = preset => {
    try {
        localStorage.setItem(KEY, String(preset));
    } catch (e) {
        // not kept, but it works until the page closes
    }
    setState({cameraPreset: preset});
};

const leftTurns = () => getState().cameraPreset !== 2;

export {PRESETS, leftTurns, setCameraPreset};

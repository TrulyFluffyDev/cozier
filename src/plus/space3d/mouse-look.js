/**
 * Looking around with the mouse, like in first-person games. The mouse is locked to the game while it's on
 * (Esc lets go of it, a click on the game takes it back). Turns whoever the camera looks through, or else the
 * camera itself, the moment the mouse moves: that feels better than waiting for the next project frame.
 */
import {findObject, getSpace, getVm, getWorld, isPlaying, rt} from './state';

const DEGREES = 0.12; // for every pixel, at 100 % speed
const look = {on: false, speed: 1, refused: false, ready: false};

const canvas = () => {
    const vm = getVm();
    return vm && vm.renderer && vm.renderer.canvas;
};
const locked = () => !!document.pointerLockElement && document.pointerLockElement === canvas();

const lock = () => {
    const el = canvas();
    if (!el || locked() || !el.requestPointerLock) return;
    try {
        const asked = el.requestPointerLock();
        if (asked && asked.catch) asked.catch(() => {});
    } catch (e) {
        look.refused = true;
    }
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const turn = (dx, dy) => {
    const cam = getWorld().camera;
    const k = DEGREES * look.speed;
    const eyes = cam.mode === 'eyes' && findObject(getVm().runtime, cam.target);
    if (eyes) {
        const o = eyes.cozier3d;
        const r = rt(eyes);
        o.yaw = ((((o.yaw + (dx * k)) % 360) + 540) % 360) - 180;
        r.lookUp = clamp((r.lookUp || 0) - (dy * k), -89, 89);
        r.looking = true; // drawn right away, without gliding there
    } else {
        cam.yaw += dx * k;
        if (cam.mode === 'free') cam.pitch = clamp(cam.pitch - (dy * k), -89, 89);
        else cam.angle = clamp(cam.angle + (dy * k), -20, 85);
    }
};

const getReady = () => {
    if (look.ready) return;
    look.ready = true;
    const active = () => look.on && isPlaying() && getSpace() === '3d';
    document.addEventListener('mousemove', e => {
        if (!active()) return;
        // Without a lock (some pages don't allow it) it works while the mouse is over the game
        if (locked() || (look.refused && e.target === canvas())) turn(e.movementX || 0, e.movementY || 0);
    }, true);
    document.addEventListener('mousedown', e => {
        if (active() && e.target === canvas()) lock();
    }, true);
    document.addEventListener('pointerlockerror', () => {
        look.refused = true;
    });
    document.addEventListener('pointerlockchange', () => {
        if (locked()) look.refused = false;
    });
};

const stopLooking = () => {
    look.on = false;
    if (locked()) document.exitPointerLock();
};

/** Turn looking around with the mouse on or off (speed in percent). */
const lookWithMouse = (on, speed) => {
    if (!on) {
        stopLooking();
        return;
    }
    getReady();
    look.speed = speed / 100;
    if (look.on) return;
    look.on = true;
    lock();
};

export {lookWithMouse, stopLooking, turn};

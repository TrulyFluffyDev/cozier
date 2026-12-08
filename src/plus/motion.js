/**
 * Smooth slide + fade when the content of a panel changes (CSS lives in plus.css).
 */
import {getState, setState} from './store';

const COSTUME_KEY = 'cozier:anim-costume';
const CLASS = 'cozier-anim-slide';

const readCostumeMotion = () => {
    try {
        return localStorage.getItem(COSTUME_KEY) !== 'off';
    } catch (e) {
        return true;
    }
};

setState({costumeMotion: readCostumeMotion()});

const toggleCostumeMotion = () => {
    const on = !getState().costumeMotion;
    try {
        localStorage.setItem(COSTUME_KEY, on ? 'on' : 'off');
    } catch (e) {
        // ignore
    }
    setState({costumeMotion: on});
};

// Restart the slide-in animation on an element
const slideIn = el => {
    if (!el) return;
    el.classList.remove(CLASS);
    void el.offsetWidth; // eslint-disable-line no-void
    el.classList.add(CLASS);
};

/**
 * Slide the code area in when another sprite (or the stage) is selected.
 * @param {VM} vm the VM
 * @returns {function} stop watching
 */
const watchSpriteSwitch = vm => {
    let last = null;
    const onUpdate = () => {
        const id = vm.editingTarget ? vm.editingTarget.id : null;
        if (id === last) return;
        const first = last === null;
        last = id;
        if (!first) slideIn(document.querySelector('.injectionDiv > .blocklySvg'));
    };
    vm.on('workspaceUpdate', onUpdate);
    return () => vm.removeListener('workspaceUpdate', onUpdate);
};

export {toggleCostumeMotion, slideIn, watchSpriteSwitch};

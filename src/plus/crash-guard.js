/**
 * Keeps work from being lost when the page dies.
 * - The tab crashing, running out of memory or the browser closing: a page with unsaved work leaves a mark that
 *   a normal close removes. If the mark is still there next time, the restore points open by themselves.
 * - A tab going to the background makes a quiet restore point, because that's when browsers kill tabs.
 * - The editor crashing (the "something went wrong" screen): a restore point is made right away, and the
 *   project can still be downloaded from that screen.
 */
import RestorePointAPI from '../lib/tw-restore-point-api';
import downloadBlob from '../lib/download-blob';
import log from '../lib/log';

const OPEN = 'cozier:unsaved-pages'; // localStorage: {page id: last seen} for every page with unsaved work
const HERE = 'cozier:unsaved'; // sessionStorage: this tab's page has unsaved work
const RECOVER = 'cozier:recover'; // sessionStorage: the editor crashed, offer the restore points after reload
const BEAT = 30 * 1000;
const STALE = 3 * 60 * 1000; // background tabs may only run timers once a minute
const QUIET_GAP = 60 * 1000;

const id = `${Date.now().toString(36)}${Math.random().toString(36)
    .slice(2, 8)}`;
let vm = null;
let title = () => 'Project';
let dirty = false;
let saving = null;
let lastSave = 0;

const put = (storage, key, value) => {
    try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
    } catch (e) {
        // private mode or full storage: nothing to do
    }
};

const pages = () => {
    try {
        return JSON.parse(localStorage.getItem(OPEN)) || {};
    } catch (e) {
        return {};
    }
};

const mark = () => {
    const all = pages();
    if (dirty) all[id] = Date.now();
    else delete all[id];
    put(localStorage, OPEN, JSON.stringify(all));
    put(sessionStorage, HERE, dirty ? '1' : null);
};

/** Whether the page before this one closed with unsaved work and without closing normally. Checked once. */
const lostLastTime = (() => {
    let lost = false;
    try {
        lost = !!(sessionStorage.getItem(HERE) || sessionStorage.getItem(RECOVER));
        put(sessionStorage, RECOVER, null);
        put(sessionStorage, HERE, null);
        const all = pages();
        const now = Date.now();
        Object.keys(all).forEach(k => {
            if (now - all[k] > STALE) {
                lost = true;
                delete all[k];
            }
        });
        put(localStorage, OPEN, JSON.stringify(all));
    } catch (e) {
        lost = false;
    }
    return lost;
})();

/**
 * Save a restore point now, without any alert. Safe to call often: one at a time.
 * @return {Promise} resolves when saved (or when there was nothing to save)
 */
const backUp = () => {
    if (!vm || !dirty) return Promise.resolve();
    if (!saving) {
        lastSave = Date.now();
        saving = RestorePointAPI.createRestorePoint(vm, title(), RestorePointAPI.TYPE_AUTOMATIC)
            .then(() => RestorePointAPI.removeExtraneousRestorePoints())
            .catch(e => log.error('Backup failed', e))
            .then(() => {
                saving = null;
            });
    }
    return saving;
};

/**
 * The editor crashed: back up and remember to offer the restore points after reloading.
 * @return {Promise} resolves when the backup is done, or after a few seconds at most
 */
const onCrash = () => {
    put(sessionStorage, RECOVER, '1');
    return Promise.race([backUp(), new Promise(resolve => setTimeout(resolve, 5000))]);
};

/** Download the project as it is in memory (works even on the crash screen). */
const downloadNow = () => {
    if (!vm) return Promise.resolve();
    return vm.saveProjectSb3().then(blob => downloadBlob(`${title() || 'Project'}.sb3`, blob));
};

/** Unsaved work or not, as the editor's "project changed" says. */
const setDirty = changed => {
    if (dirty === !!changed) return;
    dirty = !!changed;
    mark();
};

let installed = false;
/**
 * @param {VirtualMachine} theVm the VM
 * @param {function} getTitle returns the project title
 */
const installCrashGuard = (theVm, getTitle) => {
    vm = theVm;
    if (getTitle) title = getTitle;
    if (installed) return;
    installed = true;
    setInterval(() => {
        if (dirty) mark();
    }, BEAT);
    // A normal close or reload: not lost (leaving with unsaved work already asks first)
    window.addEventListener('pagehide', () => {
        const was = dirty;
        dirty = false;
        mark();
        dirty = was;
    });
    window.addEventListener('pageshow', e => {
        if (e.persisted) mark();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && dirty && Date.now() - lastSave > QUIET_GAP) backUp();
    });
};

export {backUp, downloadNow, installCrashGuard, lostLastTime, onCrash, setDirty};

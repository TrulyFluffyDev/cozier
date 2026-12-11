/**
 * Files you pick or drop, with folders and .zip files opened up: a flat list of {path, file}.
 */
import JSZip from '@turbowarp/jszip';

const MAX_FILES = 3000;
const MAX_UNPACKED = 400 * 1024 * 1024;

const JUNK = /(^|\/)(__macosx|\.[^/]+|thumbs\.db|desktop\.ini)(\/|$)/i;

/** Whether you can drop these here. */
const hasFiles = dataTransfer => Array.from(dataTransfer.types).includes('Files');

/** From a file input (folder inputs give every file its path). */
const pickedFiles = list => Array.from(list).map(file => ({path: file.webkitRelativePath || file.name, file}));

const readEntry = (entry, out) => new Promise(resolve => {
    if (out.length >= MAX_FILES) {
        resolve();
        return;
    }
    if (entry.isFile) {
        entry.file(file => {
            out.push({path: entry.fullPath.replace(/^\//, ''), file});
            resolve();
        }, () => resolve());
        return;
    }
    const reader = entry.createReader();
    const all = [];
    // A browser gives about a hundred at a time
    const more = () => reader.readEntries(list => {
        if (list.length) {
            all.push(...list);
            more();
            return;
        }
        all.reduce((before, e) => before.then(() => readEntry(e, out)), Promise.resolve()).then(resolve);
    }, () => resolve());
    more();
});

/**
 * From a drop. Call it right in the event: the browser forgets what was dropped once that's over.
 * @param {DataTransfer} dataTransfer what was dropped
 * @return {Promise<Array<{path: string, file: File}>>} the files, also those inside folders
 */
const droppedFiles = dataTransfer => {
    const entries = Array.from(dataTransfer.items || [])
        .map(item => (item.kind === 'file' && item.webkitGetAsEntry ? item.webkitGetAsEntry() : null))
        .filter(Boolean);
    if (!entries.length) return Promise.resolve(pickedFiles(dataTransfer.files));
    const out = [];
    return entries.reduce((before, e) => before.then(() => readEntry(e, out)), Promise.resolve()).then(() => out);
};

/**
 * Open the .zip files in a list (also a .zip in a .zip: some sites pack the original that way).
 * @param {Array<{path: string, file: Blob}>} list files
 * @return {Promise<Array<{path: string, file: Blob}>>} files, without the junk computers leave in folders
 */
const unpack = async list => {
    let size = 0;
    const out = [];
    const add = async ({path, file}, depth) => {
        if (JUNK.test(path)) return;
        if (!/\.zip$/i.test(path) || depth > 2) {
            out.push({path, file});
            return;
        }
        const zip = await JSZip.loadAsync(file);
        const inside = Object.values(zip.files).filter(f => !f.dir);
        for (const f of inside) {
            const at = `${path.replace(/\.zip$/i, '')}/${f.name}`;
            if (JUNK.test(at)) continue;
            const blob = await f.async('blob');
            size += blob.size;
            if (size > MAX_UNPACKED || out.length > MAX_FILES) throw new Error('That .zip has too much in it.');
            await add({path: at, file: blob}, depth + 1);
        }
    };
    for (const one of list) await add(one, 0);
    return out;
};

export {droppedFiles, hasFiles, pickedFiles, unpack};

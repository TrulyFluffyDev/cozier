/**
 * Where imported models go: into the model you're making, or into the scene as objects of their own.
 */
import {soundUpload} from '../../lib/file-uploader';
import {importModels} from './import-model';
import {uniqueName} from './rig';
import {followParts} from './bones';
import {addFolder, addObject, print, putInFolder, touch} from './state';

const GAP = 30;

const sureAboutMany = n =>
    // eslint-disable-next-line no-alert
    window.confirm(`There are ${n} models in here. Add all of them?`);

/** Places for models in rows, the middle of them all at 0: [x, z] each. */
const layOut = models => {
    const perRow = Math.ceil(Math.sqrt(models.length));
    const spots = [];
    let z = 0;
    for (let i = 0; i < models.length; i += perRow) {
        const row = models.slice(i, i + perRow);
        const deep = Math.max(...row.map(m => m.size[2]));
        const wide = row.reduce((n, m) => n + m.size[0] + GAP, -GAP);
        const middle = z + (deep / 2);
        let x = -wide / 2;
        for (const m of row) {
            spots.push([x + (m.size[0] / 2), middle]);
            x += m.size[0] + GAP;
        }
        z += deep + GAP;
    }
    const middle = (z - GAP) / 2;
    return spots.map(([x, at]) => [Math.round(x), Math.round(at - middle)]);
};

const allAnims = (before, models) => {
    const anims = before.slice();
    models.forEach(m => m.anims.forEach(a => anims.push(Object.assign({}, a, {name: uniqueName(anims, a.name)}))));
    return anims;
};

const credits = (before, credit) => [before, credit].filter((c, i, all) => c && all.indexOf(c) === i).join('\n\n');

/**
 * Put what was imported in a model: next to each other, on the floor the model stands on, and in a group.
 * @param {object} model the model
 * @param {object} found from importModels
 * @return {{model: object, ids: string[]}} the new model and the new parts
 */
const addModels = (model, found) => {
    const {models, name, credit} = found;
    const spots = layOut(models);
    const size = model.size || [100, 100, 100];
    const center = model.center || [0, 0, 0];
    const floor = center[1] - (size[1] / 2);
    // Beside what's there already
    const wide = Math.max(...models.map((m, i) => spots[i][0] + (m.size[0] / 2)));
    const aside = model.parts.length ? Math.round(center[0] + (size[0] / 2) + GAP + wide) : 0;
    const groups = Array.from(new Set(model.parts.map(p => p.group).filter(Boolean))).map(g => ({name: g}));
    const group = models.length > 1 ? {group: uniqueName(groups, name || 'Group')} : null;
    const parts = models.map((m, i) => Object.assign({}, m.part,
        {x: spots[i][0] + aside, y: Math.round(floor + (m.size[1] / 2)), z: spots[i][1]}, group));
    const next = Object.assign({}, model, {parts: model.parts.concat(parts)});
    const bones = [].concat(model.bones || [], ...models.map((m, i) => followParts(m.bones, [m.part], [parts[i]])));
    if (bones.length) next.bones = bones;
    const anims = allAnims(model.anims || [], models);
    if (anims.length) next.anims = anims;
    const credited = credits(model.credit, credit);
    if (credited) next.credit = credited;
    return {model: next, ids: parts.map(p => p.id)};
};

const addSound = (vm, target, {name, ext, file}) => file.arrayBuffer().then(data => new Promise((resolve, reject) => {
    const type = {mp3: 'audio/mpeg', wav: 'audio/wav'}[ext] || '';
    soundUpload(data, type, vm.runtime.storage, sound => {
        sound.name = name;
        vm.addSound(sound, target.id).then(resolve, reject);
    }, reject);
}));

/**
 * Bring files into the scene: .sprite3 files as they were saved, and every 3D model as an object. Several models from
 * one folder go in a folder in the scene too.
 * @param {VirtualMachine} vm the VM
 * @param {Array<{path: string, file: Blob}>} files files, with their place in the folder
 * @param {number[]} [at] where to put them
 * @return {Promise<RenderedTarget[]>} the new objects
 */
const importFiles = async (vm, files, at = [0, 0, 0]) => {
    const isSprite = f => /\.sprite[23]$/i.test(f.path);
    const made = [];
    for (const {path, file} of files.filter(isSprite)) {
        try {
            await vm.addSprite(await file.arrayBuffer());
            print(`Imported ${path}`);
        } catch (e) {
            print(`Couldn't import ${path}: ${e.message || e}`);
        }
    }
    const rest = files.filter(f => !isSprite(f));
    if (!rest.length || (files.length > rest.length && !rest.some(f => /\.(glb|gltf|fbx|obj|stl|zip)$/i.test(f.path)))) return made;
    try {
        const {models, name, sounds, credit, notes} = await importModels(rest, sureAboutMany);
        const spots = layOut(models);
        const folder = models.length > 1 && name ? addFolder(name) : null;
        for (let i = 0; i < models.length; i++) {
            const {part, size, bones, anims, name: called} = models[i];
            const target = await addObject(vm, called, {x: Math.round(at[0] + spots[i][0]),
                y: Math.round(at[1] + (size[1] / 2)),
                z: Math.round(at[2] + spots[i][1])});
            target.cozier3d.model = Object.assign({rev: 1, parts: [part], size, center: [0, 0, 0]},
                anims.length ? {anims} : null, bones.length ? {bones} : null, credit ? {credit} : null);
            if (folder) putInFolder(target, folder);
            made.push(target);
        }
        touch();
        if (models.length === 1) {
            for (const sound of sounds) {
                await addSound(vm, made[0], sound).catch(() => notes.push(`Couldn't read the sound ${sound.name}.`));
            }
        }
        const extras = models.length === 1 ? [[models[0].anims.length, 'animation'], [sounds.length, 'sound']]
            .filter(([n]) => n)
            .map(([n, what]) => ` ${n} ${what}${n > 1 ? 's' : ''}`) : [];
        if (models.length) {
            print(`Imported ${models.length > 1 ? `${models.length} models` : models[0].name}${extras.length ? ` with${extras.join(' and')}` : ''}`);
        }
        notes.forEach(print);
    } catch (e) {
        print(`Couldn't import: ${e.message || e}`);
    }
    return made;
};

export {addModels, importFiles, layOut, sureAboutMany};

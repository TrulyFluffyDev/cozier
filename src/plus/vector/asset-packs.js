/**
 * Asset packs: save a group of costumes (with tags and license info) on this device, search
 * them, drop them into any sprite, and share them as .cozierpack files.
 */

const DB_NAME = 'cozier-assets';
const STORE = 'packs';

const LICENSES = ['Own work', 'CC0 (public domain)', 'CC BY 4.0', 'CC BY-SA 4.0', 'Free for personal use', 'All rights reserved'];

const openDB = () => new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, {keyPath: 'id'});
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
});

const tx = (mode, fn) => openDB().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const result = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
    t.onerror = () => reject(t.error);
}));

const listPacks = () => tx('readonly', s => s.getAll()).then(list => (list || []).sort((a, b) => b.created - a.created));
const putPack = pack => tx('readwrite', s => s.put(pack));
const deletePack = id => tx('readwrite', s => s.delete(id));

const parseTags = text => String(text).split(',')
    .map(t => t.trim().toLowerCase())
    .filter(Boolean);

const matches = (pack, query) => {
    const q = String(query).trim()
        .toLowerCase();
    if (!q) return true;
    return [pack.name, pack.license, pack.author, ...(pack.tags || []), ...pack.items.map(i => i.name)]
        .some(v => String(v || '').toLowerCase()
            .includes(q));
};

/**
 * Save costumes of the editing sprite as a pack.
 * @param {VM} vm the VM
 * @param {number[]} indexes costume indexes
 * @param {object} info {name, tags, license, author}
 * @returns {Promise<object>} the saved pack
 */
const createPack = (vm, indexes, info) => {
    const costumes = vm.editingTarget.getCostumes();
    const pack = {
        id: `${Date.now()}-${Math.random().toString(36)
            .slice(2, 8)}`,
        format: 'cozierpack/1',
        name: String(info.name || 'My pack').slice(0, 60),
        tags: parseTags(info.tags || ''),
        license: info.license || LICENSES[0],
        author: String(info.author || '').slice(0, 60),
        created: Date.now(),
        items: indexes.map(i => costumes[i]).filter(Boolean)
            .map(c => ({
                name: c.name,
                dataFormat: c.dataFormat,
                data: c.asset.encodeDataURI(),
                rotationCenterX: c.rotationCenterX,
                rotationCenterY: c.rotationCenterY,
                bitmapResolution: c.bitmapResolution || 1
            }))
    };
    return putPack(pack).then(() => pack);
};

const dataURIToBytes = uri => {
    const base64 = uri.slice(uri.indexOf(',') + 1);
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
};

// Add every costume of a pack to the editing sprite
const addPackToSprite = (vm, pack) => {
    const storage = vm.runtime.storage;
    return pack.items.reduce((chain, item) => chain.then(() => {
        const type = item.dataFormat === 'svg' ? storage.AssetType.ImageVector : storage.AssetType.ImageBitmap;
        const asset = storage.createAsset(type, item.dataFormat, dataURIToBytes(item.data), null, true);
        return vm.addCostume(`${asset.assetId}.${item.dataFormat}`, {
            name: item.name,
            dataFormat: item.dataFormat,
            asset,
            assetId: asset.assetId,
            md5: `${asset.assetId}.${item.dataFormat}`,
            rotationCenterX: item.rotationCenterX,
            rotationCenterY: item.rotationCenterY,
            bitmapResolution: item.bitmapResolution,
            skinId: null
        });
    }), Promise.resolve());
};

const exportPack = pack => new Blob([JSON.stringify(pack)], {type: 'application/json'});

const importPackFile = file => file.text().then(text => {
    const pack = JSON.parse(text);
    if (!pack || pack.format !== 'cozierpack/1' || !Array.isArray(pack.items)) throw new Error('Not a Cozier asset pack');
    pack.items = pack.items.filter(i => typeof i.data === 'string' && /^data:image\/(svg\+xml|png|jpeg);base64,/.test(i.data));
    pack.id = `${Date.now()}-${Math.random().toString(36)
        .slice(2, 8)}`;
    pack.created = Date.now();
    return putPack(pack).then(() => pack);
});

export {LICENSES, listPacks, createPack, deletePack, addPackToSprite, exportPack, importPackFile, matches};

/**
 * "Data" extension: dictionaries, lists of objects and JSON, for games that outgrow plain
 * variables and lists. Dictionaries and object lists live while the project runs; save them with
 * "as JSON" into a variable (or SLEEPR) to keep them.
 */

const EXTENSION_ID = 'cozierData';

const ICON = `data:image/svg+xml;base64,${btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
    '<circle cx="20" cy="20" r="20" fill="#5b7fd6"/>' +
    '<path d="M14 8c-4 0-4 3-4 6s-1 5-4 6c3 1 4 3 4 6s0 6 4 6M26 8c4 0 4 3 4 6s1 5 4 6c-3 1-4 3-4 6s0 6-4 6" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>' +
    '<circle cx="20" cy="20" r="2.5" fill="#fff"/></svg>'
)}`;

// Read a block value: JSON-looking text becomes an object/array, everything else stays as is
const parseValue = v => {
    if (typeof v !== 'string') return v;
    const t = v.trim();
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
        try {
            return JSON.parse(t);
        } catch (e) {
            return v;
        }
    }
    return v;
};

// Give a value back to Scratch: objects/arrays as JSON text
const out = v => {
    if (v === null || typeof v === 'undefined') return '';
    if (typeof v === 'object') return JSON.stringify(v);
    return v;
};

const parseJSON = text => {
    try {
        return JSON.parse(String(text));
    } catch (e) {
        return null;
    }
};

// "player.items.0.name" or "player/items/0"
const pathParts = path => String(path).split(/[./]/)
    .filter(p => p !== '');

const getPath = (obj, path) => pathParts(path).reduce((o, k) => (o !== null && typeof o === 'object' ? o[k] : undefined), obj);

const setPath = (obj, path, value) => {
    const parts = pathParts(path);
    if (!parts.length) return value;
    const root = obj !== null && typeof obj === 'object' ? obj : {};
    let o = root;
    parts.slice(0, -1).forEach((k, i) => {
        if (o[k] === null || typeof o[k] !== 'object') o[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
        o = o[k];
    });
    o[parts[parts.length - 1]] = value;
    return root;
};

const createData = () => {
    class Data {
        constructor (runtime) {
            this.runtime = runtime;
            this.dicts = new Map();
            this.lists = new Map(); // data survives the stop button, like variables
        }

        dict (name) {
            const key = String(name);
            if (!this.dicts.has(key)) this.dicts.set(key, new Map());
            return this.dicts.get(key);
        }

        objs (name) {
            const key = String(name);
            if (!this.lists.has(key)) this.lists.set(key, []);
            return this.lists.get(key);
        }

        getInfo () {
            const D = {type: 'string', defaultValue: 'inventory'};
            const L = {type: 'string', defaultValue: 'enemies'};
            return {
                id: EXTENSION_ID,
                name: 'Data',
                color1: '#5b7fd6',
                color2: '#4d6fc2',
                color3: '#3f5ea8',
                menuIconURI: ICON,
                blockIconURI: ICON,
                blocks: [
                    {blockType: 'label', text: 'Dictionaries'},
                    {opcode: 'dictSet', blockType: 'command', text: 'set [KEY] in dictionary [DICT] to [VALUE]', arguments: {KEY: {type: 'string', defaultValue: 'coins'}, DICT: D, VALUE: {type: 'string', defaultValue: '10'}}},
                    {opcode: 'dictChange', blockType: 'command', text: 'change [KEY] in dictionary [DICT] by [BY]', arguments: {KEY: {type: 'string', defaultValue: 'coins'}, DICT: D, BY: {type: 'number', defaultValue: 1}}},
                    {opcode: 'dictGet', blockType: 'reporter', text: '[KEY] of dictionary [DICT]', arguments: {KEY: {type: 'string', defaultValue: 'coins'}, DICT: D}},
                    {opcode: 'dictHas', blockType: 'Boolean', text: 'dictionary [DICT] has [KEY]?', arguments: {DICT: D, KEY: {type: 'string', defaultValue: 'coins'}}},
                    {opcode: 'dictDelete', blockType: 'command', text: 'delete [KEY] from dictionary [DICT]', arguments: {KEY: {type: 'string', defaultValue: 'coins'}, DICT: D}},
                    {opcode: 'dictKeys', blockType: 'reporter', text: 'keys of dictionary [DICT]', arguments: {DICT: D}},
                    {opcode: 'dictSize', blockType: 'reporter', text: 'size of dictionary [DICT]', arguments: {DICT: D}},
                    {opcode: 'dictClear', blockType: 'command', text: 'clear dictionary [DICT]', arguments: {DICT: D}},
                    {opcode: 'dictToJSON', blockType: 'reporter', text: 'dictionary [DICT] as JSON', arguments: {DICT: D}},
                    {opcode: 'dictFromJSON', blockType: 'command', text: 'load JSON [JSON] into dictionary [DICT]', arguments: {JSON: {type: 'string', defaultValue: '{"coins": 10}'}, DICT: D}},
                    '---',
                    {blockType: 'label', text: 'Lists of objects'},
                    {opcode: 'objAdd', blockType: 'command', text: 'add object [OBJ] to [LIST]', arguments: {OBJ: {type: 'string', defaultValue: '{"name": "slime", "hp": 3}'}, LIST: L}},
                    {opcode: 'objGet', blockType: 'reporter', text: '[FIELD] of item [N] of [LIST]', arguments: {FIELD: {type: 'string', defaultValue: 'hp'}, N: {type: 'number', defaultValue: 1}, LIST: L}},
                    {opcode: 'objSet', blockType: 'command', text: 'set [FIELD] of item [N] of [LIST] to [VALUE]', arguments: {FIELD: {type: 'string', defaultValue: 'hp'}, N: {type: 'number', defaultValue: 1}, LIST: L, VALUE: {type: 'string', defaultValue: '2'}}},
                    {opcode: 'objItem', blockType: 'reporter', text: 'item [N] of [LIST]', arguments: {N: {type: 'number', defaultValue: 1}, LIST: L}},
                    {opcode: 'objFind', blockType: 'reporter', text: 'first item of [LIST] where [FIELD] = [VALUE]', arguments: {LIST: L, FIELD: {type: 'string', defaultValue: 'name'}, VALUE: {type: 'string', defaultValue: 'slime'}}},
                    {opcode: 'objDelete', blockType: 'command', text: 'delete item [N] of [LIST]', arguments: {N: {type: 'number', defaultValue: 1}, LIST: L}},
                    {opcode: 'objLength', blockType: 'reporter', text: 'length of [LIST]', arguments: {LIST: L}},
                    {opcode: 'objSort', blockType: 'command', text: 'sort [LIST] by [FIELD] [ORDER]', arguments: {LIST: L, FIELD: {type: 'string', defaultValue: 'hp'}, ORDER: {type: 'string', menu: 'order', defaultValue: 'ascending'}}},
                    {opcode: 'objClear', blockType: 'command', text: 'clear [LIST]', arguments: {LIST: L}},
                    {opcode: 'objToJSON', blockType: 'reporter', text: '[LIST] as JSON', arguments: {LIST: L}},
                    {opcode: 'objFromJSON', blockType: 'command', text: 'load JSON [JSON] into [LIST]', arguments: {JSON: {type: 'string', defaultValue: '[]'}, LIST: L}},
                    '---',
                    {blockType: 'label', text: 'JSON'},
                    {opcode: 'jsonGet', blockType: 'reporter', text: 'get [PATH] from JSON [JSON]', arguments: {PATH: {type: 'string', defaultValue: 'player.name'}, JSON: {type: 'string', defaultValue: '{"player": {"name": "Mochi"}}'}}},
                    {opcode: 'jsonSet', blockType: 'reporter', text: 'JSON [JSON] with [PATH] set to [VALUE]', arguments: {JSON: {type: 'string', defaultValue: '{}'}, PATH: {type: 'string', defaultValue: 'player.level'}, VALUE: {type: 'string', defaultValue: '2'}}},
                    {opcode: 'jsonLength', blockType: 'reporter', text: 'length of JSON [JSON]', arguments: {JSON: {type: 'string', defaultValue: '[1, 2, 3]'}}},
                    {opcode: 'jsonValid', blockType: 'Boolean', text: 'is [JSON] valid JSON?', arguments: {JSON: {type: 'string', defaultValue: '{}'}}},
                    {opcode: 'listToJSON', blockType: 'reporter', text: 'Scratch list [NAME] as JSON', arguments: {NAME: {type: 'string', defaultValue: 'my list'}}},
                    {opcode: 'listFromJSON', blockType: 'command', text: 'set Scratch list [NAME] to JSON array [JSON]', arguments: {NAME: {type: 'string', defaultValue: 'my list'}, JSON: {type: 'string', defaultValue: '["a", "b"]'}}}
                ],
                menus: {
                    order: {acceptReporters: false, items: ['ascending', 'descending']}
                }
            };
        }

        dictSet ({KEY, DICT, VALUE}) {
            this.dict(DICT).set(String(KEY), parseValue(VALUE));
        }
        dictChange ({KEY, DICT, BY}) {
            const d = this.dict(DICT);
            d.set(String(KEY), (Number(d.get(String(KEY))) || 0) + (Number(BY) || 0));
        }
        dictGet ({KEY, DICT}) {
            return out(this.dict(DICT).get(String(KEY)));
        }
        dictHas ({KEY, DICT}) {
            return this.dict(DICT).has(String(KEY));
        }
        dictDelete ({KEY, DICT}) {
            this.dict(DICT).delete(String(KEY));
        }
        dictKeys ({DICT}) {
            return JSON.stringify(Array.from(this.dict(DICT).keys()));
        }
        dictSize ({DICT}) {
            return this.dict(DICT).size;
        }
        dictClear ({DICT}) {
            this.dict(DICT).clear();
        }
        dictToJSON ({DICT}) {
            const o = {};
            this.dict(DICT).forEach((v, k) => {
                o[k] = v;
            });
            return JSON.stringify(o);
        }
        dictFromJSON ({JSON: text, DICT}) {
            const o = parseJSON(text);
            if (!o || typeof o !== 'object') return;
            const d = this.dict(DICT);
            d.clear();
            Object.keys(o).forEach(k => d.set(k, o[k]));
        }

        item (LIST, N) {
            const list = this.objs(LIST);
            const i = Math.floor(Number(N)) - 1;
            return i >= 0 && i < list.length ? list[i] : null;
        }
        objAdd ({OBJ, LIST}) {
            this.objs(LIST).push(parseValue(OBJ));
        }
        objGet ({FIELD, N, LIST}) {
            const o = this.item(LIST, N);
            return o && typeof o === 'object' ? out(getPath(o, FIELD)) : '';
        }
        objSet ({FIELD, N, LIST, VALUE}) {
            const list = this.objs(LIST);
            const i = Math.floor(Number(N)) - 1;
            if (i >= 0 && i < list.length) list[i] = setPath(list[i], FIELD, parseValue(VALUE));
        }
        objItem ({N, LIST}) {
            return out(this.item(LIST, N));
        }
        objFind ({LIST, FIELD, VALUE}) {
            const i = this.objs(LIST).findIndex(o => o && typeof o === 'object' && String(getPath(o, FIELD)) === String(VALUE));
            return i + 1;
        }
        objDelete ({N, LIST}) {
            const list = this.objs(LIST);
            const i = Math.floor(Number(N)) - 1;
            if (i >= 0 && i < list.length) list.splice(i, 1);
        }
        objLength ({LIST}) {
            return this.objs(LIST).length;
        }
        objSort ({LIST, FIELD, ORDER}) {
            const dir = ORDER === 'descending' ? -1 : 1;
            this.objs(LIST).sort((a, b) => {
                const x = getPath(a, FIELD);
                const y = getPath(b, FIELD);
                const nx = Number(x);
                const ny = Number(y);
                if (!isNaN(nx) && !isNaN(ny)) return (nx - ny) * dir;
                return String(x).localeCompare(String(y)) * dir;
            });
        }
        objClear ({LIST}) {
            this.objs(LIST).length = 0;
        }
        objToJSON ({LIST}) {
            return JSON.stringify(this.objs(LIST));
        }
        objFromJSON ({JSON: text, LIST}) {
            const a = parseJSON(text);
            if (Array.isArray(a)) this.lists.set(String(LIST), a);
        }

        jsonGet ({PATH, JSON: text}) {
            const o = parseJSON(text);
            return o === null ? '' : out(getPath(o, PATH));
        }
        jsonSet ({JSON: text, PATH, VALUE}) {
            return JSON.stringify(setPath(parseJSON(text), PATH, parseValue(VALUE)));
        }
        jsonLength ({JSON: text}) {
            const o = parseJSON(text);
            if (Array.isArray(o)) return o.length;
            return o && typeof o === 'object' ? Object.keys(o).length : 0;
        }
        jsonValid ({JSON: text}) {
            return parseJSON(text) !== null || String(text).trim() === 'null';
        }

        findList (name, util) {
            const find = t => t && t.lookupVariableByNameAndType(String(name), 'list');
            return find(util.target) || find(this.runtime.getTargetForStage());
        }
        listToJSON ({NAME}, util) {
            const list = this.findList(NAME, util);
            return list ? JSON.stringify(list.value) : '[]';
        }
        listFromJSON ({NAME, JSON: text}, util) {
            const list = this.findList(NAME, util);
            const a = parseJSON(text);
            if (!list || !Array.isArray(a)) return;
            list.value = a.map(v => (typeof v === 'object' && v !== null ? JSON.stringify(v) : v));
            list._monitorUpToDate = false;
        }
    }
    return Data;
};

export {EXTENSION_ID, createData};

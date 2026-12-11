/**
 * Write scripts for starter objects and example games in a short form, and turn them into real blocks.
 *
 * A block is `[opcode, args, ...stacks]`. In `args`:
 * - `NAME: 10` or `NAME: 'hi'` fills an input, `NAME: [opcode, args]` puts a reporter in it
 * - `$NAME: 'x'` sets a field (a dropdown that takes no reporters, a variable, a list or a message)
 * - `'@NAME:menu': 'x'` fills an input with one of the extension's own menus
 * `stacks` are the blocks inside it (one list for a loop, two for if / else).
 */
let counter = 0;
const newId = () => `c3d${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Ids are made from the name, so scripts of different sprites mean the same variable. */
const variableId = name => `cozier-var-${name}`;
const messageId = name => `cozier-msg-${name}`;
const listId = name => `cozier-list-${name}`;

const BOOLEAN = new Set(['CONDITION', 'OPERAND', 'OPERAND1', 'OPERAND2']);
const COMPARE = new Set(['operator_equals', 'operator_gt', 'operator_lt']);

const field = (name, value) => {
    // {name, id}: a variable of one sprite only
    if (value && typeof value === 'object') return {name, value: value.name, id: value.id, variableType: value.type || ''};
    if (name === 'VARIABLE') return {name, value, id: variableId(value), variableType: ''};
    if (name === 'LIST') return {name, value, id: listId(value), variableType: 'list'};
    if (name === 'BROADCAST_OPTION') return {name, value, id: messageId(value), variableType: 'broadcast_msg'};
    return {name, value: String(value)};
};

/**
 * Build one script.
 * @param {Array} steps blocks, hat first
 * @param {number} x where it goes in the code area
 * @param {number} y where it goes in the code area
 * @return {Array} blocks as the VM stores them
 */
const script = (steps, x = 40, y = 40) => {
    const blocks = [];
    const shadow = (parent, opcode, name, value) => {
        const id = newId();
        blocks.push({id,
            opcode,
            inputs: {},
            fields: {[name]: field(name, value)},
            next: null,
            parent,
            shadow: true,
            topLevel: false});
        return id;
    };
    const add = ([opcode, args = {}, ...stacks], parent) => {
        const block = {id: newId(), opcode, inputs: {}, fields: {}, next: null, parent, shadow: false, topLevel: false};
        blocks.push(block);
        Object.keys(args).forEach(key => {
            const value = args[key];
            if (key[0] === '$') {
                block.fields[key.slice(1)] = field(key.slice(1), value);
                return;
            }
            if (key[0] === '@') {
                const [name, menu] = key.slice(1).split(':');
                const id = shadow(block.id, menu.includes('_') ? menu : `${opcode.split('_')[0]}_menu_${menu}`,
                    menu.includes('_') ? name : menu, value);
                block.inputs[name] = {name, block: id, shadow: id};
                return;
            }
            if (key === 'BROADCAST_INPUT') {
                const id = shadow(block.id, 'event_broadcast_menu', 'BROADCAST_OPTION', value);
                block.inputs[key] = {name: key, block: id, shadow: id};
                return;
            }
            if (Array.isArray(value)) {
                // The plain value under a reporter comes back when the reporter is pulled out
                const bare = BOOLEAN.has(key) && !COMPARE.has(opcode);
                const under = bare ? null : shadow(block.id, 'text', 'TEXT', '');
                // eslint-disable-next-line no-use-before-define
                block.inputs[key] = {name: key, block: add(value, block.id).id, shadow: under};
                return;
            }
            const id = typeof value === 'number' ? shadow(block.id, 'math_number', 'NUM', value) :
                shadow(block.id, 'text', 'TEXT', value);
            block.inputs[key] = {name: key, block: id, shadow: id};
        });
        stacks.forEach((stack, i) => {
            const name = i ? `SUBSTACK${i + 1}` : 'SUBSTACK';
            // eslint-disable-next-line no-use-before-define
            const first = chain(stack, block.id);
            if (first) block.inputs[name] = {name, block: first.id, shadow: null};
        });
        return block;
    };
    const chain = (list, parent) => {
        let first = null;
        let before = null;
        list.forEach(step => {
            const block = add(step, before ? before.id : parent);
            if (before) before.next = block.id;
            else first = block;
            before = block;
        });
        return first;
    };
    const hat = chain(steps, null);
    Object.assign(hat, {topLevel: true, x, y});
    return blocks;
};

/** Several scripts next to each other: `[x, y, steps]` each. */
const scripts = list => [].concat(...list.map(([x, y, steps]) => script(steps, x, y)));

export {listId, messageId, script, scripts, variableId};

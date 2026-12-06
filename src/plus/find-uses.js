/**
 * Project-wide "Find all uses" for variables, lists, broadcasts, custom blocks, costumes and sounds.
 */

import {vmBlockToText, getCatalog} from './blocks-text';

const KIND_LABELS = {
    variable: 'variable',
    list: 'list',
    broadcast: 'message',
    procedure: 'custom block',
    costume: 'costume',
    sound: 'sound'
};

const isReporterBlock = (block, catalog) => {
    if (!block) return false;
    if (/^(data_variable|data_listcontents|argument_reporter_)/.test(block.opcode)) return true;
    const desc = catalog.get(block.opcode);
    return !!(desc && (desc.shape === 'reporter' || desc.shape === 'boolean'));
};

// Climb from a menu or reporter to the statement block a person actually sees as "the use".
const visibleOwner = (blocks, id, catalog) => {
    let block = blocks[id];
    while (block && block.parent && blocks[block.parent] &&
        (block.shadow || isReporterBlock(block, catalog))) {
        block = blocks[block.parent];
    }
    return block;
};

const topOf = (blocks, id) => {
    let block = blocks[id];
    while (block && block.parent && blocks[block.parent]) block = blocks[block.parent];
    return block;
};

const matchesQuery = (block, query, target) => {
    const {kind, id, name} = query;
    const fields = block.fields || {};
    switch (kind) {
    case 'variable':
        return !!(fields.VARIABLE && fields.VARIABLE.id === id);
    case 'list':
        return !!(fields.LIST && fields.LIST.id === id);
    case 'broadcast':
        return !!(fields.BROADCAST_OPTION && (fields.BROADCAST_OPTION.id === id ||
            fields.BROADCAST_OPTION.value === name));
    case 'procedure':
        return (block.opcode === 'procedures_call' || block.opcode === 'procedures_prototype') &&
            block.mutation && block.mutation.proccode === name;
    case 'costume':
        if (query.targetId && target.id !== query.targetId) return false;
        return !!((fields.COSTUME && fields.COSTUME.value === name) ||
            (fields.BACKDROP && fields.BACKDROP.value === name));
    case 'sound':
        if (query.targetId && target.id !== query.targetId) return false;
        return !!(fields.SOUND_MENU && fields.SOUND_MENU.value === name);
    }
    return false;
};

/**
 * @param {object} vm the VM
 * @param {{kind: string, id?: string, name: string, targetId?: string}} query what to look for
 * @param {string} toolboxXML current toolbox (used to describe results)
 * @returns {Array} results grouped by sprite: [{targetId, targetName, isStage, uses: [{blockId, topId, text, kind}]}]
 */
const findUses = (vm, query, toolboxXML) => {
    const catalog = getCatalog(toolboxXML);
    const groups = [];
    const targets = vm.runtime.targets.filter(t => t.isOriginal);
    // Stage first, then sprites in layer order
    targets.sort((a, b) => (b.isStage ? 1 : 0) - (a.isStage ? 1 : 0));
    for (const target of targets) {
        const blocks = target.blocks._blocks;
        const seen = new Set();
        const uses = [];
        for (const blockId of Object.keys(blocks)) {
            const block = blocks[blockId];
            if (!matchesQuery(block, query, target)) continue;
            let owner = visibleOwner(blocks, blockId, catalog);
            let role = 'use';
            if (block.opcode === 'procedures_prototype' && owner) {
                role = 'definition';
            }
            if (owner && owner.opcode === 'procedures_prototype' && owner.parent) {
                owner = blocks[owner.parent];
                role = 'definition';
            }
            if (!owner || seen.has(owner.id)) continue;
            seen.add(owner.id);
            const top = topOf(blocks, owner.id);
            let text = '';
            try {
                text = vmBlockToText(blocks, owner.id, toolboxXML);
            } catch (e) {
                text = owner.opcode;
            }
            let scriptText = '';
            if (top && top.id !== owner.id) {
                try {
                    scriptText = vmBlockToText(blocks, top.id, toolboxXML);
                } catch (e) {
                    scriptText = '';
                }
            }
            if (/^(event_whenbroadcastreceived)$/.test(owner.opcode) || owner.opcode === 'data_setvariableto' ||
                owner.opcode === 'data_changevariableby') {
                role = owner.opcode === 'event_whenbroadcastreceived' ? 'receives' : 'changes';
            } else if (/^event_broadcast/.test(owner.opcode)) {
                role = 'sends';
            } else if (/^data_(addtolist|deleteoflist|deletealloflist|insertatlist|replaceitemoflist)$/.test(owner.opcode)) {
                role = 'changes';
            }
            uses.push({
                blockId: owner.id,
                topId: top ? top.id : owner.id,
                text,
                scriptText,
                role,
                isOrphan: !!(top && !top.topLevel)
            });
        }
        if (uses.length) {
            groups.push({
                targetId: target.id,
                targetName: target.isStage ? 'Stage' : target.getName(),
                isStage: target.isStage,
                uses
            });
        }
    }
    return groups;
};

/**
 * Everything that can be searched for, for the command palette.
 * @param {object} vm the VM
 * @returns {Array<{kind, id, name, targetId?}>} queries
 */
const listSearchables = vm => {
    const result = [];
    const seenProc = new Set();
    for (const target of vm.runtime.targets) {
        if (!target.isOriginal) continue;
        for (const variable of Object.values(target.variables)) {
            if (variable.type === '') result.push({kind: 'variable', id: variable.id, name: variable.name, local: !target.isStage, owner: target.getName()});
            else if (variable.type === 'list') result.push({kind: 'list', id: variable.id, name: variable.name, local: !target.isStage, owner: target.getName()});
            else if (variable.type === 'broadcast_msg') result.push({kind: 'broadcast', id: variable.id, name: variable.name});
        }
        for (const block of Object.values(target.blocks._blocks)) {
            if (block.opcode === 'procedures_prototype' && block.mutation) {
                const key = `${target.id}:${block.mutation.proccode}`;
                if (seenProc.has(key)) continue;
                seenProc.add(key);
                result.push({kind: 'procedure', name: block.mutation.proccode, owner: target.getName()});
            }
        }
    }
    return result;
};

/**
 * Work out what a right-clicked block refers to.
 * @param {object} block a scratch-blocks block
 * @param {object} vm the VM
 * @returns {Array<{kind, id, name, targetId?}>} possible queries
 */
const queriesForBlock = (block, vm) => {
    const queries = [];
    const seen = new Set();
    const add = q => {
        const key = `${q.kind}:${q.id || q.name}`;
        if (seen.has(key)) return;
        seen.add(key);
        queries.push(q);
    };
    const visit = b => {
        if (!b) return;
        if (b.type === 'procedures_call' || b.type === 'procedures_prototype') {
            if (b.getProcCode) add({kind: 'procedure', name: b.getProcCode()});
        }
        if (b.type === 'procedures_definition') {
            const proto = b.getInput('custom_block') && b.getInput('custom_block').connection.targetBlock();
            if (proto && proto.getProcCode) add({kind: 'procedure', name: proto.getProcCode()});
        }
        for (const input of b.inputList) {
            for (const field of input.fieldRow) {
                const name = field.name;
                if (!name) continue;
                if (name === 'VARIABLE' || name === 'LIST' || name === 'BROADCAST_OPTION') {
                    const variable = field.getVariable ? field.getVariable() : null;
                    const varId = variable ? variable.getId() : field.getValue();
                    const varName = variable ? variable.name : field.getText();
                    let kind = 'variable';
                    if (name === 'LIST') kind = 'list';
                    if (name === 'BROADCAST_OPTION') kind = 'broadcast';
                    add({kind, id: varId, name: varName});
                } else if (name === 'COSTUME' || name === 'BACKDROP') {
                    const editingTarget = vm.editingTarget;
                    const targetId = name === 'BACKDROP' ? vm.runtime.getTargetForStage().id :
                        (editingTarget && editingTarget.id);
                    add({kind: 'costume', name: field.getValue(), targetId});
                } else if (name === 'SOUND_MENU') {
                    add({kind: 'sound', name: field.getValue(), targetId: vm.editingTarget && vm.editingTarget.id});
                }
            }
            // Only look inside shadow inputs (menus), not nested reporters
            const child = input.connection && input.connection.targetBlock();
            if (child && child.isShadow()) visit(child);
        }
    };
    visit(block);
    return queries;
};

const describeQuery = q => {
    const name = q.kind === 'procedure' ?
        String(q.name).replace(/%[sn]/g, '()')
            .replace(/%b/g, '<>') :
        q.name;
    return `${KIND_LABELS[q.kind] || q.kind} "${name}"`;
};

export {
    findUses,
    listSearchables,
    queriesForBlock,
    describeQuery,
    KIND_LABELS
};

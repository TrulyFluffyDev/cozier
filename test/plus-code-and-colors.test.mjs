import assert from 'node:assert/strict';
import test from 'node:test';

import {listId, script, variableId} from '../src/plus/space3d/code.js';
import {fromTriangles} from '../src/plus/space3d/poly.js';

test('scripts can use lists and a sprite\'s own variables', () => {
    const own = {name: 'health', id: variableId('Guard: health')};
    const blocks = script([
        ['event_whenflagclicked'],
        ['data_addtolist', {ITEM: 'Scrap', $LIST: 'Backpack'}],
        ['data_setvariableto', {$VARIABLE: own, VALUE: 60}],
        ['data_setvariableto', {$VARIABLE: 'Coins', VALUE: 300}]
    ]);
    const list = blocks.find(b => b.opcode === 'data_addtolist').fields.LIST;
    assert.deepEqual(list, {name: 'LIST', value: 'Backpack', id: listId('Backpack'), variableType: 'list'});
    const [mine, global] = blocks.filter(b => b.opcode === 'data_setvariableto').map(b => b.fields.VARIABLE);
    assert.equal(mine.value, 'health');
    assert.equal(mine.id, variableId('Guard: health'));
    assert.equal(global.id, variableId('Coins'));
});

test('a mesh made from triangles keeps a color for each face', () => {
    // Two triangles of one square, then a third apart
    const corners = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 5, 5, 5, 6, 5, 5, 6, 6, 5];
    const mesh = fromTriangles(corners, ['#ff0000', '#ff0000', '#00ff00']);
    assert.equal(mesh.f.length, 3);
    assert.deepEqual(mesh.c, ['#ff0000', '#ff0000', '#00ff00']);
    assert.equal(fromTriangles(corners).c, undefined);
});

import assert from 'node:assert/strict';
import test from 'node:test';

import {anchorOf, installAnchors, offsetOf, setAnchor, sideOf} from '../src/plus/anchors.js';

// Just enough of a VM: stage size, events, a script that may be running
const events = {};
const runtime = {
    stageWidth: 480,
    stageHeight: 360,
    targets: [],
    extensionStorage: {},
    sequencer: {activeThread: null},
    on: (name, fn) => {
        events[name] = fn;
    },
    emitProjectChanged: () => {},
    requestRedraw: () => {}
};
const vm = {
    runtime,
    attachRenderer: () => {},
    toJSON: () => '{}',
    addSprite: () => Promise.resolve(),
    duplicateSprite: () => Promise.resolve(),
    renameSprite: () => {},
    deleteSprite: () => {}
};
const resize = (width, height, fromScript) => {
    runtime.sequencer.activeThread = fromScript ? {} : null;
    runtime.stageWidth = width;
    runtime.stageHeight = height;
    events.STAGE_SIZE_CHANGED(width, height);
    runtime.sequencer.activeThread = null;
};
const sprite = {sprite: {name: 'Score'}, isOriginal: true};

test('anchors push a sprite toward its edge by half the extra screen size', () => {
    installAnchors(vm, {});
    assert.deepEqual(sideOf('top left'), [-1, 1]);
    assert.deepEqual(sideOf('bottom'), [0, -1]);
    setAnchor(sprite, 'top right');
    assert.equal(anchorOf(sprite), 'top right');
    assert.equal(offsetOf(sprite), null);
    // A script makes the screen wider and taller: drawn 160 further right and 20 higher
    resize(800, 400, true);
    assert.deepEqual(offsetOf(sprite), [160, 20]);
    // Clones share the anchor of their sprite
    assert.deepEqual(offsetOf({sprite: sprite.sprite, isOriginal: false}), [160, 20]);
    // Changing the size in the editor, while stopped, works the same, and so does any size after that
    resize(800, 400, false);
    assert.deepEqual(offsetOf(sprite), [160, 20]);
    resize(320, 360, false);
    assert.deepEqual(offsetOf(sprite), [-80, 0]);
    resize(1280, 720, true);
    assert.deepEqual(offsetOf(sprite), [400, 180]);
    // 3D objects and HUD pieces with their own pin don't use anchors
    assert.equal(offsetOf(Object.assign({cozier3d: {}}, sprite)), null);
    setAnchor(sprite, 'center');
    assert.equal(anchorOf(sprite), 'center');
    // Nothing anchored: the size is just the project's size again, and the next anchor starts from it
    resize(640, 480, false);
    setAnchor(sprite, 'left');
    assert.equal(offsetOf(sprite), null);
    resize(480, 480, true);
    assert.deepEqual(offsetOf(sprite), [80, 0]);
});

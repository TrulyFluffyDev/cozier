import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import {islandsOf, setNameOf} from '../src/plus/space3d/model.js';
import {giveRoles} from '../src/plus/space3d/bones.js';
import {boneKey} from '../src/plus/space3d/import-model.js';
import {EASINGS} from '../src/plus/space3d/rig.js';

const triangles = points => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
    return g;
};

test('loose parts are the triangles that touch, even where their points are copies', () => {
    // Two triangles sharing an edge through copied points, and one apart
    const g = triangles([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [5, 5, 5], [6, 5, 5], [5, 6, 5]]);
    const islands = islandsOf(g, 1e-6);
    assert.equal(islands.length, 2);
    assert.deepEqual(islands.map(i => i.length), [2, 1]); // the biggest first
});

test('a flat speck joins the biggest part instead of being a part of its own', () => {
    const g = triangles([[0, 0, 0], [1, 0, 0], [0, 1, 0], [9, 9, 9], [9, 9, 9], [9, 9, 9]]);
    assert.equal(islandsOf(g, 1e-6).length, 1);
});

test('numbered meshes make an expression set by their name', () => {
    assert.equal(setNameOf('Mouth_03_Victory'), 'Mouth');
    assert.equal(setNameOf('Eye 02#2'), 'Eye');
    assert.equal(setNameOf('Cookie0045_Cocoa_Model'), null);
    assert.equal(setNameOf('Body'), null);
});

test('bones from other programs get the right roles, and props get none', () => {
    const bone = (name, x) => ({name, joint: {x, y: 0, z: 0}});
    const roles = Object.fromEntries(giveRoles([bone('Armature', 0), bone('Ref Bip001 Head', 0), bone('b  L Hand', -10),
        bone('Point Weapon', 5), bone('mixamorig:RightForeArm', 10)]).map(b => [b.name, b.role]));
    assert.deepEqual(roles, {'Armature': '', 'Ref Bip001 Head': 'head', 'b  L Hand': 'handL', 'Point Weapon': '',
        'mixamorig:RightForeArm': 'foreR'});
});

test('animations find their bones by name whatever program named them', () => {
    assert.equal(boneKey('mixamorig:LeftArm'), boneKey('Ref Bip001 L UpperArm'));
    assert.equal(boneKey('mixamorigRightUpLeg'), boneKey('b  R Thigh'));
    assert.equal(boneKey('Hand_L'), boneKey('LeftHand'));
    assert.notEqual(boneKey('Leg'), boneKey('Eg'));
    assert.equal(boneKey('Ref Bip001 Head'), boneKey('b  Head'));
    assert.notEqual(boneKey('LeftArm'), boneKey('RightArm'));
});

test('the snappy easings start and end where they should', () => {
    ['snap', 'windup', 'wobble'].forEach(name => {
        assert.ok(Math.abs(EASINGS[name](0)) < 1e-6, name);
        assert.ok(Math.abs(EASINGS[name](1) - 1) < 1e-3, name);
    });
    assert.ok(EASINGS.windup(0.2) < 0, 'pulls back first');
    assert.ok(EASINGS.snap(0.3) > 0.85, 'gets there fast');
});

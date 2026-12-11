import assert from 'node:assert/strict';
import test from 'node:test';

import {chooseSet, describePicture, findFile, makeSets} from '../src/plus/space3d/match-textures.js';

const PICTURE = /\.(png|jpe?g|tga)$/i;

test('what a picture is for comes from its name', () => {
    const role = name => describePicture(name).role;
    assert.equal(role('Robot_BaseColor.png'), 'base');
    assert.equal(role('robot_base_color_2k.jpg'), 'base');
    assert.equal(role('tex/Wall-Albedo.png'), 'base');
    assert.equal(role('bricks_nor_gl_1k.png'), 'normal');
    assert.equal(role('Bricks_NormalDX.png'), 'normaldx');
    assert.equal(role('T_Wall_N.png'), 'normal');
    assert.equal(role('Rock_Roughness.png'), 'rough');
    assert.equal(role('rock_metallicRoughness.png'), 'mr');
    assert.equal(role('crate_AO.png'), 'ao');
    assert.equal(role('crate_arm_4k.png'), 'orm');
    assert.equal(role('robotdiffuse.png'), 'base');
    assert.equal(role('crate_height.png'), 'none');
    assert.deepEqual(describePicture('wood.png'), {role: 'base', set: ['wood'], plain: true});
});

test('pictures of one material form a set, and the set is found by name', () => {
    const sets = makeSets(['t/Wall_BaseColor.png', 't/Wall_Normal.png', 't/Floor_BaseColor.png', 'preview.png']);
    assert.equal(sets.length, 2);
    assert.deepEqual(chooseSet(sets, ['Wall', 'Cube', 'house']).maps, {base: 't/Wall_BaseColor.png', normal: 't/Wall_Normal.png'});
    assert.equal(chooseSet(sets, ['M_Floor', 'Cube', 'house']).maps.base, 't/Floor_BaseColor.png');
    assert.equal(chooseSet(sets, ['Glass', 'Cube', 'house']), null);
    // Only one set: there's no doubt
    assert.equal(chooseSet(makeSets(['a_BaseColor.png']), ['Anything']).maps.base, 'a_BaseColor.png');
});

test('files are found the way models name them', () => {
    const paths = ['Car/source/car.fbx', 'Car/textures/body.png', 'Car/old/body.png', 'Car/textures/wheel 1.jpg'];
    const find = url => findFile(paths, url, 'Car/source/car.fbx', PICTURE);
    assert.equal(find('../textures/body.png'), 'Car/textures/body.png');
    assert.equal(find('C:\\Users\\someone\\textures\\Body.PNG'), 'Car/textures/body.png');
    assert.equal(find('textures/wheel%201.jpg'), 'Car/textures/wheel 1.jpg');
    assert.equal(find('wheel 1.psd'), 'Car/textures/wheel 1.jpg');
    assert.equal(find('seat.png'), null);
});

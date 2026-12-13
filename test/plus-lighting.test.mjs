import assert from 'node:assert/strict';
import test from 'node:test';

import {
    LIGHTING_DEFAULTS, LOOKS, getSolo, kelvinToHex, lightColor, lookPatch, normalizeLight, normalizeLighting, setSolo
} from '../src/plus/space3d/lighting.js';

test('kelvin goes from warm to cool', () => {
    const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const [r1, , b1] = rgb(kelvinToHex(2000));
    const [r2, , b2] = rgb(kelvinToHex(10000));
    assert.ok(r1 > b1, 'candle light is orange');
    assert.ok(b2 > r2, 'cloudy sky light is blue');
    assert.match(kelvinToHex(6500), /^#[0-9a-f]{6}$/);
});

test('a light uses its temperature when it has one', () => {
    assert.equal(lightColor(normalizeLight({color: '#ff0000'})), '#ff0000');
    assert.equal(lightColor(normalizeLight({color: '#ff0000', kelvin: 3000})), kelvinToHex(3000));
});

test('broken lighting settings are cleaned up', () => {
    const g = normalizeLighting({exposure: 'lots', tone: 'nope', sky: 'atmosphere', lights: [{kind: 'laser'}, null, 5]});
    assert.equal(g.exposure, LIGHTING_DEFAULTS.exposure);
    assert.equal(g.tone, LIGHTING_DEFAULTS.tone);
    assert.equal(g.sky, 'atmosphere');
    assert.equal(g.lights.length, 1);
    assert.equal(g.lights[0].kind, 'point');
    assert.ok(g.lights[0].id);
    assert.deepEqual(normalizeLighting(null).lights, []);
});

test('looks keep your lights and colors you set', () => {
    const world = {sky: '#123456', lighting: normalizeLighting({lights: [{name: 'Lamp'}]})};
    Object.keys(LOOKS).forEach(id => {
        const patch = lookPatch(id, world);
        assert.equal(patch.lighting.lights.length, 1, id);
        assert.equal(patch.lighting.lights[0].name, 'Lamp');
    });
    assert.equal(lookPatch('missing', world), null);
});

test('solo turns on and off', () => {
    setSolo('sun');
    assert.equal(getSolo(), 'sun');
    setSolo('sun');
    assert.equal(getSolo(), null);
});

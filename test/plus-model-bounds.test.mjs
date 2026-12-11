import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import {boxOfParts} from '../src/plus/space3d/model.js';

// A model that bends with bones is measured where it's drawn, also right after it's built and moved, before any
// frame is drawn (that measure places the floor in the Model tab and the object in the world)
test('a model that bends is measured where it is drawn', () => {
    const geometry = new THREE.BoxGeometry(10, 100, 10);
    const n = geometry.attributes.position.count;
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0), 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({length: n * 4}, (_, i) => (i % 4 ? 0 : 1)), 4));
    const bone = new THREE.Bone();
    const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
    const inner = new THREE.Group();
    inner.add(bone, mesh);
    inner.position.set(0, 300, 0);
    inner.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton([bone]));

    const parts = new THREE.Group();
    parts.add(inner);
    inner.position.set(0, 0, 0); // moved after it was bound, like a part placed in the model
    const box = boxOfParts(parts);
    assert.ok(Math.abs(box.min.y + 50) < 0.01, `bottom ${box.min.y}`);
    assert.ok(Math.abs(box.max.y - 50) < 0.01, `top ${box.max.y}`);
});

/**
 * Scratch's graphic effects on things in the 3D world: ghost, color and brightness.
 */

const HUE = `
uniform vec3 cozierFx;
vec3 cozierTint(vec3 c) {
    float a = cozierFx.x * 6.2831853;
    vec3 k = vec3(0.57735);
    c = c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cos(a));
    return cozierFx.y > 0.0 ? mix(c, vec3(1.0), cozierFx.y) : max(c, 0.0) * (1.0 + cozierFx.y);
}
`;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** A short text that says which effects are on; empty without any. */
const effectsKey = target => {
    const {ghost, color, brightness} = target.effects;
    return ghost || color || brightness ? `${ghost},${color},${brightness}` : '';
};

const withEffects = material => {
    const copy = material.clone();
    const fx = {value: [0, 0, 0]};
    copy.userData = Object.assign({}, material.userData, {fx});
    copy.onBeforeCompile = shader => {
        shader.uniforms.cozierFx = fx;
        shader.fragmentShader = shader.fragmentShader.replace('void main() {', `${HUE}\nvoid main() {`)
            .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = cozierTint(diffuseColor.rgb);');
    };
    copy.customProgramCacheKey = () => 'cozier-effects';
    return copy;
};

/** Take the effects off again (also before throwing a mesh away: its own materials come back). */
const clearEffects = obj => obj.traverse(m => {
    if (!m.userData.noFx) return;
    [].concat(m.material).forEach(x => x.dispose());
    m.material = m.userData.noFx;
    delete m.userData.noFx;
});

const applyEffects = (obj, target) => {
    if (!effectsKey(target)) {
        clearEffects(obj);
        return;
    }
    const {ghost, color, brightness} = target.effects;
    const left = 1 - (clamp(ghost, 0, 100) / 100);
    obj.traverse(m => {
        if (!m.isMesh) return;
        if (!m.userData.noFx) {
            m.userData.noFx = m.material;
            m.material = Array.isArray(m.material) ? m.material.map(withEffects) : withEffects(m.material);
        }
        const plain = [].concat(m.userData.noFx);
        [].concat(m.material).forEach((x, i) => {
            x.userData.fx.value = [color / 200, clamp(brightness, -100, 100) / 100, 0];
            x.opacity = plain[i].opacity * left;
            x.alphaTest = plain[i].alphaTest * left;
            const see = plain[i].transparent || left < 1;
            if (x.transparent !== see) {
                x.transparent = see;
                x.needsUpdate = true;
            }
        });
    });
};

export {applyEffects, clearEffects, effectsKey};

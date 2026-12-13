/**
 * How the camera turns light into a picture, like a game engine's post-processing: tone mapping and exposure,
 * bloom (bright things glow), ambient occlusion (soft shadows in corners and creases) and color grading
 * (saturation, contrast, warmth, vignette). Settings come from the lighting (lighting.js). With every effect off it
 * draws straight to the screen, so it costs nothing.
 */
import * as THREE from 'three';
import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/examples/jsm/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {GTAOPass} from 'three/examples/jsm/postprocessing/GTAOPass.js';
import {OutputPass} from 'three/examples/jsm/postprocessing/OutputPass.js';
import {ShaderPass} from 'three/examples/jsm/postprocessing/ShaderPass.js';

const TONES = {
    aces: THREE.ACESFilmicToneMapping,
    agx: THREE.AgXToneMapping,
    neutral: THREE.NeutralToneMapping,
    cineon: THREE.CineonToneMapping,
    none: THREE.NoToneMapping
};

/** Tone mapping and exposure: also used by views without effects (the Scene view). */
const applyTone = (renderer, g) => {
    renderer.toneMapping = TONES[g.tone] === undefined ? THREE.ACESFilmicToneMapping : TONES[g.tone];
    renderer.toneMappingExposure = 1.05 * g.exposure / 100;
};

const GRADE = {
    uniforms: {
        tDiffuse: {value: null},
        saturation: {value: 1},
        contrast: {value: 1},
        warmth: {value: 0},
        vignette: {value: 0}
    },
    vertexShader: `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
    fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float saturation;
        uniform float contrast;
        uniform float warmth;
        uniform float vignette;
        varying vec2 vUv;
        void main() {
            vec4 c = texture2D(tDiffuse, vUv);
            vec3 col = c.rgb;
            float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
            col = mix(vec3(l), col, saturation);
            col = (col - 0.5) * contrast + 0.5;
            col += vec3(0.06, 0.012, -0.06) * warmth;
            float d = distance(vUv, vec2(0.5));
            col *= mix(1.0, smoothstep(0.85, 0.2, d), vignette);
            gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
        }`
};

const graded = g => g.saturation !== 100 || g.contrast !== 100 || g.warmth !== 0 || g.vignette !== 0;

class Post {
    constructor (renderer, scene, camera) {
        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        this.composer = null;
        this.key = '';
        this.size = new THREE.Vector2();
    }

    build (bloom, ao, grade) {
        this.dispose();
        const r = this.renderer;
        r.getSize(this.size);
        const composer = new EffectComposer(r, new THREE.WebGLRenderTarget(1, 1, {type: THREE.HalfFloatType}));
        composer.setPixelRatio(r.getPixelRatio());
        composer.setSize(this.size.x, this.size.y);
        composer.addPass(new RenderPass(this.scene, this.camera));
        if (ao) {
            this.ao = new GTAOPass(this.scene, this.camera, this.size.x, this.size.y);
            this.ao.updateGtaoMaterial({radius: 45, distanceExponent: 1.5, thickness: 40, scale: 1, samples: 12});
            composer.addPass(this.ao);
        }
        if (bloom) {
            this.bloom = new UnrealBloomPass(new THREE.Vector2(this.size.x, this.size.y), 1, 0.4, 0.85);
            composer.addPass(this.bloom);
        }
        composer.addPass(new OutputPass());
        if (grade) {
            this.grade = new ShaderPass(GRADE);
            composer.addPass(this.grade);
        }
        this.composer = composer;
    }

    /**
     * Draw a frame.
     * @param {object} g the lighting settings
     */
    render (g) {
        applyTone(this.renderer, g);
        const bloom = g.bloom > 0;
        const ao = g.ao > 0;
        const grade = graded(g);
        if (!bloom && !ao && !grade) {
            if (this.composer) this.dispose();
            this.renderer.render(this.scene, this.camera);
            return;
        }
        const key = `${bloom}|${ao}|${grade}`;
        if (key !== this.key || !this.composer) {
            this.key = key;
            this.build(bloom, ao, grade);
        }
        const now = this.renderer.getSize(new THREE.Vector2());
        if (!now.equals(this.size)) {
            this.size.copy(now);
            this.composer.setPixelRatio(this.renderer.getPixelRatio());
            this.composer.setSize(now.x, now.y);
        }
        if (this.bloom) {
            this.bloom.strength = g.bloom / 100 * 1.6;
            this.bloom.radius = g.bloomRadius / 100;
            this.bloom.threshold = g.bloomThreshold / 100;
        }
        if (this.ao) this.ao.blendIntensity = Math.min(1, g.ao / 100);
        if (this.grade) {
            const u = this.grade.uniforms;
            u.saturation.value = g.saturation / 100;
            u.contrast.value = g.contrast / 100;
            u.warmth.value = g.warmth / 100;
            u.vignette.value = g.vignette / 100;
        }
        this.composer.render();
    }

    dispose () {
        if (this.composer) {
            this.composer.passes.forEach(p => p.dispose && p.dispose());
            this.composer.renderTarget1.dispose();
            this.composer.renderTarget2.dispose();
        }
        this.composer = null;
        this.bloom = null;
        this.ao = null;
        this.grade = null;
    }
}

export {Post, applyTone};

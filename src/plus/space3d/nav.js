/**
 * Moving the camera in the 3D views, the way Blender does it: the middle mouse button turns, with Shift it
 * pans and with Ctrl it zooms; Alt + left drag turns too. Without a middle button: drag an empty place, drag
 * with the right button to pan, or use the ball and the buttons in the corner. Whether the left button turns is a
 * setting (camera-preset.js).
 */
import * as THREE from 'three';

import {leftTurns} from './camera-preset';

const BALL = 76;
const AXES = [['x', '#f0506a', [1, 0, 0]], ['y', '#79c31a', [0, 1, 0]], ['z', '#3f8df0', [0, 0, 1]]];
const ICONS = {
    zoom: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9z M10.3 10.3L14 14 M5 7h4 M7 5v4',
    pan: 'M8 1.5v13 M1.5 8h13 M8 1.5L6.3 3.2 M8 1.5l1.7 1.7 M8 14.5l-1.7-1.7 M8 14.5l1.7-1.7 M1.5 8l1.7-1.7 ' +
        'M1.5 8l1.7 1.7 M14.5 8l-1.7-1.7 M14.5 8l-1.7 1.7',
    frame: 'M2.5 5.5v-3h3 M10.5 2.5h3v3 M13.5 10.5v3h-3 M5.5 13.5h-3v-3 M8 6a2 2 0 1 0 0 4 2 2 0 1 0 0-4z',
    grid: 'M2 3.5h12 M1 8h14 M2 12.5h12 M4.5 2v12 M8 2v12 M11.5 2v12'
};
const TITLES = {zoom: 'Zoom: drag up or down (or use the wheel)',
    pan: 'Move the camera: drag (or Shift + middle mouse)',
    frame: 'Frame what is picked (.)',
    grid: 'Perspective on / off (Num 5)'};

// Where the camera stands for each view. Objects look along -z, so that's the side their face is on.
const VIEWS = {top: [0, 1, -0.0001],
    bottom: [0, -1, -0.0001],
    front: [0, 0, -1],
    back: [0, 0, 1],
    right: [1, 0, 0],
    left: [-1, 0, 0]};

class Nav {
    /**
     * @param {HTMLElement} container the view
     * @param {THREE.Camera} camera its camera
     * @param {OrbitControls} orbit its controls
     * @param {object} on `view(name)` a ball was clicked, `frame()`, `flat()` the buttons, `moved()` redraw
     */
    constructor (container, camera, orbit, on) {
        this.camera = camera;
        this.orbit = orbit;
        this.on = on;
        orbit.mouseButtons = {LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN};
        this.container = container;
        // First in line: decides what the button means before the controls see it
        this.onDown = e => {
            orbit.mouseButtons.LEFT = leftTurns() || e.altKey ? THREE.MOUSE.ROTATE : null;
            if (e.button === 1) {
                e.preventDefault(); // no auto-scroll
                orbit.mouseButtons.MIDDLE = e.ctrlKey || e.metaKey ? THREE.MOUSE.DOLLY : THREE.MOUSE.ROTATE;
            }
        };
        container.addEventListener('pointerdown', this.onDown, true);
        this.onMouseDown = e => e.button === 1 && e.preventDefault();
        container.addEventListener('mousedown', this.onMouseDown);

        this.box = document.createElement('div');
        this.box.style.cssText = `position:absolute;top:8px;right:8px;width:${BALL}px;display:flex;flex-direction:column;` +
            'align-items:flex-end;gap:4px;user-select:none;z-index:2';
        container.appendChild(this.box);
        this.ball = document.createElement('canvas');
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        this.ratio = ratio;
        this.ball.width = BALL * ratio;
        this.ball.height = BALL * ratio;
        this.ball.style.cssText = `width:${BALL}px;height:${BALL}px;cursor:grab;touch-action:none;border-radius:50%`;
        this.ball.title = 'Drag to turn the view. Click a letter to look from that side.';
        this.box.appendChild(this.ball);
        this.drag(this.ball, (dx, dy) => this.turn(dx, dy), e => this.clickBall(e));
        this.ball.addEventListener('pointerenter', () => {
            this.hot = true;
            this.draw();
        });
        this.ball.addEventListener('pointerleave', () => {
            this.hot = false;
            this.draw();
        });
        this.button('zoom', (dx, dy) => this.zoom(Math.exp((dy - dx) * 0.008)));
        this.button('pan', (dx, dy) => this.pan(dx, dy));
        this.button('frame', null, () => on.frame());
        if (on.flat) this.button('grid', null, () => on.flat());
        this.spots = [];
        this.last = '';
        this.draw();
    }

    button (kind, move, click) {
        const b = document.createElement('button');
        b.title = TITLES[kind];
        b.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"
            stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[kind]}"/></svg>`;
        b.style.cssText = 'display:flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;' +
            `border:0;border-radius:50%;background:rgba(20,24,32,.62);color:#dfe6f2;cursor:${move ? 'grab' : 'pointer'};` +
            'touch-action:none';
        this.box.appendChild(b);
        this.drag(b, move || (() => {}), click || (() => {}));
    }

    /** Dragging on one of our own controls. */
    drag (el, move, click) {
        el.addEventListener('pointerdown', e => {
            if (e.button > 1) return;
            e.stopPropagation();
            e.preventDefault();
            el.setPointerCapture(e.pointerId);
            let [x, y, far] = [e.clientX, e.clientY, 0];
            const go = m => {
                const [dx, dy] = [m.clientX - x, m.clientY - y];
                far += Math.abs(dx) + Math.abs(dy);
                [x, y] = [m.clientX, m.clientY];
                if (far > 3) move(dx, dy);
            };
            const end = u => {
                el.removeEventListener('pointermove', go);
                el.removeEventListener('pointerup', end);
                el.removeEventListener('pointercancel', end);
                if (far <= 3 && u.type === 'pointerup') click(u);
            };
            el.addEventListener('pointermove', go);
            el.addEventListener('pointerup', end);
            el.addEventListener('pointercancel', end);
        });
    }

    turn (dx, dy) {
        const t = this.orbit.target;
        const s = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(t));
        s.theta -= dx * 0.012;
        s.phi = Math.max(0.001, Math.min(this.orbit.maxPolarAngle - 0.001, s.phi - (dy * 0.012)));
        this.camera.position.setFromSpherical(s).add(t);
        this.moved();
    }

    pan (dx, dy) {
        const t = this.orbit.target;
        const d = this.camera.position.distanceTo(t);
        const k = 2 * d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / (this.container.clientHeight || 1);
        const by = new THREE.Vector3(-dx * k, dy * k, 0).applyQuaternion(this.camera.quaternion);
        t.add(by);
        this.camera.position.add(by);
        this.moved();
    }

    zoom (k) {
        const t = this.orbit.target;
        const way = this.camera.position.clone().sub(t);
        way.setLength(Math.max(5, Math.min(1e6, way.length() * k)));
        this.camera.position.copy(t).add(way);
        this.moved();
    }

    moved () {
        this.orbit.update();
        this.on.moved();
    }

    clickBall (e) {
        const r = this.ball.getBoundingClientRect();
        const [x, y] = [e.clientX - r.left, e.clientY - r.top];
        const hit = this.spots.slice().reverse()
            .find(s => Math.hypot(s.x - x, s.y - y) < 10);
        if (hit) this.on.view(hit.view);
    }

    /** The ball with the axes, as the camera sees them. */
    draw () {
        const q = this.camera.quaternion;
        const key = `${q.x.toFixed(3)}|${q.y.toFixed(3)}|${q.z.toFixed(3)}|${q.w.toFixed(3)}|${this.hot}`;
        if (key === this.last) return;
        this.last = key;
        const ctx = this.ball.getContext('2d');
        ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        ctx.clearRect(0, 0, BALL, BALL);
        const mid = BALL / 2;
        if (this.hot) {
            ctx.fillStyle = 'rgba(255,255,255,.1)';
            ctx.beginPath();
            ctx.arc(mid, mid, mid, 0, Math.PI * 2);
            ctx.fill();
        }
        const back = q.clone().invert();
        const views = {x: ['right', 'left'], y: ['top', 'bottom'], z: ['back', 'front']};
        this.spots = [];
        AXES.forEach(([name, color, way]) => [1, -1].forEach((side, i) => {
            const p = new THREE.Vector3(...way).multiplyScalar(side)
                .applyQuaternion(back);
            this.spots.push({x: mid + (p.x * 27), y: mid - (p.y * 27), z: p.z, name, color, front: side > 0, view: views[name][i]});
        }));
        this.spots.sort((a, b) => a.z - b.z);
        this.spots.forEach(s => {
            ctx.globalAlpha = 0.65 + (s.z * 0.35);
            ctx.strokeStyle = s.color;
            ctx.fillStyle = s.color;
            ctx.lineWidth = 2;
            if (s.front) {
                ctx.beginPath();
                ctx.moveTo(mid, mid);
                ctx.lineTo(s.x, s.y);
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(s.x, s.y, 8, 0, Math.PI * 2);
            if (s.front) {
                ctx.fill();
                ctx.fillStyle = '#10141c';
                ctx.font = 'bold 10px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(s.name.toUpperCase(), s.x, s.y + 0.5);
            } else {
                ctx.fillStyle = '#1b1f27';
                ctx.fill();
                ctx.stroke();
            }
        });
        ctx.globalAlpha = 1;
    }

    dispose () {
        this.container.removeEventListener('pointerdown', this.onDown, true);
        this.container.removeEventListener('mousedown', this.onMouseDown);
        this.box.remove();
    }
}

export {VIEWS};
export default Nav;

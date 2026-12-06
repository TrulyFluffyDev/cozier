/**
 * "Physics" extension: box and circle colliders, bodies with gravity, friction and bounce,
 * collision layers, collision events and raycasts. Simple, predictable platformer-style physics.
 */

const EXTENSION_ID = 'cozierPhysics';

const ICON = `data:image/svg+xml;base64,${btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
    '<circle cx="20" cy="20" r="20" fill="#d9823b"/>' +
    '<rect x="5" y="29" width="30" height="5" rx="2" fill="#fff"/>' +
    '<circle cx="15" cy="17" r="7" fill="#fff"/>' +
    '<rect x="23" y="15" width="10" height="10" rx="2" fill="#fff" opacity=".75"/>' +
    '<path d="M15 5v4M11 6l1.5 3.5M19 6l-1.5 3.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>'
)}`;

const createPhysics = () => {
    class Physics {
        constructor (runtime) {
            this.runtime = runtime;
            this.bodies = new Map(); // target -> body
            this.gravity = {x: 0, y: -0.8};
            this.lastRay = {hit: '', distance: 0, x: 0, y: 0};
            runtime.on('BEFORE_EXECUTE', () => this.step());
            runtime.on('PROJECT_STOP_ALL', () => this.bodies.clear());
            runtime.on('targetWasRemoved', t => this.bodies.delete(t));
        }

        getInfo () {
            return {
                id: EXTENSION_ID,
                name: 'Physics',
                color1: '#d9823b',
                color2: '#c47433',
                color3: '#ab642b',
                menuIconURI: ICON,
                blockIconURI: ICON,
                blocks: [
                    {blockType: 'label', text: 'Bodies'},
                    {opcode: 'makeBody', blockType: 'command', text: 'make me a [KIND] body with a [SHAPE] collider', arguments: {KIND: {type: 'string', menu: 'kind', defaultValue: 'moving'}, SHAPE: {type: 'string', menu: 'shape', defaultValue: 'box'}}},
                    {opcode: 'setBox', blockType: 'command', text: 'set collider to box width [W] height [H]', arguments: {W: {type: 'number', defaultValue: 40}, H: {type: 'number', defaultValue: 60}}},
                    {opcode: 'setCircle', blockType: 'command', text: 'set collider to circle radius [R]', arguments: {R: {type: 'number', defaultValue: 20}}},
                    {opcode: 'removeBody', blockType: 'command', text: 'remove my body'},
                    {opcode: 'setGravity', blockType: 'command', text: 'set gravity to x: [X] y: [Y]', arguments: {X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: -0.8}}},
                    {opcode: 'setVelocity', blockType: 'command', text: 'set velocity to x: [X] y: [Y]', arguments: {X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: 10}}},
                    {opcode: 'changeVelocity', blockType: 'command', text: 'change velocity by x: [X] y: [Y]', arguments: {X: {type: 'number', defaultValue: 1}, Y: {type: 'number', defaultValue: 0}}},
                    {opcode: 'setProp', blockType: 'command', text: 'set my [PROP] to [VALUE]', arguments: {PROP: {type: 'string', menu: 'prop', defaultValue: 'friction'}, VALUE: {type: 'number', defaultValue: 0.2}}},
                    {opcode: 'velocity', blockType: 'reporter', text: 'velocity [AXIS]', arguments: {AXIS: {type: 'string', menu: 'axis', defaultValue: 'x'}}},
                    '---',
                    {blockType: 'label', text: 'Collisions'},
                    {opcode: 'onGround', blockType: 'Boolean', text: 'on the ground?'},
                    {opcode: 'touchingSide', blockType: 'Boolean', text: 'touching something on my [SIDE]?', arguments: {SIDE: {type: 'string', menu: 'side', defaultValue: 'left'}}},
                    {opcode: 'colliding', blockType: 'Boolean', text: 'colliding with [OTHER]?', arguments: {OTHER: {type: 'string', menu: 'sprites', defaultValue: '_any_'}}},
                    {opcode: 'whenColliding', blockType: 'hat', isEdgeActivated: true, text: 'when I hit [OTHER]', arguments: {OTHER: {type: 'string', menu: 'sprites', defaultValue: '_any_'}}},
                    {opcode: 'setLayer', blockType: 'command', text: 'put me in collision layer [LAYER]', arguments: {LAYER: {type: 'string', defaultValue: 'player'}}},
                    {opcode: 'setMask', blockType: 'command', text: 'collide only with layers [LAYERS]', arguments: {LAYERS: {type: 'string', defaultValue: 'ground, enemies'}}},
                    {opcode: 'setTrigger', blockType: 'command', text: 'make me a trigger (detect, don\'t block) [ON]', arguments: {ON: {type: 'string', menu: 'onoff', defaultValue: 'on'}}},
                    '---',
                    {blockType: 'label', text: 'Raycasts'},
                    {opcode: 'raycast', blockType: 'reporter', text: 'raycast from x: [X] y: [Y] direction [DIR] distance [DIST]', arguments: {X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: 0}, DIR: {type: 'angle', defaultValue: 180}, DIST: {type: 'number', defaultValue: 200}}},
                    {opcode: 'rayInfo', blockType: 'reporter', text: 'last ray [INFO]', arguments: {INFO: {type: 'string', menu: 'rayinfo', defaultValue: 'distance'}}}
                ],
                menus: {
                    kind: {acceptReporters: false, items: ['moving', 'solid (static)', 'kinematic']},
                    shape: {acceptReporters: false, items: ['box', 'circle']},
                    prop: {acceptReporters: false, items: ['friction', 'bounce', 'mass', 'max speed', 'air drag']},
                    axis: {acceptReporters: false, items: ['x', 'y']},
                    side: {acceptReporters: false, items: ['left', 'right', 'top', 'bottom']},
                    onoff: {acceptReporters: false, items: ['on', 'off']},
                    rayinfo: {acceptReporters: false, items: ['distance', 'hit x', 'hit y', 'sprite']},
                    sprites: {acceptReporters: true, items: 'spriteMenu'}
                }
            };
        }

        spriteMenu () {
            const names = this.runtime.targets.filter(t => t.isOriginal && !t.isStage).map(t => t.getName());
            return [{text: 'anything', value: '_any_'}].concat(Array.from(new Set(names)));
        }

        bodyOf (target, create) {
            if (!this.bodies.has(target) && create) {
                this.bodies.set(target, {
                    kind: 'moving',
                    shape: 'box',
                    w: 0,
                    h: 0,
                    r: 0,
                    auto: true,
                    vx: 0,
                    vy: 0,
                    friction: 0.2,
                    bounce: 0,
                    mass: 1,
                    maxSpeed: 30,
                    drag: 0,
                    layer: 'default',
                    mask: null,
                    trigger: false,
                    contacts: new Set(),
                    sides: {}
                });
            }
            return this.bodies.get(target) || null;
        }

        // Axis-aligned box of a body in stage coordinates (center + half sizes)
        box (target, b) {
            if (b.auto) {
                const r = target.renderer && target.drawableID !== null ? target.renderer.getBounds(target.drawableID) : null;
                if (r) {
                    const w = r.right - r.left;
                    const h = r.top - r.bottom;
                    return {
                        x: target.x,
                        y: target.y,
                        hw: w / 2,
                        hh: h / 2,
                        cx: ((r.left + r.right) / 2) - target.x,
                        cy: ((r.top + r.bottom) / 2) - target.y
                    };
                }
            }
            const hw = b.shape === 'circle' ? b.r : b.w / 2;
            const hh = b.shape === 'circle' ? b.r : b.h / 2;
            return {x: target.x, y: target.y, hw, hh, cx: 0, cy: 0};
        }

        makeBody ({KIND, SHAPE}, util) {
            const b = this.bodyOf(util.target, true);
            b.kind = KIND === 'solid (static)' ? 'static' : (KIND === 'kinematic' ? 'kinematic' : 'moving');
            b.shape = SHAPE === 'circle' ? 'circle' : 'box';
            b.auto = true;
            if (b.shape === 'circle') {
                const r = this.box(util.target, b);
                b.r = Math.max(r.hw, r.hh);
                b.auto = false;
            }
        }

        setBox ({W, H}, util) {
            Object.assign(this.bodyOf(util.target, true), {shape: 'box', w: Math.abs(Number(W)), h: Math.abs(Number(H)), auto: false});
        }

        setCircle ({R}, util) {
            Object.assign(this.bodyOf(util.target, true), {shape: 'circle', r: Math.abs(Number(R)), auto: false});
        }

        removeBody (args, util) {
            this.bodies.delete(util.target);
        }

        setGravity ({X, Y}) {
            this.gravity = {x: Number(X) || 0, y: Number(Y) || 0};
        }

        setVelocity ({X, Y}, util) {
            const b = this.bodyOf(util.target, true);
            b.vx = Number(X) || 0;
            b.vy = Number(Y) || 0;
        }

        changeVelocity ({X, Y}, util) {
            const b = this.bodyOf(util.target, true);
            b.vx += Number(X) || 0;
            b.vy += Number(Y) || 0;
        }

        setProp ({PROP, VALUE}, util) {
            const b = this.bodyOf(util.target, true);
            const v = Number(VALUE) || 0;
            if (PROP === 'friction') b.friction = Math.max(0, Math.min(1, v));
            if (PROP === 'bounce') b.bounce = Math.max(0, Math.min(1, v));
            if (PROP === 'mass') b.mass = Math.max(0.01, v);
            if (PROP === 'max speed') b.maxSpeed = Math.max(0, v);
            if (PROP === 'air drag') b.drag = Math.max(0, Math.min(1, v));
        }

        velocity ({AXIS}, util) {
            const b = this.bodyOf(util.target, false);
            return b ? Math.round((AXIS === 'y' ? b.vy : b.vx) * 100) / 100 : 0;
        }

        onGround (args, util) {
            const b = this.bodyOf(util.target, false);
            return !!(b && b.sides.bottom);
        }

        touchingSide ({SIDE}, util) {
            const b = this.bodyOf(util.target, false);
            return !!(b && b.sides[SIDE]);
        }

        hits (target, other) {
            const b = this.bodyOf(target, false);
            if (!b) return false;
            if (other === '_any_') return b.contacts.size > 0;
            for (const t of b.contacts) if (t.getName() === String(other)) return true;
            return false;
        }

        colliding ({OTHER}, util) {
            return this.hits(util.target, OTHER);
        }

        whenColliding ({OTHER}, util) {
            return this.hits(util.target, OTHER);
        }

        setLayer ({LAYER}, util) {
            this.bodyOf(util.target, true).layer = String(LAYER).trim() || 'default';
        }

        setMask ({LAYERS}, util) {
            const list = String(LAYERS).split(',')
                .map(s => s.trim())
                .filter(Boolean);
            this.bodyOf(util.target, true).mask = list.length ? new Set(list) : null;
        }

        setTrigger ({ON}, util) {
            this.bodyOf(util.target, true).trigger = ON === 'on';
        }

        canTouch (a, b) {
            return (!a.mask || a.mask.has(b.layer)) && (!b.mask || b.mask.has(a.layer));
        }

        // Ray vs every collider (slab test on boxes, quadratic on circles)
        raycast ({X, Y, DIR, DIST}, util) {
            const ox = Number(X) || 0;
            const oy = Number(Y) || 0;
            const rad = (90 - (Number(DIR) || 0)) * Math.PI / 180;
            const dx = Math.cos(rad);
            const dy = Math.sin(rad);
            const max = Math.max(0, Number(DIST) || 0);
            let best = {hit: '', distance: max, x: ox + (dx * max), y: oy + (dy * max)};
            this.bodies.forEach((b, t) => {
                if (t === util.target) return;
                const r = this.box(t, b);
                const cx = r.x + r.cx;
                const cy = r.y + r.cy;
                let d = Infinity;
                if (b.shape === 'circle') {
                    const fx = ox - cx;
                    const fy = oy - cy;
                    const bq = (fx * dx) + (fy * dy);
                    const c = (fx * fx) + (fy * fy) - (b.r * b.r);
                    const disc = (bq * bq) - c;
                    if (disc >= 0) d = -bq - Math.sqrt(disc);
                } else {
                    const t1 = ((cx - r.hw) - ox) / dx;
                    const t2 = ((cx + r.hw) - ox) / dx;
                    const t3 = ((cy - r.hh) - oy) / dy;
                    const t4 = ((cy + r.hh) - oy) / dy;
                    const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4));
                    const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4));
                    if (tmax >= 0 && tmin <= tmax) d = Math.max(0, tmin);
                }
                if (d >= 0 && d < best.distance) {
                    best = {hit: t.getName(), distance: d, x: ox + (dx * d), y: oy + (dy * d)};
                }
            });
            best.distance = Math.round(best.distance * 100) / 100;
            this.lastRay = best;
            return best.hit;
        }

        rayInfo ({INFO}) {
            if (INFO === 'sprite') return this.lastRay.hit;
            if (INFO === 'hit x') return Math.round(this.lastRay.x * 100) / 100;
            if (INFO === 'hit y') return Math.round(this.lastRay.y * 100) / 100;
            return this.lastRay.distance;
        }

        step () {
            if (!this.bodies.size) return;
            const list = Array.from(this.bodies.entries()).filter(([t]) => {
                if (this.runtime.targets.indexOf(t) === -1) {
                    this.bodies.delete(t);
                    return false;
                }
                return true;
            });
            list.forEach(([, b]) => {
                b.contacts = new Set();
                b.sides = {};
            });
            list.forEach(([t, b]) => {
                if (b.kind === 'static') return;
                if (b.kind === 'moving') {
                    b.vx += this.gravity.x;
                    b.vy += this.gravity.y;
                    b.vx *= (1 - b.drag);
                    b.vy *= (1 - b.drag);
                }
                const speed = Math.hypot(b.vx, b.vy);
                if (b.maxSpeed && speed > b.maxSpeed) {
                    b.vx *= b.maxSpeed / speed;
                    b.vy *= b.maxSpeed / speed;
                }
                // Move one axis at a time so we know which side we hit
                this.moveAxis(t, b, list, 'x', b.vx);
                this.moveAxis(t, b, list, 'y', b.vy);
            });
            // Contacts for resting/static bodies too
            list.forEach(([t, b]) => {
                list.forEach(([o, ob]) => {
                    if (o !== t && this.canTouch(b, ob) && this.overlap(this.box(t, b), this.box(o, ob), 0.5)) {
                        b.contacts.add(o);
                    }
                });
            });
        }

        overlap (a, c, pad = 0) {
            return Math.abs((a.x + a.cx) - (c.x + c.cx)) < a.hw + c.hw + pad &&
                Math.abs((a.y + a.cy) - (c.y + c.cy)) < a.hh + c.hh + pad;
        }

        moveAxis (t, b, list, axis, amount) {
            if (!amount) return;
            if (axis === 'x') t.setXY(t.x + amount, t.y);
            else t.setXY(t.x, t.y + amount);
            const me = this.box(t, b);
            list.forEach(([o, ob]) => {
                if (o === t || !this.canTouch(b, ob) || !this.overlap(me, this.box(o, ob))) return;
                b.contacts.add(o);
                ob.contacts.add(t);
                if (b.trigger || ob.trigger || ob.kind === 'moving') return;
                const other = this.box(o, ob);
                if (axis === 'x') {
                    const dir = Math.sign(amount);
                    const edge = (other.x + other.cx) - (dir * (other.hw + me.hw)) - me.cx;
                    t.setXY(edge, t.y);
                    b.sides[dir > 0 ? 'right' : 'left'] = true;
                    b.vx = -b.vx * b.bounce;
                    b.vy *= (1 - b.friction);
                } else {
                    const dir = Math.sign(amount);
                    const edge = (other.y + other.cy) - (dir * (other.hh + me.hh)) - me.cy;
                    t.setXY(t.x, edge);
                    b.sides[dir > 0 ? 'top' : 'bottom'] = true;
                    b.vy = -b.vy * b.bounce;
                    b.vx *= (1 - b.friction);
                }
                Object.assign(me, this.box(t, b));
            });
        }
    }
    return Physics;
};

export {EXTENSION_ID, createPhysics};

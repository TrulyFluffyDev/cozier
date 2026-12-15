/**
 * "Rig" blocks: pose a rigged costume from code. Turn, move and size bones, reach for a point or a sprite with IK,
 * jump or glide to poses saved in the costume editor's Rig mode, and read where bones are on the stage.
 * Poses are cleared when the project stops, like graphic effects.
 */
import {apply, boneNamed, inv, reach, withMove, worldOf} from '../rig2d/rig-math';
import {boneOnStage, glideTo, isGliding, poseOf, rigOf, setPose, stopGlide, toCostume} from '../rig2d/rig-state';

const EXTENSION_ID = 'cozierRig';

const ICON = `data:image/svg+xml;base64,${btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
    '<circle cx="20" cy="20" r="20" fill="#1f9e89"/>' +
    '<path d="M12 29l7-8 9 3" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" ' +
    'stroke-linejoin="round"/><circle cx="12" cy="29" r="3" fill="#fff"/><circle cx="19" cy="21" r="3" fill="#fff"/>' +
    '<circle cx="28" cy="24" r="3" fill="#fff"/><circle cx="19" cy="12" r="4" fill="none" stroke="#fff" ' +
    'stroke-width="2.4"/></svg>'
)}`;

const EASES = {
    'linear': t => t,
    'ease in-out': t => (t < 0.5 ? 4 * t * t * t : 1 - (Math.pow((-2 * t) + 2, 3) / 2)),
    'ease out': t => 1 - Math.pow(1 - t, 3),
    'ease in': t => t * t * t
};

const PROPS = ['turn', 'direction', 'size', 'x', 'y', 'tip x', 'tip y'];

const num = v => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

const createRig = () => {
    class Rig {
        constructor (runtime) {
            this.runtime = runtime;
        }

        getInfo () {
            const BONE = {type: 'string', menu: 'bones'};
            const POSE = {type: 'string', menu: 'poses'};
            return {
                id: EXTENSION_ID,
                name: 'Rig',
                color1: '#1f9e89',
                color2: '#1a8a78',
                color3: '#167566',
                menuIconURI: ICON,
                blocks: [
                    {opcode: 'setPose', blockType: 'command', text: 'set pose to [POSE]', arguments: {POSE}},
                    {opcode: 'glidePose',
                        blockType: 'command',
                        text: 'glide to pose [POSE] in [SECS] secs [EASE]',
                        arguments: {POSE,
                            SECS: {type: 'number', defaultValue: 0.5},
                            EASE: {type: 'string', menu: 'eases', defaultValue: 'ease in-out'}}},
                    {opcode: 'resetPose', blockType: 'command', text: 'reset pose'},
                    '---',
                    {opcode: 'turnTo',
                        blockType: 'command',
                        text: 'turn bone [BONE] to [DEG] degrees',
                        arguments: {BONE, DEG: {type: 'angle', defaultValue: 30}}},
                    {opcode: 'turnBy',
                        blockType: 'command',
                        text: 'turn bone [BONE] by [DEG] degrees',
                        arguments: {BONE, DEG: {type: 'number', defaultValue: 15}}},
                    {opcode: 'reachXY',
                        blockType: 'command',
                        text: 'reach with bone [BONE] to x: [X] y: [Y]',
                        arguments: {BONE, X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: 0}}},
                    {opcode: 'reachTarget',
                        blockType: 'command',
                        text: 'reach with bone [BONE] to [TARGET]',
                        arguments: {BONE, TARGET: {type: 'string', menu: 'targets', defaultValue: '_mouse_'}}},
                    {opcode: 'moveBone',
                        blockType: 'command',
                        text: 'move bone [BONE] to x: [X] y: [Y] from rest',
                        arguments: {BONE, X: {type: 'number', defaultValue: 0}, Y: {type: 'number', defaultValue: 10}}},
                    {opcode: 'sizeBone',
                        blockType: 'command',
                        text: 'set bone [BONE] size to [SIZE] %',
                        arguments: {BONE, SIZE: {type: 'number', defaultValue: 100}}},
                    '---',
                    {opcode: 'boneProp',
                        blockType: 'reporter',
                        text: 'bone [BONE] [PROP]',
                        arguments: {BONE, PROP: {type: 'string', menu: 'props', defaultValue: 'turn'}}}
                ],
                menus: {
                    bones: {acceptReporters: true, items: 'bonesMenu'},
                    poses: {acceptReporters: true, items: 'posesMenu'},
                    targets: {acceptReporters: true, items: 'targetsMenu'},
                    eases: {acceptReporters: true, items: Object.keys(EASES)},
                    props: {acceptReporters: true, items: PROPS}
                }
            };
        }

        editing () {
            return this.runtime.getEditingTarget();
        }

        bonesMenu () {
            const names = rigOf(this.editing()).bones.map(b => b.name);
            return names.length ? names : [{text: '(no bones yet)', value: ''}];
        }

        posesMenu () {
            const names = Object.keys(rigOf(this.editing()).poses);
            return names.length ? names : [{text: '(no poses yet)', value: ''}];
        }

        targetsMenu () {
            const me = this.editing();
            const sprites = this.runtime.targets
                .filter(t => t.isOriginal && !t.isStage && t !== me)
                .map(t => t.sprite.name);
            return [{text: 'mouse-pointer', value: '_mouse_'}].concat(sprites);
        }

        bone (util, name) {
            return boneNamed(rigOf(util.target), name);
        }

        change (util, id, patch) {
            stopGlide(util.target);
            setPose(util.target, withMove(poseOf(util.target), id, patch));
        }

        setPose (args, util) {
            const pose = rigOf(util.target).poses[String(args.POSE)];
            if (!pose) return;
            stopGlide(util.target);
            setPose(util.target, pose);
        }

        glidePose (args, util) {
            if (util.stackFrame.rigGlide) {
                if (isGliding(util.target)) util.yield();
                return;
            }
            const pose = rigOf(util.target).poses[String(args.POSE)];
            const secs = num(args.SECS);
            if (!pose) return;
            if (secs <= 0) {
                this.setPose(args, util);
                return;
            }
            util.stackFrame.rigGlide = true;
            glideTo(util.target, pose, secs, EASES[args.EASE] || EASES['ease in-out']);
            util.yield();
        }

        resetPose (args, util) {
            stopGlide(util.target);
            setPose(util.target, null);
        }

        turnTo (args, util) {
            const b = this.bone(util, args.BONE);
            if (b) this.change(util, b.id, {r: num(args.DEG)});
        }

        turnBy (args, util) {
            const b = this.bone(util, args.BONE);
            if (!b) return;
            const q = poseOf(util.target)[b.id];
            this.change(util, b.id, {r: ((q && q.r) || 0) + num(args.DEG)});
        }

        reachTo (util, name, x, y) {
            const b = this.bone(util, name);
            if (!b) return;
            const [cx, cy] = toCostume(util.target, x, y);
            stopGlide(util.target);
            setPose(util.target, reach(rigOf(util.target), poseOf(util.target), b.id, cx, cy, 2));
        }

        reachXY (args, util) {
            this.reachTo(util, args.BONE, num(args.X), num(args.Y));
        }

        reachTarget (args, util) {
            if (args.TARGET === '_mouse_') {
                this.reachTo(util, args.BONE, num(util.ioQuery('mouse', 'getScratchX')),
                    num(util.ioQuery('mouse', 'getScratchY')));
                return;
            }
            const other = this.runtime.getSpriteTargetByName(String(args.TARGET));
            if (other) this.reachTo(util, args.BONE, other.x, other.y);
        }

        moveBone (args, util) {
            const rig = rigOf(util.target);
            const b = this.bone(util, args.BONE);
            if (!b) return;
            // x/y are in the costume's own directions (y up, like Scratch), turned into the parent bone's frame
            let [dx, dy] = [num(args.X), -num(args.Y)];
            if (b.parent) {
                const m = worldOf(rig, poseOf(util.target))[b.parent].m;
                [dx, dy] = apply(inv([m[0], m[1], m[2], m[3], 0, 0]), dx, dy);
            }
            this.change(util, b.id, {x: dx, y: dy});
        }

        sizeBone (args, util) {
            const b = this.bone(util, args.BONE);
            if (b) this.change(util, b.id, {s: Math.max(0, num(args.SIZE)) / 100});
        }

        boneProp (args, util) {
            const b = this.bone(util, args.BONE);
            if (!b) return 0;
            const q = poseOf(util.target)[b.id] || {};
            const at = boneOnStage(util.target, b.id);
            const round = v => Math.round(v * 100) / 100;
            switch (args.PROP) {
            case 'turn': return round(q.r || 0);
            case 'size': return round((q.s === undefined ? 1 : q.s) * 100);
            case 'direction': return at ? round(at.angle) : 0;
            case 'x': return at ? round(at.x) : 0;
            case 'y': return at ? round(at.y) : 0;
            case 'tip x': return at ? round(at.tipX) : 0;
            case 'tip y': return at ? round(at.tipY) : 0;
            }
            return 0;
        }
    }
    return Rig;
};

export {EXTENSION_ID, createRig};

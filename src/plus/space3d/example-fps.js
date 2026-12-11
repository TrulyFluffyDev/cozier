/**
 * Example: a small first-person shooter on a baseplate. Everything in it is ordinary objects, HUD sprites, animations
 * and blocks, to read and change. Who does what:
 * - Player: walks, jumps, shoots and loses health
 * - Blaster and Flash: hang in front of the camera, kick back, light up and reload
 * - Enemy: the original makes the waves, its clones chase the player
 * - Health, Ammo, Points, Aim and Message: the screen
 * They talk through three messages: "next wave", "shoot" and "reload" (and "game over" at the end).
 */
import {makeCharacter, block, part} from './characters';
import {connect, makePreset} from './rig';
import {messageId, scripts, variableId} from './code';
import {HUD_ID} from './blocks';
import {editHud} from './hud';
import {addFolder, addHudSprite, addObject, getFolders, putInFolder, removeFolder, setSelected, setSpace, touch, updateWorld} from
    './state';

const AMMO = 12;
const SHOTS_APART = 0.14;
const VARIABLES = {Health: 100, Ammo: AMMO, Points: 0, Wave: 0, Enemies: 0};
const MESSAGES = ['next wave', 'shoot', 'reload', 'game over'];

/* ---------- Short ways to write the blocks used most ---------- */

const flag = ['event_whenflagclicked'];
const hears = message => ['event_whenbroadcastreceived', {$BROADCAST_OPTION: message}];
const tell = message => ['event_broadcast', {BROADCAST_INPUT: message}];
const get = name => ['data_variable', {$VARIABLE: name}];
const set = (name, value) => ['data_setvariableto', {$VARIABLE: name, VALUE: value}];
const change = (name, value) => ['data_changevariableby', {$VARIABLE: name, VALUE: value}];
const wait = seconds => ['control_wait', {DURATION: seconds}];
const when = (condition, ...steps) => ['control_if', {CONDITION: condition}, steps];
const until = (condition, ...steps) => ['control_repeat_until', {CONDITION: condition}, steps];
const forever = (...steps) => ['control_forever', {}, steps];
const less = (a, b) => ['operator_lt', {OPERAND1: a, OPERAND2: b}];
const more = (a, b) => ['operator_gt', {OPERAND1: a, OPERAND2: b}];
const same = (a, b) => ['operator_equals', {OPERAND1: a, OPERAND2: b}];
const both = (a, b) => ['operator_and', {OPERAND1: a, OPERAND2: b}];
const plus = (a, b) => ['operator_add', {NUM1: a, NUM2: b}];
const minus = (a, b) => ['operator_subtract', {NUM1: a, NUM2: b}];
const times = (a, b) => ['operator_multiply', {NUM1: a, NUM2: b}];
const random = (a, b) => ['operator_random', {FROM: a, TO: b}];
const join = (a, b) => ['operator_join', {STRING1: a, STRING2: b}];
const key = name => ['sensing_keypressed', {'@KEY_OPTION:sensing_keyoptions': name}];
const playOnce = name => ['cozier3dAnim_playOnce', {'@ANIM:anims': name}];
const showText = text => [`${HUD_ID}_setText`, {TEXT: text}];

/* ---------- Scripts ---------- */

const playerCode = () => scripts([
    [40, 40, [
        flag,
        set('Health', 100),
        set('Points', 0),
        set('Ammo', AMMO),
        set('Wave', 0),
        ['cozier3dCamera_follow', {'$MODE': 'eyes', '@OBJ:targets': '_myself_'}],
        ['cozier3dCamera_setFov', {V: 75}],
        ['cozier3dCamera_mouseLook', {$ON: 'on', V: 100}],
        tell('next wave'),
        until(less(get('Health'), 1),
            ['cozier3d_moveWithKeys', {$KEYS: 'WASD', SPEED: 11}],
            when(key('space'), when(['cozier3dPhysics_onGround'], ['cozier3dPhysics_jump', {POWER: 11}]))
        ),
        ['cozier3dCamera_mouseLook', {$ON: 'off', V: 100}],
        tell('game over')
    ]],
    [640, 40, [
        flag,
        wait(0.2),
        until(less(get('Health'), 1),
            when(both(['sensing_mousedown'], more(get('Ammo'), 0)),
                change('Ammo', -1),
                tell('shoot'),
                ['cozier3dPhysics_hitLook', {DIST: 5000, P: 34}],
                when(same(get('Ammo'), 0), tell('reload')),
                wait(SHOTS_APART)
            )
        )
    ]],
    [640, 620, [
        ['event_whenkeypressed', {$KEY_OPTION: 'r'}],
        when(both(more(get('Ammo'), 0), less(get('Ammo'), AMMO)),
            set('Ammo', 0),
            tell('reload')
        )
    ]],
    [40, 1020, [
        ['cozier3dPhysics_whenHit'],
        change('Health', minus(0, ['cozier3dPhysics_hitInfo', {$WHAT: 'power'}])),
        ['cozier3dCamera_shake', {V: 12, SECS: 0.2}]
    ]]
]);

const blasterCode = () => scripts([
    [40, 40, [
        flag,
        ['cozier3dCamera_holdUp', {X: 22, Y: -19, Z: 62}]
    ]],
    [40, 220, [hears('shoot'), playOnce('kick back')]],
    [40, 400, [
        hears('reload'),
        ['cozier3dAnim_playWait', {'@ANIM:anims': 'reload'}],
        set('Ammo', AMMO)
    ]]
]);

const flashCode = () => scripts([
    [40, 40, [
        flag,
        ['looks_hide'],
        ['cozier3dCamera_holdUp', {X: 22, Y: -14, Z: 94}]
    ]],
    [40, 260, [
        hears('shoot'),
        ['looks_show'],
        wait(0.04),
        ['looks_hide']
    ]]
]);

const enemyCode = () => scripts([
    [40, 40, [
        flag,
        set('is a clone', 0),
        ['looks_hide']
    ]],
    [40, 260, [
        hears('next wave'),
        when(same(get('is a clone'), 0),
            change('Wave', 1),
            set('Enemies', plus(times(get('Wave'), 2), 1)),
            ['control_repeat', {TIMES: get('Enemies')}, [
                ['control_create_clone_of', {'@CLONE_OPTION:control_create_clone_of_menu': '_myself_'}],
                wait(0.7)
            ]]
        )
    ]],
    [640, 40, [
        ['control_start_as_clone'],
        set('is a clone', 1),
        set('my health', plus(60, times(get('Wave'), 20))),
        ['cozier3d_goTo', {X: random(-1300, 1300), Y: 100, Z: minus(times(random(0, 1), 2600), 1300)}],
        ['looks_show'],
        ['cozier3dAnim_auto', {'@IDLE:anims': 'idle', '@WALK:anims': 'walk', '@RUN:anims': 'run', '@AIR:anims': 'jump'}],
        until(less(get('my health'), 1),
            ['cozier3d_pointTowards', {'@OBJ:objects': 'Player'}],
            ['cozier3dPhysics_walk', {X: 0, Z: 1, $VIEW: 'me', SPEED: plus(5, get('Wave')), SECS: 0.2}],
            // Something in the way: step to the side
            when(['cozier3dPhysics_bumpedInto', {$WHAT: 'wall'}],
                ['control_repeat', {TIMES: 20}, [
                    ['cozier3dPhysics_walk', {X: 1, Z: 0, $VIEW: 'me', SPEED: 7, SECS: 0.1}]
                ]]
            ),
            when(less(['cozier3d_distanceTo', {'@OBJ:objects': 'Player'}], 150),
                playOnce('attack'),
                wait(0.2),
                ['cozier3dPhysics_hitBoxed', {NAME: 'fist', P: 10}],
                wait(0.9)
            )
        ),
        ['cozier3dPhysics_setBody', {$BODY: 'none'}],
        ['cozier3d_hideAbove', {$WHAT: 'bar'}],
        change('Points', 100),
        ['cozier3dAnim_playWait', {'@ANIM:anims': 'die'}],
        change('Enemies', -1),
        when(same(get('Enemies'), 0), tell('next wave')),
        ['control_delete_this_clone']
    ]],
    [40, 740, [
        ['cozier3dPhysics_whenHit'],
        when(same(['cozier3dPhysics_hitInfo', {$WHAT: 'by'}], 'Player'),
            change('my health', minus(0, ['cozier3dPhysics_hitInfo', {$WHAT: 'power'}])),
            ['cozier3d_showBar', {V: get('my health'), MAX: plus(60, times(get('Wave'), 20)), C: '#ff6b57'}],
            playOnce('hurt')
        )
    ]],
    [40, 1120, [
        hears('game over'),
        when(same(get('is a clone'), 1), ['control_delete_this_clone'])
    ]]
]);

// Name, kind, look, scripts
const SCREEN = [
    ['Health', 'bar', {pin: 'bottom left', width: 180}, () => scripts([[40, 40, [
        flag,
        forever([`${HUD_ID}_setBar`, {V: get('Health'), MAX: 100}])
    ]]])],
    ['Ammo', 'text', {text: `${AMMO} / ${AMMO}`, pin: 'bottom right'}, () => scripts([[40, 40, [
        flag,
        forever(['control_if_else', {CONDITION: same(get('Ammo'), 0)},
            [showText('Reloading')],
            [showText(join(get('Ammo'), ` / ${AMMO}`))]
        ])
    ]]])],
    ['Points', 'text', {text: '0', pin: 'top left'}, () => scripts([[40, 40, [
        flag,
        forever(showText(get('Points')))
    ]]])],
    ['Aim', 'text', {text: '+', size: 26, pin: 'center'}, () => scripts([
        [40, 40, [flag, ['looks_show']]],
        [40, 220, [hears('game over'), ['looks_hide']]]
    ])],
    ['Message', 'text', {text: 'Wave 1', size: 32, pin: 'top'}, () => scripts([
        [40, 40, [flag, ['looks_hide']]],
        [40, 220, [
            hears('next wave'),
            wait(0.1),
            showText(join('Wave ', get('Wave'))),
            ['looks_show'],
            wait(2),
            ['looks_hide']
        ]],
        [40, 600, [
            hears('game over'),
            showText(join('Game over: ', get('Points'))),
            ['looks_show']
        ]]
    ])]
];

/* ---------- Models ---------- */

const withAnims = (model, anims) => Object.assign(model, {anims});

/** A few moves from the Animate tab's list, by the name they have there. */
const presets = (model, kinds) => {
    const made = [];
    kinds.forEach(([kind, name]) => made.push(Object.assign(makePreset(Object.assign({}, model, {anims: made}), kind), {name})));
    return made;
};

const enemyModel = () => {
    const model = makeCharacter('robot');
    return withAnims(model, presets(model,
        ['idle', 'walk', 'run', 'jump', 'attack', 'hurt', 'die'].map(kind => [kind, kind])));
};

const blasterModel = () => {
    const parts = [
        part('Body', '', '#3d4557', block(9, 11, 34, 0, 4, 0)),
        part('Barrel', '', '#8b95a8', block(5, 5, 22, 0, 6, -26)),
        part('Grip', '', '#2a2f3c', block(7, 18, 8, 0, -9, 10)),
        part('Sight', '', '#8b95a8', block(2, 4, 6, 0, 11.5, 4)),
        part('Light', '', '#1fa8ff', block(9.6, 2, 18, 0, 5, 0), {material: 'glow'})
    ];
    const model = {rev: 1, parts, size: [9.6, 31.5, 54], center: [0, -2.25, -10]};
    const boxes = new Map(parts.map(p => {
        const at = [p.x, p.y, p.z];
        const half = [0, 1, 2].map(a => Math.max(...p.mesh.v.filter((v, i) => i % 3 === a)));
        return [p.id, {min: at.map((v, i) => v - half[i]), max: at.map((v, i) => v + half[i])}];
    }));
    model.parts = connect(model, boxes);
    const still = {r: [0, 0, 0], p: [0, 0, 0], s: [0, 0, 0], e: 'smooth'};
    const down = {r: [-50, 0, 25], p: [0, -18, 6], s: [0, 0, 0], e: 'smooth'};
    const reload = {id: 'reload',
        name: 'reload',
        len: 1.1,
        loop: false,
        keys: {_root: [[0, still], [0.25, down], [0.8, down], [1.1, still]].map(([t, pose]) => Object.assign({t}, pose))}};
    return withAnims(model, presets(model, [['recoil', 'kick back']]).concat(reload));
};

/* ---------- The map ---------- */

const SIZE = 3200;
const tex = (kind, size) => ({kind, size, turn: 0, fit: 'tile', pixel: false});
const wall = (x, z, sx, sz) => ['Wall', {color: '#8d96a8', x, y: 120, z, sx, sy: 240, sz, tex: tex('tiles', 160)}];
const crate = (x, z, size, yaw) => ['Crate',
    {color: '#d0a268', x, y: size / 2, z, sx: size, sy: size, sz: size, yaw, tex: tex('planks', size)}];
const MAP = [
    ['Baseplate', {color: '#7f8ca3', y: -10, sx: SIZE, sy: 20, sz: SIZE, tex: tex('grid', 200)}],
    wall(0, -SIZE / 2, SIZE, 40),
    wall(0, SIZE / 2, SIZE, 40),
    wall(-SIZE / 2, 0, 40, SIZE),
    wall(SIZE / 2, 0, 40, SIZE),
    crate(-420, -380, 170, 12),
    crate(-250, -420, 110, -20),
    crate(520, -560, 170, 30),
    crate(460, 420, 170, -8),
    crate(-560, 460, 130, 25)
];

/* ---------- Putting it together ---------- */

const clearProject = vm => {
    const {runtime} = vm;
    vm.stopAll();
    runtime.targets.filter(t => !t.isStage && t.isOriginal).forEach(t => vm.deleteSprite(t.id));
    const stage = runtime.getTargetForStage();
    stage.blocks.deleteAllBlocks();
    Object.keys(stage.variables).forEach(id => stage.deleteVariable(id));
    getFolders().slice()
        .forEach(name => removeFolder(runtime, name));
};

/**
 * Replace the project with the example.
 * @param {VirtualMachine} vm the VM
 * @return {Promise} done
 */
const makeShooter = vm => {
    const {runtime} = vm;
    clearProject(vm);
    setSpace('3d');
    updateWorld({sky: '#8fb4dd',
        horizon: '#dfe8f2',
        fogDistance: 5000,
        gravity: 100,
        camera: {mode: 'eyes', target: 'Player', fov: 75, yaw: 0, pitch: 0}});
    const stage = runtime.getTargetForStage();
    Object.keys(VARIABLES).forEach(name => {
        stage.createVariable(variableId(name), name, '');
        stage.variables[variableId(name)].value = VARIABLES[name];
    });
    MESSAGES.forEach(name => stage.createVariable(messageId(name), name, 'broadcast_msg'));

    const give = (target, blocks) => Promise.resolve(vm.shareBlocksToTarget(blocks, target.id)).then(() => target);
    const map = addFolder('Map');
    let player = null;
    let made = MAP.reduce((before, [name, data]) => before
        .then(() => addObject(vm, name, data))
        .then(target => putInFolder(target, map)), Promise.resolve());
    made = made
        .then(() => addObject(vm, 'Enemy', {y: 100,
            z: -600,
            body: 'character',
            color: '#c9502f',
            model: enemyModel(),
            hitbox: {shape: 'capsule', w: 70, h: 190, d: 70},
            hitboxes: {fist: {shape: 'box', w: 90, h: 120, d: 130, y: 20, z: 80}}}))
        .then(target => {
            // Every clone has its own
            ['my health', 'is a clone'].forEach(name => {
                target.createVariable(variableId(name), name, '');
                target.variables[variableId(name)].value = 0;
            });
            return give(target, enemyCode());
        })
        .then(() => addObject(vm, 'Blaster', {x: 40, y: 120, z: 340, sx: 70, sy: 70, sz: 70, body: 'none', shadow: false, model: blasterModel()}))
        .then(target => give(target, blasterCode()))
        .then(() => addObject(vm, 'Flash',
            {shape: 'sphere', color: '#ffd75e', material: 'glow', x: 40, y: 124, z: 312, sx: 11, sy: 11, sz: 11, body: 'none', shadow: false}))
        .then(target => give(target, flashCode()));
    SCREEN.forEach(([name, kind, look, code]) => {
        made = made
            .then(() => addHudSprite(vm, kind))
            .then(target => {
                vm.renameSprite(target.id, name);
                editHud(vm, target, look);
                return give(target, code());
            });
    });
    return made
        .then(() => addObject(vm, 'Player', {shape: 'capsule', color: '#5aa9ff', y: 90, z: 400, sx: 70, sy: 170, sz: 70, body: 'character'}))
        .then(target => {
            player = target;
            return give(target, playerCode());
        })
        .then(() => {
            vm.setEditingTarget(player.id);
            setSelected(player.id);
            vm.emitWorkspaceUpdate();
            runtime.emitProjectChanged();
            touch();
        });
};

export {makeShooter};

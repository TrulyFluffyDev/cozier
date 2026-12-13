/**
 * Example: Breakline, a first-person hero shooter against bots. Everything in it is ordinary objects, HUD sprites,
 * lists and blocks, to read and change. Who does what:
 * - Stage: the heroes' data (health, speed, weapon, abilities) and the spots where everyone starts
 * - Director: the match (clock, score, winning and losing) and the camera on the hero select screen
 * - Hero 1, 2 and 3: stand on the select screen; Player: you, through your hero's eyes
 * - Gun and Muzzle: what you hold, in front of the camera; Shockwave: the third hero's ultimate
 * - Bot: the original makes the clones, the clones hunt you and come back when beaten; Tracer: the lines of their shots
 * - HUD sprites: crosshair, health, ammo, abilities, the clock and score, the kill feed
 * They talk through messages: "show screen", "picked", "start match", "match begins", "fired", "storm", "match over".
 * Controls: WASD to move, mouse to look, click to shoot, R to reload, space to jump, E for the ability, Q for the ultimate.
 */
import {makeCharacter} from './characters';
import {makePreset} from './rig';
import {listId, messageId, scripts, variableId} from './code';
import {HUD_ID} from './blocks';
import {editHud} from './hud';
import {addFolder, addHudSprite, addObject, getFolders, putInFolder, removeFolder, setSelected, setSpace, touch, updateWorld} from
    './state';

const GOAL = 25; // eliminations to win
const MATCH_TIME = 180;
const BOTS = 6;
const BOT_HEALTH = 120;
const PANEL = {back: 'rgba(12, 14, 22, 0.66)'};

/* ---------- The heroes ---------- */

// Name, role, health, speed, damage, seconds between shots, magazine, color, ability, its cooldown, ultimate, about
const HEROES = [
    ['Blaze', 'Assault', 150, 10, 16, 0.11, 30, '#ff6b3d', 'Dash', 5, 'Overdrive',
        'Automatic rifle.\nDash: rush forward.\nOverdrive: twice as fast,\nno reloading.'],
    ['Mender', 'Support', 125, 9.5, 12, 0.15, 24, '#59e08a', 'Patch up', 8, 'Second wind',
        'Steady sidearm.\nPatch up: heal 60.\nSecond wind: heal over time\nand hit harder.'],
    ['Volt', 'Caster', 100, 11, 40, 0.55, 8, '#6bb6ff', 'Blink', 6, 'Thunderstorm',
        'Heavy bolts.\nBlink: jump ahead.\nThunderstorm: strike every\nbot near you.']
];
const SPAWNS = [[-1300, 1300], [0, 1350], [1300, 1300], [-1350, 400], [1350, 400]];
const BOT_SPAWNS = [[-1300, -1300], [0, -1350], [1300, -1300], [-1350, -400], [1350, -400], [-600, -900], [600, -900]];
const SHOWCASE = 260; // how far apart the heroes stand on the select screen
const STAND = 1000; // and how far back

const VARIABLES = {'Screen': 'select',
    'Hero': 'Blaze',
    'Hero number': 1,
    'MaxHP': 150,
    'Health': 150,
    'Speed': 10,
    'Damage': 16,
    'Fire rate': 0.11,
    'Mag': 30,
    'Ammo': 30,
    'Reloading': 0,
    'Next shot': 0,
    'Ability at': 0,
    'Ult': 0,
    'Ult until': 0,
    'Dead': 0,
    'Playing': 0,
    'Kills': 0,
    'Deaths': 0,
    'Time': MATCH_TIME,
    'Result': '',
    'Notice': '',
    'Notice until': 0,
    'Hit until': 0,
    'Hurt until': 0,
    'Bot name': 'Bot',
    'P x': 0,
    'P z': 0};
const LISTS = ['Hero names', 'Hero roles', 'Hero health', 'Hero speed', 'Hero damage', 'Hero rate', 'Hero mag',
    'Hero colors', 'Hero ability', 'Hero cooldown', 'Hero ult', 'Hero about', 'Spawn x', 'Spawn z', 'Bot spawn x',
    'Bot spawn z', 'Feed', 'Shot x', 'Shot z', 'Shot direction', 'Shot length'];
const MESSAGES = ['show screen', 'picked', 'start match', 'match begins', 'fired', 'storm', 'match over'];

/* ---------- Short ways to write the blocks used most ---------- */

const flag = ['event_whenflagclicked'];
const hears = message => ['event_whenbroadcastreceived', {$BROADCAST_OPTION: message}];
const tell = message => ['event_broadcast', {BROADCAST_INPUT: message}];
const clicked = ['event_whenthisspriteclicked'];
const asClone = ['control_start_as_clone'];
// A variable is global by its name, or one sprite's own from mine()
const get = v => ['data_variable', {$VARIABLE: v}];
const set = (v, value) => ['data_setvariableto', {$VARIABLE: v, VALUE: value}];
const change = (v, value) => ['data_changevariableby', {$VARIABLE: v, VALUE: value}];
const mine = (sprite, name) => ({name, id: variableId(`${sprite}: ${name}`)});
const wait = seconds => ['control_wait', {DURATION: seconds}];
const when = (condition, ...steps) => ['control_if', {CONDITION: condition}, steps];
const either = (condition, yes, no) => ['control_if_else', {CONDITION: condition}, yes, no];
const until = (condition, ...steps) => ['control_repeat_until', {CONDITION: condition}, steps];
const repeat = (times, ...steps) => ['control_repeat', {TIMES: times}, steps];
const forever = (...steps) => ['control_forever', {}, steps];
const less = (a, b) => ['operator_lt', {OPERAND1: a, OPERAND2: b}];
const more = (a, b) => ['operator_gt', {OPERAND1: a, OPERAND2: b}];
const same = (a, b) => ['operator_equals', {OPERAND1: a, OPERAND2: b}];
const both = (a, b) => ['operator_and', {OPERAND1: a, OPERAND2: b}];
const or = (a, b) => ['operator_or', {OPERAND1: a, OPERAND2: b}];
const not = a => ['operator_not', {OPERAND: a}];
const plus = (a, b) => ['operator_add', {NUM1: a, NUM2: b}];
const minus = (a, b) => ['operator_subtract', {NUM1: a, NUM2: b}];
const times = (a, b) => ['operator_multiply', {NUM1: a, NUM2: b}];
const divide = (a, b) => ['operator_divide', {NUM1: a, NUM2: b}];
const random = (a, b) => ['operator_random', {FROM: a, TO: b}];
const contains = (a, b) => ['operator_contains', {STRING1: a, STRING2: b}];
/** Join any number of texts. */
const join = (...parts) => parts.reduceRight((after, part) => ['operator_join', {STRING1: part, STRING2: after}]);
const key = name => ['sensing_keypressed', {'@KEY_OPTION:sensing_keyoptions': name}];
const mouseDown = ['sensing_mousedown'];
const timer = ['sensing_timer'];
const show = ['looks_show'];
const hide = ['looks_hide'];
const cloneMe = ['control_create_clone_of', {'@CLONE_OPTION:control_create_clone_of_menu': '_myself_'}];
const deleteMe = ['control_delete_this_clone'];

const item = (index, list) => ['data_itemoflist', {INDEX: index, $LIST: list}];
const length = list => ['data_lengthoflist', {$LIST: list}];
const add = (thing, list) => ['data_addtolist', {ITEM: thing, $LIST: list}];
const remove = (index, list) => ['data_deleteoflist', {INDEX: index, $LIST: list}];
const clear = list => ['data_deletealloflist', {$LIST: list}];

const my = axis => ['cozier3d_position', {$AXIS: axis}];
const goTo = (x, y, z) => ['cozier3d_goTo', {X: x, Y: y, Z: z}];
const distanceTo = name => ['cozier3d_distanceTo', typeof name === 'string' ? {'@OBJ:objects': name} : {OBJ: name}];
const face = name => ['cozier3d_pointTowards', typeof name === 'string' ? {'@OBJ:objects': name} : {OBJ: name}];
const setAxis = (axis, v) => ['cozier3d_setAxis', {$AXIS: axis, V: v}];
const setColor = c => ['cozier3d_setColor', {C: c}];
const unlabel = what => ['cozier3d_hideAbove', {$WHAT: what}];
const body = kind => ['cozier3dPhysics_setBody', {$BODY: kind}];
const hitInfo = what => ['cozier3dPhysics_hitInfo', {$WHAT: what}];
const whatHit = what => ['cozier3dPhysics_whatHit', {$WHAT: what}];
const playOnce = name => ['cozier3dAnim_playOnce', {'@ANIM:anims': name}];
const playWait = name => ['cozier3dAnim_playWait', {'@ANIM:anims': name}];
const animate = ['cozier3dAnim_auto', {'@IDLE:anims': 'idle', '@WALK:anims': 'walk', '@RUN:anims': 'run', '@AIR:anims': 'jump'}];
const showText = text => [`${HUD_ID}_setText`, {TEXT: text}];
const hudColor = c => [`${HUD_ID}_setColor`, {C: c}];
const walkSide = (side, ahead, speed, secs = 0.2) =>
    ['cozier3dPhysics_walk', {X: side, Z: ahead, $VIEW: 'me', SPEED: speed, SECS: secs}];
const camera = (mode, who) => ['cozier3dCamera_follow', {'$MODE': mode, '@OBJ:targets': who}];
const mouseLook = on => ['cozier3dCamera_mouseLook', {$ON: on ? 'on' : 'off', V: 100}];
const holdUp = (x, y, z) => ['cozier3dCamera_holdUp', {X: x, Y: y, Z: z}];
const shake = (v, secs) => ['cozier3dCamera_shake', {V: v, SECS: secs}];
const fov = v => ['cozier3dCamera_setFov', {V: v}];
const placeCamera = (x, y, z) => ['cozier3dCamera_placeCamera', {X: x, Y: y, Z: z}];
const lookAt = (x, y, z) => ['cozier3dCamera_lookAt', {X: x, Y: y, Z: z}];
const math = (op, n) => ['operator_mathop', {$OPERATOR: op, NUM: n}];
const mod = (a, b) => ['operator_mod', {NUM1: a, NUM2: b}];
/** A number that's `yes` when the condition holds and `no` when not (true counts as 1). */
const pick = (condition, yes, no) => plus(no, times(condition, minus(yes, no)));
const atMost = (v, max) => when(more(get(v), get(max)), set(v, get(max)));
const hero = list => item(get('Hero number'), list);
const isHero = n => same(get('Hero number'), n);
const playing = same(get('Playing'), 1);
const boosted = more(get('Ult until'), timer);

/** Show a short line in the middle of the screen. */
const notice = text => [set('Notice', text), set('Notice until', plus(timer, 1.6))];
const feed = text => [add(text, 'Feed'), when(more(length('Feed'), 4), remove(1, 'Feed'))];
const fill = (list, values) => [clear(list), ...values.map(v => add(v, list))];

/* ---------- Stage: data ---------- */

const HERO_LISTS = ['names', 'roles', 'health', 'speed', 'damage', 'rate', 'mag', 'colors', 'ability', 'cooldown', 'ult',
    'about'];
const HERO_COLUMNS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const stageCode = () => scripts([
    [40, 40, [
        flag,
        set('Playing', 0),
        ...[].concat(...HERO_LISTS.map((what, i) => fill(`Hero ${what}`, HEROES.map(h => h[HERO_COLUMNS[i]])))),
        ...fill('Spawn x', SPAWNS.map(p => p[0])),
        ...fill('Spawn z', SPAWNS.map(p => p[1])),
        ...fill('Bot spawn x', BOT_SPAWNS.map(p => p[0])),
        ...fill('Bot spawn z', BOT_SPAWNS.map(p => p[1])),
        ...['Feed', 'Shot x', 'Shot z', 'Shot direction', 'Shot length'].map(clear),
        set('Hero number', 1),
        set('Hero', item(1, 'Hero names')),
        set('Screen', 'select'),
        tell('show screen'),
        tell('picked')
    ]]
]);

/* ---------- Screens ---------- */

/** Show me on these screens only. */
const onScreens = screens => [
    hears('show screen'),
    either(contains(screens, get('Screen')), [show], [hide])
];
const goScreen = screen => [set('Screen', screen), tell('show screen')];
const choose = n => [clicked, set('Hero number', n), set('Hero', item(n, 'Hero names')), tell('picked')];
const seconds = mine('Clock', 's');
const pad = mine('Clock', 'pad');
const feedI = mine('Kill feed', 'i');
const feedText = mine('Kill feed', 'text');
const ability = mine('Abilities', 'e');
const ult = mine('Abilities', 'q');

// Name, kind, text, where, size, color, screens, more scripts, look
const SCREEN = [
    ['Title', 'text', 'BREAKLINE', [0, 150], 34, '#ff6b3d', 'select', []],
    ['Choose', 'text', 'Choose your hero', [0, 122], 14, '#dfe6f2', 'select', []],
    ['Hero card', 'text', '', [130, 10], 11, '#ffffff', 'select', [
        [40, 300, [flag, forever(showText(join(get('Hero'), '  ·  ', hero('Hero roles'), '\n\nHealth ',
            hero('Hero health'), '   Damage ', hero('Hero damage'), '\nMagazine ', hero('Hero mag'), '\n\n[E] ',
            hero('Hero ability'), '\n[Q] ', hero('Hero ult'), '\n\n', hero('Hero about'))))]]
    ], PANEL],
    ...HEROES.map((h, i) => [`Hero ${i + 1} button`, 'button', h[0], [-180 + (i * 105), -140], 15, '#2b3142', 'select', [
        [40, 300, choose(i + 1)],
        [40, 500, [flag, forever(showText(item(i + 1, 'Hero names')))]]
    ]]),
    ['Deploy', 'button', 'Deploy', [170, -140], 18, '#ff6b3d', 'select', [[40, 300, [clicked, tell('start match')]]]],
    ['Controls', 'text', 'WASD move · mouse look · click shoot · R reload · space jump · E ability · Q ultimate',
        [0, -172], 10, '#9aa6bb', 'select', []],

    /* In a match */
    ['Crosshair', 'text', '+', null, 26, '#ffffff', 'match', [
        [40, 300, [flag, forever(either(less(timer, get('Hit until')), [hudColor('#ff4a4a'), showText('×')],
            [hudColor('#ffffff'), showText('+')]))]]
    ], {pin: 'center'}],
    ['Health bar', 'bar', '', [-150, -158], 16, '#59e08a', 'match', [
        [40, 300, [flag, forever(['cozier3dHud_setBar', {V: get('Health'), MAX: get('MaxHP')}])]]
    ], {width: 170}],
    ['Vitals', 'text', '', [-150, -136], 14, '#ffffff', 'match', [
        [40, 300, [flag, forever(
            showText(join(get('Hero'), '   ', math('ceiling', get('Health')), ' HP')),
            either(less(timer, get('Hurt until')), [hudColor('#ff6b6b')], [hudColor('#ffffff')])
        )]]
    ]],
    ['Ammo', 'text', '', null, 24, '#ffffff', 'match', [
        [40, 300, [flag, forever(either(same(get('Reloading'), 1), [showText('Reloading…')],
            [either(both(isHero(1), boosted), [showText('∞')], [showText(join(get('Ammo'), ' / ', get('Mag')))])]))]]
    ], {pin: 'bottom right'}],
    ['Abilities', 'text', '', null, 13, '#ffffff', 'match', [
        [40, 300, [flag, forever(
            either(less(get('Ability at'), timer), [set(ability, 'READY')],
                [set(ability, join(math('ceiling', minus(get('Ability at'), timer)), 's'))]),
            either(less(get('Ult'), 100), [set(ult, join(math('floor', get('Ult')), '%'))], [set(ult, 'READY')]),
            showText(join('[E] ', hero('Hero ability'), '  ', get(ability), '   ·   [Q] ', hero('Hero ult'), '  ', get(ult)))
        )]]
    ], Object.assign({pin: 'bottom'}, PANEL)],
    ['Clock', 'text', '', null, 18, '#ffffff', 'match', [
        [40, 300, [flag, forever(
            set(seconds, mod(get('Time'), 60)),
            either(less(get(seconds), 10), [set(pad, '0')], [set(pad, '')]),
            showText(join(math('floor', divide(get('Time'), 60)), ':', get(pad), get(seconds), '\n', get('Kills'),
                ` / ${GOAL} eliminations`))
        )]]
    ], Object.assign({pin: 'top'}, PANEL)],
    ['Kill feed', 'text', '', null, 12, '#ffffff', 'match', [
        [40, 300, [flag, forever(
            set(feedText, ''),
            set(feedI, 0),
            repeat(length('Feed'), change(feedI, 1), set(feedText, join(get(feedText), item(get(feedI), 'Feed'), '\n'))),
            showText(get(feedText))
        )]]
    ], Object.assign({pin: 'top right'}, PANEL)],
    ['Notice', 'text', '', [0, 70], 20, '#ffd75e', 'match', [
        [40, 300, [flag, forever(either(less(timer, get('Notice until')), [showText(get('Notice'))], [showText('')]))]]
    ]],
    ['Result', 'text', '', [0, 40], 20, '#ffffff', 'result', [[40, 300, [flag, forever(showText(get('Result')))]]], PANEL],
    ['Play again', 'button', 'Play again', [0, -90], 18, '#ff6b3d', 'result', [
        [40, 300, [clicked, ...goScreen('select'), tell('picked')]]
    ]]
];

/* ---------- The match ---------- */

const directorCode = () => scripts([
    [40, 40, [flag, hide]],
    [40, 200, [
        hears('picked'),
        // The camera stands in front of the picked hero
        placeCamera(plus(times(minus(get('Hero number'), 2), SHOWCASE), -110), 120, STAND - 400),
        lookAt(plus(times(minus(get('Hero number'), 2), SHOWCASE), -110), 80, STAND)
    ]],
    [40, 420, [
        hears('start match'),
        set('MaxHP', hero('Hero health')),
        set('Health', get('MaxHP')),
        set('Speed', hero('Hero speed')),
        set('Damage', hero('Hero damage')),
        set('Fire rate', hero('Hero rate')),
        set('Mag', hero('Hero mag')),
        set('Ammo', get('Mag')),
        ...['Reloading', 'Ability at', 'Ult', 'Ult until', 'Kills', 'Deaths', 'Dead'].map(v => set(v, 0)),
        set('Time', MATCH_TIME),
        clear('Feed'),
        ...goScreen('match'),
        set('Playing', 1),
        tell('match begins'),
        ...notice(`Eliminate ${GOAL} bots`),
        until(not(playing),
            wait(1),
            change('Time', -1),
            when(less(get('Ult'), 100), change('Ult', 1)),
            when(less(get('Time'), 1), set('Playing', 0))
        ),
        either(less(get('Kills'), GOAL), [
            set('Result', join('DEFEAT\n\nTime ran out at ', get('Kills'), ` / ${GOAL} eliminations.\nDeaths: `,
                get('Deaths')))
        ], [
            set('Result', join('VICTORY\n\n', get('Hero'), ` got ${GOAL} eliminations with `, get('Time'),
                ' seconds left.\nDeaths: ', get('Deaths')))
        ]),
        tell('match over'),
        wait(0.4),
        placeCamera(0, 900, -1900),
        lookAt(0, 0, 0),
        ...goScreen('result')
    ]],
    [640, 40, [
        hears('match begins'),
        until(not(playing), when(not(less(get('Kills'), GOAL)), set('Playing', 0)))
    ]]
]);

const spot = mine('Player', 'spot');
const spawn = [
    set(spot, random(1, length('Spawn x'))),
    goTo(item(get(spot), 'Spawn x'), 100, item(get(spot), 'Spawn z')),
    setAxis('direction', 0)
];
const reload = [
    set('Reloading', 1),
    wait(pick(isHero(3), 1.6, 1.2)),
    set('Ammo', get('Mag')),
    set('Reloading', 0)
];
const alive = both(playing, same(get('Dead'), 0));

const playerCode = () => scripts([
    [40, 40, [flag, hide, mouseLook(false)]],
    [40, 200, [
        hears('match begins'),
        ...spawn,
        body('character'),
        camera('eyes', 'Player'),
        fov(80),
        mouseLook(true),
        show,
        until(not(playing),
            ['cozier3d_moveWithKeys', {$KEYS: 'WASD', SPEED: times(get('Speed'), not(same(get('Dead'), 1)))}],
            when(both(key('space'), ['cozier3dPhysics_onGround']), ['cozier3dPhysics_jump', {POWER: 9}]),
            set('P x', my('x')),
            set('P z', my('z')),
            when(both(same(get('Dead'), 0), less(get('Health'), 1)),
                set('Dead', 1),
                change('Deaths', 1),
                ...feed(join(get('Bot name'), '  ✕  ', get('Hero'))),
                ...notice('Eliminated. Back in 3…'),
                body('none'),
                wait(3),
                ...spawn,
                set('Health', get('MaxHP')),
                set('Ammo', get('Mag')),
                set('Reloading', 0),
                body('character'),
                set('Dead', 0)
            )
        ),
        mouseLook(false),
        body('none'),
        hide
    ]],
    [640, 40, [
        hears('match begins'),
        wait(0.3), // the click on Deploy isn't a shot
        until(not(playing),
            when(both(both(same(get('Dead'), 0), same(get('Reloading'), 0)), both(mouseDown, more(timer, get('Next shot')))),
                either(more(get('Ammo'), 0), [
                    when(not(both(isHero(1), boosted)), change('Ammo', -1)),
                    set('Next shot', plus(timer, times(get('Fire rate'), pick(both(isHero(1), boosted), 0.5, 1)))),
                    ['cozier3dPhysics_hitLook', {DIST: 4000, P: times(get('Damage'), pick(both(isHero(2), boosted), 1.5, 1))}],
                    tell('fired'),
                    shake(pick(isHero(3), 6, 2), 0.06),
                    when(same(whatHit('object'), 'Bot'),
                        set('Hit until', plus(timer, 0.12)),
                        change('Ult', divide(get('Damage'), 6)),
                        when(more(get('Ult'), 100), set('Ult', 100)))
                ], reload)
            ),
            when(both(key('r'), both(less(get('Ammo'), get('Mag')), same(get('Reloading'), 0))), ...reload)
        )
    ]],
    [640, 700, [
        ['event_whenkeypressed', {$KEY_OPTION: 'e'}],
        when(both(alive, more(timer, get('Ability at'))),
            set('Ability at', plus(timer, hero('Hero cooldown'))),
            when(isHero(1), fov(96), repeat(8, walkSide(0, 1, 26, 0.01)), fov(80)),
            when(isHero(2), change('Health', 60), atMost('Health', 'MaxHP'), ...notice('+60')),
            when(isHero(3), fov(100), repeat(4, walkSide(0, 1, 70, 0.01)), fov(80))
        )
    ]],
    [640, 980, [
        ['event_whenkeypressed', {$KEY_OPTION: 'q'}],
        when(both(alive, not(less(get('Ult'), 100))),
            set('Ult', 0),
            set('Ult until', plus(timer, 6)),
            ...notice(join(hero('Hero ult'), '!')),
            when(isHero(3), tell('storm'), shake(12, 0.4)),
            when(isHero(2), repeat(12, change('Health', 10), atMost('Health', 'MaxHP'), wait(0.5)))
        )
    ]],
    [40, 1300, [
        ['cozier3dPhysics_whenHit'],
        when(both(alive, same(hitInfo('by'), 'Bot')),
            change('Health', minus(0, hitInfo('power'))),
            set('Hurt until', plus(timer, 0.25)),
            shake(7, 0.12)
        )
    ]]
]);

const gunCode = () => scripts([
    [40, 40, [flag, hide]],
    [40, 200, [hears('match begins'), setColor(hero('Hero colors')), holdUp(24, -19, 52), show]],
    [40, 400, [hears('fired'), holdUp(24, -17, 45), wait(0.04), holdUp(24, -19, 52)]],
    [40, 600, [hears('match over'), hide]]
]);

const muzzleCode = () => scripts([
    [40, 40, [flag, hide]],
    [40, 200, [hears('fired'), setColor(hero('Hero colors')), holdUp(24, -15, 76), show, wait(0.03), hide]]
]);

const shockwaveCode = () => {
    const size = mine('Shockwave', 'size');
    return scripts([
        [40, 40, [flag, hide]],
        [40, 200, [
            hears('storm'),
            goTo(get('P x'), 6, get('P z')),
            set(size, 100),
            show,
            repeat(12,
                change(size, 180),
                ['cozier3d_setScale', {$AXIS: 'x', V: get(size)}],
                ['cozier3d_setScale', {$AXIS: 'z', V: get(size)}]
            ),
            hide
        ]]
    ]);
};

/** The showcase on the select screen: the picked hero cheers. */
const showcaseCode = (n, lift) => scripts([
    [40, 40, [flag, goTo((n - 2) * SHOWCASE, lift, STAND), setAxis('direction', 0), body('none')]],
    [40, 220, onScreens('select')],
    [40, 360, [hears('picked'), when(same(get('Hero number'), n), playOnce('victory'))]],
    [40, 480, [hears('match begins'), hide]]
]);

/** The original makes the clones, which hunt you. A beaten bot comes back somewhere else. */
const botCode = () => {
    const v = n => mine('Bot', n);
    const toSpot = [
        set(v('spot'), random(1, length('Bot spawn x'))),
        goTo(plus(item(get(v('spot')), 'Bot spawn x'), random(-80, 80)), 100,
            plus(item(get(v('spot')), 'Bot spawn z'), random(-80, 80)))
    ];
    const hurt = [['cozier3d_showBar', {V: get(v('health')), MAX: BOT_HEALTH, C: '#ff5a4a'}], playOnce('hurt')];
    return scripts([
        [40, 40, [flag, set(v('clone'), 0), hide]],
        [40, 200, [
            hears('match begins'),
            when(same(get(v('clone')), 0), repeat(BOTS, ...toSpot, cloneMe))
        ]],
        [640, 40, [
            asClone,
            set(v('clone'), 1),
            set(v('health'), BOT_HEALTH),
            set(v('next shot'), plus(timer, 2)),
            set(v('side'), 0),
            body('character'),
            show,
            animate,
            until(not(playing),
                set(v('distance'), distanceTo('Player')),
                either(both(same(get('Dead'), 0), less(get(v('distance')), 2600)), [
                    face('Player'),
                    // Strafe one way or the other, and keep some distance
                    when(same(random(1, 60), 1), set(v('side'), random(-1, 1))),
                    walkSide(get(v('side')), more(get(v('distance')), 650), 7),
                    when(both(more(timer, get(v('next shot'))), less(get(v('distance')), 1700)),
                        playOnce('attack'),
                        // Further away, more shots miss
                        when(less(random(1, 100), minus(60, divide(get(v('distance')), 40))),
                            ['cozier3dPhysics_hitLook', {DIST: 2000, P: 5}]),
                        add(my('x'), 'Shot x'),
                        add(my('z'), 'Shot z'),
                        add(plus(my('direction'), random(-3, 3)), 'Shot direction'),
                        add(get(v('distance')), 'Shot length'),
                        set(v('next shot'), plus(timer, plus(1, divide(random(0, 70), 100))))
                    )
                ], [
                    walkSide(0, 1, 3, 0.5),
                    when(or(['cozier3dPhysics_bumpedInto', {$WHAT: 'wall'}], same(random(1, 120), 1)),
                        ['cozier3d_turn', {$WAY: 'right', DEG: random(90, 200)}])
                ]),
                when(less(get(v('health')), 1),
                    change('Kills', 1),
                    ...feed(join(get('Hero'), '  ✕  ', get('Bot name'))),
                    body('none'),
                    unlabel('bar'),
                    playWait('die'),
                    hide,
                    wait(3),
                    ...toSpot,
                    set(v('health'), BOT_HEALTH),
                    body('character'),
                    show
                )
            ),
            deleteMe
        ]],
        [40, 700, [
            ['cozier3dPhysics_whenHit'],
            when(both(same(get(v('clone')), 1), both(same(hitInfo('by'), 'Player'), more(get(v('health')), 0))),
                change(v('health'), minus(0, hitInfo('power'))),
                // A tiny freeze sells the hit
                ['cozier3dAnim_hitStop', {S: 0.06}],
                ...hurt
            )
        ]],
        [40, 1000, [
            hears('storm'),
            when(both(same(get(v('clone')), 1), both(less(distanceTo('Player'), 1100), more(get(v('health')), 0))),
                change(v('health'), -90),
                ['cozier3dAnim_hitStop', {S: 0.15}],
                ...hurt)
        ]],
        [40, 1200, [hears('match over'), when(same(get(v('clone')), 1), deleteMe)]]
    ]);
};

const SHOTS = ['Shot x', 'Shot z', 'Shot direction', 'Shot length'];
const tracerCode = () => {
    const v = n => mine('Tracer', n);
    return scripts([
        [40, 40, [flag, set(v('clone'), 0), hide]],
        [40, 220, [
            hears('match begins'),
            when(same(get(v('clone')), 0),
                until(not(playing),
                    when(more(length('Shot x'), 0),
                        set(v('x'), item(1, 'Shot x')),
                        set(v('z'), item(1, 'Shot z')),
                        set(v('direction'), item(1, 'Shot direction')),
                        set(v('length'), item(1, 'Shot length')),
                        ...SHOTS.map(l => remove(1, l)),
                        cloneMe
                    )
                ),
                ...SHOTS.map(clear)
            )
        ]],
        [640, 40, [
            asClone,
            set(v('clone'), 1),
            goTo(get(v('x')), 110, get(v('z'))),
            setAxis('direction', get(v('direction'))),
            ['cozier3d_setScale', {$AXIS: 'z', V: get(v('length'))}],
            ['cozier3d_moveSteps', {STEPS: divide(get(v('length')), 2)}],
            show,
            wait(0.05),
            deleteMe
        ]]
    ]);
};

/* ---------- Models ---------- */

/** The moves the game plays, from the Animate tab's list, by the name they have there. */
const withMoves = model => {
    const made = [];
    ['idle', 'walk', 'run', 'jump', 'attack', 'hurt', 'die', 'victory'].forEach(kind =>
        made.push(Object.assign(makePreset(Object.assign({}, model, {anims: made}), kind), {name: kind})));
    return Object.assign(model, {anims: made});
};

/* ---------- The map: a plaza at dusk ---------- */

const SIZE = 3200;
const tex = (kind, size) => ({kind, size, turn: 0, fit: 'tile', pixel: false});
const wall = (x, z, sx, sz, sy = 240) => ['Wall', {color: '#3d4357', x, y: sy / 2, z, sx, sy, sz, tex: tex('tiles', 160)}];
const crate = (x, z, size, yaw) => ['Crate',
    {color: '#8a6a4a', x, y: size / 2, z, sx: size, sy: size, sz: size, yaw, tex: tex('planks', size)}];
const neon = (x, z, color) => ['Light post',
    {shape: 'cylinder', color, material: 'glow', x, y: 160, z, sx: 24, sy: 320, sz: 24}];
const MAP = [
    ['Ground', {color: '#2c3040', y: -10, sx: SIZE, sy: 20, sz: SIZE, tex: tex('grid', 200)}],
    wall(0, -SIZE / 2, SIZE, 40, 320),
    wall(0, SIZE / 2, SIZE, 40, 320),
    wall(-SIZE / 2, 0, 40, SIZE, 320),
    wall(SIZE / 2, 0, 40, SIZE, 320),
    // The middle: a block to fight around, with low walls on each side
    ['Tower', {color: '#454c63', x: 0, y: 140, z: -520, sx: 360, sy: 280, sz: 360, tex: tex('tiles', 120)}],
    wall(-700, -300, 320, 30, 110),
    wall(700, -300, 320, 30, 110),
    wall(-380, 520, 30, 320, 110),
    wall(380, 520, 30, 320, 110),
    wall(-1050, -800, 30, 420),
    wall(1050, -800, 30, 420),
    wall(-1050, 700, 420, 30),
    wall(1050, 700, 420, 30),
    crate(-520, -760, 110, 12),
    crate(560, -820, 110, -18),
    crate(0, 160, 120, 45),
    crate(-1200, -60, 120, 8),
    crate(1220, -120, 120, -10),
    crate(-760, 1000, 100, 20),
    crate(760, 1040, 100, -25),
    neon(-1450, -1450, '#ff4fa3'),
    neon(1450, -1450, '#4fd8ff'),
    neon(-1450, 1450, '#4fd8ff'),
    neon(1450, 1450, '#ff4fa3'),
    neon(-190, -330, '#ffb340'),
    neon(190, -330, '#ffb340')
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

/** Make a sprite's own variables, from the names its scripts use. */
const ownVariables = (target, blocks) => {
    blocks.forEach(b => Object.values(b.fields).forEach(f => {
        if (f.name !== 'VARIABLE' || target.variables[f.id] || !f.id.startsWith(variableId(`${target.sprite.name}: `))) {
            return;
        }
        target.createVariable(f.id, f.value, '');
        target.variables[f.id].value = 0;
    }));
};

const ORIGINAL = HEROES.map(h => h.slice());
const LOOKS = [{shirt: '#d8542f', pants: '#2b2f3d', hair: '#1c1a22'}, {shirt: '#3fae6a', pants: '#34405a'},
    {shirt: '#3c78d8', pants: '#23283a', hair: '#e8e2d0'}];

/**
 * Replace the project with the example.
 * @param {VirtualMachine} vm the VM
 * @param {object} [options] your own cast: `heroes` [{name, color, model, size}] in the order of HEROES, and `bot`
 *     {name, model, size}. Models need the moves idle, walk, run, jump, attack, hurt, die and victory.
 * @return {Promise} done
 */
const makeHeroShooter = (vm, options = {}) => {
    const {runtime} = vm;
    const cast = options.heroes || [];
    const bot = options.bot || {};
    const heroes = ORIGINAL.map((h, i) => {
        const own = cast[i] || {};
        return [own.name || h[0]].concat(h.slice(1, 7), [own.color || h[7]], h.slice(8));
    });
    HEROES.splice(0, HEROES.length, ...heroes);
    VARIABLES.Hero = HEROES[0][0];
    VARIABLES['Bot name'] = bot.name || 'Bot';
    clearProject(vm);
    setSpace('3d');
    updateWorld({sky: '#2a2342',
        horizon: '#ff9a6b',
        fogDistance: 7000,
        gravity: 100,
        camera: {mode: 'free', x: -110 - SHOWCASE, y: 120, z: STAND - 400, yaw: 0, pitch: -6}});
    const stage = runtime.getTargetForStage();
    Object.keys(VARIABLES).forEach(name => {
        stage.createVariable(variableId(name), name, '');
        stage.variables[variableId(name)].value = VARIABLES[name];
    });
    LISTS.forEach(name => {
        stage.createVariable(listId(name), name, 'list');
        stage.variables[listId(name)].value = [];
    });
    MESSAGES.forEach(name => stage.createVariable(messageId(name), name, 'broadcast_msg'));

    const give = (target, blocks) => {
        ownVariables(target, blocks);
        return Promise.resolve(vm.shareBlocksToTarget(blocks, target.id)).then(() => target);
    };
    const object = (name, data, code) => made => made
        .then(() => addObject(vm, name, data))
        .then(target => give(target, code()));
    const sized = (data, size) => (size ? Object.assign(data, {sx: size, sy: size, sz: size}) : data);
    const heroModel = i => (cast[i] && cast[i].model) || withMoves(makeCharacter('person', LOOKS[i]));
    // A model of your own stands on its feet: its middle goes up by half its height
    const lift = i => {
        const m = cast[i] && cast[i].model;
        if (!m || !m.size) return 0;
        return Math.round(m.size[1] / 2 * (cast[i].size || 100) / 100);
    };
    const capsule = {shape: 'capsule', w: 70, h: 180, d: 70};
    const map = addFolder('Map');
    let player = null;
    let made = give(stage, stageCode());
    made = MAP.reduce((before, [name, data]) => before
        .then(() => addObject(vm, name, data))
        .then(target => putInFolder(target, map)), made);
    [
        object('Director', {shape: 'sphere', sx: 10, sy: 10, sz: 10, body: 'none', shadow: false}, directorCode),
        ...HEROES.map((h, i) => object(`Hero ${i + 1}`, sized({y: 0, body: 'none', model: heroModel(i)},
            cast[i] && cast[i].size), () => showcaseCode(i + 1, lift(i)))),
        object('Bot', sized({y: 100, body: 'none', model: bot.model || withMoves(makeCharacter('robot')), hitbox: capsule},
            bot.size), botCode),
        object('Tracer', {color: '#ff7a5c', material: 'glow', y: 110, sx: 3, sy: 3, sz: 100, body: 'none', shadow: false},
            tracerCode),
        object('Gun', {color: '#ff6b3d', sx: 6, sy: 8, sz: 40, body: 'none', shadow: false}, gunCode),
        object('Muzzle', {shape: 'sphere',
            color: '#ffd27a',
            material: 'glow',
            sx: 9,
            sy: 9,
            sz: 9,
            body: 'none',
            shadow: false}, muzzleCode),
        object('Shockwave', {shape: 'cylinder',
            color: '#6bb6ff',
            material: 'glow',
            opacity: 45,
            y: 6,
            sx: 100,
            sy: 6,
            sz: 100,
            body: 'none',
            shadow: false}, shockwaveCode)
    ].forEach(step => {
        made = step(made);
    });
    SCREEN.forEach(([name, kind, text, where, size, color, screens, code, look]) => {
        made = made
            .then(() => addHudSprite(vm, 'text'))
            .then(target => {
                vm.renameSprite(target.id, name);
                editHud(vm, target, Object.assign(kind === 'button' ? {kind, text, size, color: '#ffffff', back: color} :
                    {kind, text, size, color}, where ? {pin: 'none'} : null, look));
                if (where) target.setXY(where[0], where[1]);
                return give(target, scripts([[40, 40, onScreens(screens)], ...code]));
            });
    });
    return made
        .then(() => addObject(vm, 'Player', {y: 100, z: 1300, body: 'none', model: heroModel(0), hitbox: capsule}))
        .then(target => {
            player = target;
            return give(target, playerCode());
        })
        .then(() => {
            // Adding sprites deletes messages that no block uses yet: now every block is there
            MESSAGES.forEach(name => {
                if (!stage.variables[messageId(name)]) stage.createVariable(messageId(name), name, 'broadcast_msg');
            });
            vm.setEditingTarget(player.id);
            setSelected(player.id);
            vm.emitWorkspaceUpdate();
            runtime.emitProjectChanged();
            touch();
        });
};

export {makeHeroShooter};

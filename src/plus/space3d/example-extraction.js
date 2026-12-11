/**
 * Example: Dustfall, a top-down extraction shooter. Everything in it is ordinary objects, HUD sprites, lists and
 * blocks, to read and change. Who does what:
 * - Stage: the game's data (characters, items, map spots) and your progress (coins, characters, stash)
 * - Menu sprites: the main menu, modes, gacha, characters and stash screens, all HUD buttons and text
 * - Exit: runs a raid (the clock, the extraction pad, winning and losing)
 * - Player and Player 2: walk, aim, shoot, heal; Ring and Ring 2 glow in their character's color under them
 * - Guard and Raider: the original makes the clones, the clones hunt the players
 * - Loot: crates to pick up; Tracer: the lines of shots; Focus: what the camera looks down at
 * They talk through messages: "show screen", "start raid", "raid begins" and "raid over".
 */
import {makeCharacter} from './characters';
import {makePreset} from './rig';
import {listId, messageId, scripts, variableId} from './code';
import {HUD_ID} from './blocks';
import {editHud} from './hud';
import {addFolder, addHudSprite, addObject, getFolders, putInFolder, removeFolder, setSelected, setSpace, touch, updateWorld} from
    './state';

const BAG = 8; // what a backpack holds
const RAID_TIME = 150;
const PULL_COST = 100;
const PANEL = {back: 'rgba(16, 19, 26, 0.72)'}; // text on a dark card stays readable over the sand

/* ---------- The game's data ---------- */

// Name, rarity, health, speed, damage, color
const CHARACTERS = [
    ['Rook', 'Common', 100, 9, 20, '#9aa6bb'],
    ['Wren', 'Common', 85, 11, 18, '#59c06a'],
    ['Juno', 'Rare', 125, 9, 24, '#4c8dff'],
    ['Kestrel', 'Rare', 90, 12, 27, '#33c3d6'],
    ['Vesper', 'Epic', 110, 11, 33, '#b36bff'],
    ['Solace', 'Legendary', 150, 12, 40, '#ffb340']
];
// Name, coins it sells for, color, how many in the loot table (more = found more often)
const ITEMS = [
    ['Scrap', 15, '#9aa3b2', 7],
    ['Wires', 25, '#d98c3a', 5],
    ['Battery', 45, '#59c06a', 3],
    ['Medkit', 30, '#ff6b6b', 2],
    ['Gold bar', 90, '#ffd75e', 2],
    ['Data drive', 160, '#33c3d6', 1]
];

const LOOT_SPOTS = [[-700, -660], [-780, -560], [650, -620], [740, -480], [0, -40], [-160, -300], [220, -320],
    [-1200, 600], [1200, 700], [-620, 900], [660, 960], [-1250, -500], [1250, -380], [-420, -420], [420, -330],
    [0, 360], [-900, -1220], [900, -1250], [-520, 250], [560, 120], [-1250, 1150], [1250, 1150], [0, -1250],
    [-1150, 100], [1150, 60]];
const GUARD_SPOTS = [[-650, -650], [700, -560], [0, -300], [-1150, -1150], [1150, -1100], [-1200, 300], [1200, 250],
    [-400, -800], [450, -900], [0, -1000], [-900, 600], [950, 600]];
const RAIDER_SPOTS = [[-1300, -1300], [1300, -1300], [-1300, 0], [1300, 0]];
// Where the way out can be, and what the screen calls it
const EXITS = [[-1220, -1230, 'north-west'], [1220, -1230, 'north-east'], [-1250, -220, 'west'],
    [1250, -260, 'east']];

const VARIABLES = {'Screen': 'menu',
    'Mode': 'solo',
    'Coins': 300,
    'Ready': 0,
    'Character': 'Rook',
    'Character number': 1,
    'MaxHP': 100,
    'Speed': 9,
    'Damage': 20,
    'Health': 0,
    'Health2': 0,
    'Raiding': 0,
    'Time': RAID_TIME,
    'Extracting': 0,
    'Won': 0,
    'Why': '',
    'Result': '',
    'Carry': 0,
    'Kills': 0,
    'Exit x': 0,
    'Exit z': 0,
    'Exit name': '',
    'Message': '',
    'Notice': '',
    'Notice until': 0,
    'Last pull': '',
    'Pull color': '#ffffff',
    'P1 x': 0,
    'P1 z': 0,
    'P2 x': 0,
    'P2 z': 0};
const LISTS = ['Owned', 'Stash', 'Backpack', 'Character names', 'Character rarity', 'Character health',
    'Character speed', 'Character damage', 'Character color', 'Item names', 'Item values', 'Item colors', 'Loot table',
    'Loot x', 'Loot z', 'Guard x', 'Guard z', 'Raider x', 'Raider z', 'Exit spots x', 'Exit spots z', 'Exit names',
    'Shot x', 'Shot z', 'Shot direction', 'Shot length', 'Shot color', 'Drop x', 'Drop z', 'Drop kind'];
const MESSAGES = ['show screen', 'start raid', 'raid begins', 'raid over'];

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
const itemNumber = (thing, list) => ['data_itemnumoflist', {ITEM: thing, $LIST: list}];
const length = list => ['data_lengthoflist', {$LIST: list}];
const has = (list, thing) => ['data_listcontainsitem', {ITEM: thing, $LIST: list}];
const add = (thing, list) => ['data_addtolist', {ITEM: thing, $LIST: list}];
const remove = (index, list) => ['data_deleteoflist', {INDEX: index, $LIST: list}];
const clear = list => ['data_deletealloflist', {$LIST: list}];
const replace = (index, list, thing) => ['data_replaceitemoflist', {INDEX: index, $LIST: list, ITEM: thing}];

const my = axis => ['cozier3d_position', {$AXIS: axis}];
const goTo = (x, y, z) => ['cozier3d_goTo', {X: x, Y: y, Z: z}];
const distanceTo = name => ['cozier3d_distanceTo', typeof name === 'string' ? {'@OBJ:objects': name} : {OBJ: name}];
const face = name => ['cozier3d_pointTowards', typeof name === 'string' ? {'@OBJ:objects': name} : {OBJ: name}];
const setAxis = (axis, v) => ['cozier3d_setAxis', {$AXIS: axis, V: v}];
const setColor = c => ['cozier3d_setColor', {C: c}];
const label = text => ['cozier3d_showLabel', {TEXT: text}];
const unlabel = what => ['cozier3d_hideAbove', {$WHAT: what}];
const walk = (ahead, speed, secs = 0.2) => ['cozier3dPhysics_walk', {X: 0, Z: ahead, $VIEW: 'me', SPEED: speed, SECS: secs}];
const body = kind => ['cozier3dPhysics_setBody', {$BODY: kind}];
const hitInfo = what => ['cozier3dPhysics_hitInfo', {$WHAT: what}];
const whatHit = what => ['cozier3dPhysics_whatHit', {$WHAT: what}];
const playOnce = name => ['cozier3dAnim_playOnce', {'@ANIM:anims': name}];
const playWait = name => ['cozier3dAnim_playWait', {'@ANIM:anims': name}];
const animate = ['cozier3dAnim_auto', {'@IDLE:anims': 'idle', '@WALK:anims': 'walk', '@RUN:anims': 'run', '@AIR:anims': 'jump'}];
const showText = text => [`${HUD_ID}_setText`, {TEXT: text}];
const hudColor = c => [`${HUD_ID}_setColor`, {C: c}];
const duo = same(get('Mode'), 'duo');

/** Show a short line in the middle of the screen. */
const notice = text => [set('Notice', text), set('Notice until', plus(timer, 1.6))];

/** Draw a shot as a line from where I stand, the way I face, as far as it went. */
const tracer = color => [
    add(my('x'), 'Shot x'),
    add(my('z'), 'Shot z'),
    add(my('direction'), 'Shot direction'),
    add(whatHit('distance'), 'Shot length'),
    add(color, 'Shot color')
];

/* ---------- Stage: data and progress ---------- */

const fill = (list, values) => [clear(list), ...values.map(v => add(v, list))];

const stageCode = () => scripts([
    [40, 40, [
        flag,
        set('Raiding', 0),
        ...fill('Character names', CHARACTERS.map(c => c[0])),
        ...fill('Character rarity', CHARACTERS.map(c => c[1])),
        ...fill('Character health', CHARACTERS.map(c => c[2])),
        ...fill('Character speed', CHARACTERS.map(c => c[3])),
        ...fill('Character damage', CHARACTERS.map(c => c[4])),
        ...fill('Character color', CHARACTERS.map(c => c[5])),
        ...fill('Item names', ITEMS.map(i => i[0])),
        ...fill('Item values', ITEMS.map(i => i[1])),
        ...fill('Item colors', ITEMS.map(i => i[2])),
        ...fill('Loot table', [].concat(...ITEMS.map(i => Array(i[3]).fill(i[0])))),
        ...fill('Loot x', LOOT_SPOTS.map(p => p[0])),
        ...fill('Loot z', LOOT_SPOTS.map(p => p[1])),
        ...fill('Guard x', GUARD_SPOTS.map(p => p[0])),
        ...fill('Guard z', GUARD_SPOTS.map(p => p[1])),
        ...fill('Raider x', RAIDER_SPOTS.map(p => p[0])),
        ...fill('Raider z', RAIDER_SPOTS.map(p => p[1])),
        ...fill('Exit spots x', EXITS.map(p => p[0])),
        ...fill('Exit spots z', EXITS.map(p => p[1])),
        ...fill('Exit names', EXITS.map(p => p[2])),
        ...['Backpack', 'Shot x', 'Shot z', 'Shot direction', 'Shot length', 'Shot color', 'Drop x', 'Drop z',
            'Drop kind'].map(clear),
        // Your progress stays in the project: only a new game starts it over
        when(not(same(get('Ready'), 1)),
            set('Coins', 300),
            ...fill('Owned', ['Rook']),
            set('Character', 'Rook'),
            set('Character number', 1),
            ...fill('Stash', ITEMS.map(() => 0)),
            set('Ready', 1)
        ),
        set('Screen', 'menu'),
        tell('show screen')
    ]]
]);

/* ---------- Menus ---------- */

/** Show me on these screens only. */
const onScreens = (screens, extra) => [
    hears('show screen'),
    either(extra ? both(contains(screens, get('Screen')), extra) : contains(screens, get('Screen')), [show], [hide])
];

const goScreen = screen => [set('Screen', screen), tell('show screen')];

const startRaid = mode => [
    clicked,
    set('Mode', mode),
    tell('start raid')
];

const pickCharacter = step => [
    clicked,
    set('Character number', plus(['operator_mod', {NUM1: plus(minus(get('Character number'), 1), plus(step,
        length('Owned'))),
    NUM2: length('Owned')}], 1)),
    set('Character', item(get('Character number'), 'Owned'))
];

const C = 'Character number';
const at = mine('Card', 'i');
const stashI = mine('Stash text', 'i');
const stashText = mine('Stash text', 'text');
const stashWorth = mine('Stash text', 'worth');
const sellI = mine('Sell all', 'i');
const roll = mine('Pull', 'roll');
const pulled = mine('Pull', 'pulled');
const ALL = 'menu modes gacha chars stash';

// Name, kind, text, where, size, color, screens, more scripts
const SCREEN = [
    ['Title', 'text', 'DUSTFALL', [0, 120], 46, '#ffd75e', 'menu', []],
    ['Tagline', 'text', 'Get in. Grab the loot. Get out.', [0, 78], 16, '#ffffff', 'menu', []],
    ['Coins', 'text', 'Coins: 300', [170, 160], 16, '#ffd75e', ALL, [
        [40, 300, [flag, forever(showText(join('Coins: ', get('Coins'))))]]
    ]],
    ['Play', 'button', 'Play', [0, 20], 20, '#4c8dff', 'menu', [[40, 300, [clicked, ...goScreen('modes')]]]],
    ['Characters', 'button', 'Characters', [0, -30], 16, '#3d4557', 'menu', [[40, 300, [clicked, ...goScreen('chars')]]]],
    ['Gacha', 'button', 'Gacha', [0, -74], 16, '#3d4557', 'menu', [[40, 300, [clicked, ...goScreen('gacha')]]]],
    ['Stash', 'button', 'Stash', [0, -118], 16, '#3d4557', 'menu', [[40, 300, [clicked, ...goScreen('stash')]]]],
    ['Back', 'button', 'Back', [0, -150], 16, '#3d4557', 'modes gacha chars stash', [
        [40, 300, [clicked, ...goScreen('menu')]]
    ]],

    ['Modes title', 'text', 'Choose a mode', [0, 130], 30, '#ffffff', 'modes', []],
    ['Solo', 'button', 'Solo', [-150, 60], 18, '#4c8dff', 'modes', [[40, 300, startRaid('solo')]]],
    ['Vs bots', 'button', 'Vs bots', [0, 60], 18, '#b36bff', 'modes', [[40, 300, startRaid('bots')]]],
    ['2 players', 'button', '2 players', [150, 60], 18, '#59c06a', 'modes', [[40, 300, startRaid('duo')]]],
    ['Mode info', 'text', 'Solo: you against the guards.\nVs bots: rival raiders hunt you, with better loot.\n' +
        '2 players: two of you on one keyboard.\n\nPlayer 1: WASD, aim with the mouse,\nclick or space to shoot, ' +
        'Q to heal\nPlayer 2: arrow keys, Enter to shoot, P to heal', [0, -45], 12, '#dfe6f2', 'modes', [], PANEL],

    ['Gacha title', 'text', 'Gacha', [0, 130], 30, '#ffffff', 'gacha', []],
    ['Gacha text', 'text', '', [0, 50], 14, '#dfe6f2', 'gacha', [
        [40, 300, [flag, forever(showText(join(`One pull costs ${PULL_COST} coins.\n`,
            'Common 60%   Rare 30%   Epic 8%   Legendary 2%\nA character you have gives 30 coins back.')))]]
    ], PANEL],
    ['Pull result', 'text', '', [0, -20], 20, '#ffffff', 'gacha', [
        [40, 300, [flag, forever(showText(get('Last pull')), hudColor(get('Pull color')))]]
    ], PANEL],
    ['Pull', 'button', `Pull (${PULL_COST} coins)`, [0, -80], 18, '#ffb340', 'gacha', [[40, 300, [
        clicked,
        either(less(get('Coins'), PULL_COST), [
            set('Last pull', 'Not enough coins. Extract some loot and sell it.'),
            set('Pull color', '#ff8a7a')
        ], [
            change('Coins', -PULL_COST),
            set(roll, random(1, 100)),
            // Common 1-2, rare 3-4, epic 5, legendary 6
            either(less(get(roll), 61), [set(pulled, random(1, 2))], [
                either(less(get(roll), 91), [set(pulled, random(3, 4))], [
                    either(less(get(roll), 99), [set(pulled, 5)], [set(pulled, 6)])
                ])
            ]),
            set('Pull color', item(get(pulled), 'Character color')),
            either(has('Owned', item(get(pulled), 'Character names')), [
                change('Coins', 30),
                set('Last pull', join(item(get(pulled), 'Character names'), ' (', item(get(pulled), 'Character rarity'),
                    ') again: +30 coins'))
            ], [
                add(item(get(pulled), 'Character names'), 'Owned'),
                set('Last pull', join('New: ', item(get(pulled), 'Character names'), ' (',
                    item(get(pulled), 'Character rarity'), ')!'))
            ])
        ])
    ]]]],

    ['Characters title', 'text', 'Characters', [0, 130], 30, '#ffffff', 'chars', []],
    ['Card', 'text', '', [0, 15], 18, '#ffffff', 'chars', [
        [40, 300, [flag, forever(
            set(at, itemNumber(get('Character'), 'Character names')),
            showText(join(get('Character'), '\n', item(get(at), 'Character rarity'), '\n\nHealth ',
                item(get(at), 'Character health'), '   Speed ', item(get(at), 'Character speed'), '   Damage ',
                item(get(at), 'Character damage'), '\n\n', get(C), ' of ', length('Owned'), ' owned')),
            hudColor(item(get(at), 'Character color'))
        )]]
    ], PANEL],
    ['Previous', 'button', '<', [-120, -100], 20, '#3d4557', 'chars', [[40, 300, pickCharacter(-1)]]],
    ['Next', 'button', '>', [120, -100], 20, '#3d4557', 'chars', [[40, 300, pickCharacter(1)]]],

    ['Stash title', 'text', 'Stash', [0, 130], 30, '#ffffff', 'stash', []],
    ['Stash text', 'text', '', [0, 30], 16, '#dfe6f2', 'stash', [
        [40, 300, [flag, forever(
            set(stashText, ''),
            set(stashWorth, 0),
            set(stashI, 0),
            repeat(length('Item names'),
                change(stashI, 1),
                when(more(item(get(stashI), 'Stash'), 0),
                    set(stashText, join(get(stashText), item(get(stashI), 'Item names'), '  x',
                        item(get(stashI), 'Stash'), '\n')),
                    change(stashWorth, times(item(get(stashI), 'Stash'), item(get(stashI), 'Item values')))
                )
            ),
            either(same(get(stashWorth), 0), [showText('Nothing yet. Extract loot from a raid.')],
                [showText(join(get(stashText), '\nWorth ', get(stashWorth), ' coins'))])
        )]]
    ], PANEL],
    ['Sell all', 'button', 'Sell all', [0, -100], 18, '#ffb340', 'stash', [[40, 300, [
        clicked,
        set(sellI, 0),
        repeat(length('Item names'),
            change(sellI, 1),
            change('Coins', times(item(get(sellI), 'Stash'), item(get(sellI), 'Item values'))),
            replace(get(sellI), 'Stash', 0)
        )
    ]]]],

    /* In a raid */
    ['Health bar', 'bar', '', null, 16, '#59c06a', 'raid', [
        [40, 300, [flag, forever(['cozier3dHud_setBar', {V: get('Health'), MAX: get('MaxHP')}])]]
    ], {pin: 'bottom left', width: 180}],
    ['Health bar 2', 'bar', '', null, 16, '#4c8dff', 'raid', [
        [40, 300, [flag, forever(['cozier3dHud_setBar', {V: get('Health2'), MAX: get('MaxHP')}])]]
    ], {pin: 'bottom right', width: 180}, duo],
    ['Raid info', 'text', '', null, 15, '#ffffff', 'raid', [
        [40, 300, [flag, forever(showText(join('Time ', get('Time'), '    Bag ', length('Backpack'), `/${BAG}`,
            '    Worth ', get('Carry'), '    Kills ', get('Kills'), '\nWay out: ', get('Exit name'))))]]
    ], Object.assign({pin: 'top left'}, PANEL)],
    ['Notice', 'text', '', [0, 95], 22, '#ffd75e', 'raid', [
        [40, 300, [flag, forever(either(same(get('Message'), ''),
            [either(less(timer, get('Notice until')), [showText(get('Notice'))], [showText('')])],
            [showText(get('Message'))]))]]
    ]],

    ['Result', 'text', '', [0, 50], 22, '#ffffff', 'result', [
        [40, 300, [flag, forever(showText(get('Result')))]]
    ], PANEL],
    ['Continue', 'button', 'Continue', [0, -80], 18, '#4c8dff', 'result', [[40, 300, [clicked, ...goScreen('menu')]]]]
];

/* ---------- The raid ---------- */

const pad = 150; // how close to the middle of the way out counts as on it

const exitCode = () => scripts([
    [40, 40, [flag, hide]],
    [40, 220, [
        hears('start raid'),
        set('Screen', 'raid'),
        tell('show screen'),
        set('MaxHP', item(itemNumber(get('Character'), 'Character names'), 'Character health')),
        set('Speed', item(itemNumber(get('Character'), 'Character names'), 'Character speed')),
        set('Damage', item(itemNumber(get('Character'), 'Character names'), 'Character damage')),
        set('Health', get('MaxHP')),
        either(duo, [set('Health2', get('MaxHP'))], [set('Health2', 0)]),
        clear('Backpack'),
        set('Carry', 0),
        set('Kills', 0),
        set('Time', RAID_TIME),
        set('Extracting', 0),
        set('Message', ''),
        set(mine('Exit', 'spot'), random(1, length('Exit spots x'))),
        set('Exit x', item(get(mine('Exit', 'spot')), 'Exit spots x')),
        set('Exit z', item(get(mine('Exit', 'spot')), 'Exit spots z')),
        set('Exit name', item(get(mine('Exit', 'spot')), 'Exit names')),
        goTo(get('Exit x'), 4, get('Exit z')),
        show,
        set('Raiding', 1),
        tell('raid begins'),
        ...notice(join('Find the way out: ', get('Exit name'))),
        until(same(get('Raiding'), 0),
            wait(0.1),
            set(mine('Exit', 'alive'), plus(more(get('Health'), 0), times(duo, more(get('Health2'), 0)))),
            set(mine('Exit', 'on pad'), plus(
                times(more(get('Health'), 0), less(distanceTo('Player'), pad)),
                times(times(duo, more(get('Health2'), 0)), less(distanceTo('Player 2'), pad))
            )),
            either(both(more(get(mine('Exit', 'on pad')), 0),
                same(get(mine('Exit', 'on pad')), get(mine('Exit', 'alive')))), [
                change('Extracting', 0.1),
                set('Message', join('Extracting... ', ['operator_mathop', {$OPERATOR: 'ceiling',
                    NUM: minus(3, get('Extracting'))}])),
                when(more(get('Extracting'), 2.95), set('Won', 1), set('Raiding', 0))
            ], [
                set('Extracting', 0),
                set('Message', '')
            ]),
            when(same(get(mine('Exit', 'alive')), 0),
                set('Won', 0), set('Why', 'You went down.'), set('Raiding', 0)),
            when(less(get('Time'), 1),
                set('Won', 0), set('Why', 'Time ran out.'), set('Raiding', 0))
        ),
        set('Message', ''),
        either(same(get('Won'), 1), [
            // Everything in the backpack goes to the stash
            repeat(length('Backpack'),
                set(mine('Exit', 'i'), itemNumber(item(1, 'Backpack'), 'Item names')),
                replace(get(mine('Exit', 'i')), 'Stash', plus(item(get(mine('Exit', 'i')), 'Stash'), 1)),
                remove(1, 'Backpack')
            ),
            change('Coins', times(get('Kills'), 10)),
            set('Result', join('Extracted!\n\nLoot worth ', get('Carry'), ' coins is in your stash.\n', 'Kills: ',
                get('Kills'), ' (+', times(get('Kills'), 10), ' coins)'))
        ], [
            clear('Backpack'),
            set('Result', join(get('Why'), '\n\nThe loot in your backpack is lost.'))
        ]),
        hide,
        tell('raid over'),
        wait(0.5),
        set('Screen', 'result'),
        tell('show screen')
    ]],
    [640, 40, [
        hears('raid begins'),
        until(same(get('Raiding'), 0),
            wait(1),
            change('Time', -1)
        )
    ]]
]);

/** Player 2 and what goes with them only play in 2 player mode. */
const onlyIn = (name, steps) => (name === 'Player' ? steps : [when(duo, ...steps)]);

/** Player 1 or 2: keys, health variable, the other player and how they aim. */
const playerCode = ({name, keys, health, shoot, heal, mouse, start, spot}) => scripts([
    [40, 40, [flag, hide, unlabel('label')]],
    [40, 220, [
        hears('raid begins'),
        ...onlyIn(name, [
            goTo(start, 100, 1000),
            setAxis('direction', 0),
            body('character'),
            show,
            animate,
            label(name === 'Player' ? get('Character') : 'Player 2'),
            until(or(same(get('Raiding'), 0), less(get(health), 1)),
                ['cozier3d_moveWithKeys', {$KEYS: keys, SPEED: get('Speed')}],
                ...(mouse ? [when(not(duo), face('_mouse_'))] : []),
                set(spot[0], my('x')),
                set(spot[1], my('z'))
            ),
            when(less(get(health), 1),
                unlabel('label'),
                body('none'),
                playWait('die')
            )
        ])
    ]],
    [640, 40, [
        hears('raid begins'),
        wait(0.3), // the click that started the raid isn't a shot
        until(same(get('Raiding'), 0),
            when(both(more(get(health), 0), mouse ? or(mouseDown, key(shoot)) : key(shoot)),
                ['cozier3dPhysics_hitLook', {DIST: 1100, P: get('Damage')}],
                ...tracer(name === 'Player' ? item(itemNumber(get('Character'), 'Character names'), 'Character color') :
                    '#7fb2ff'),
                playOnce('attack'),
                wait(0.22)
            )
        )
    ]],
    [640, 560, [
        ['event_whenkeypressed', {$KEY_OPTION: heal}],
        when(both(both(same(get('Raiding'), 1), more(get(health), 0)), both(has('Backpack', 'Medkit'),
            less(get(health), get('MaxHP')))),
        remove(itemNumber('Medkit', 'Backpack'), 'Backpack'),
        change('Carry', -30),
        change(health, 50),
        when(more(get(health), get('MaxHP')), set(health, get('MaxHP'))),
        ...notice('Healed')
        )
    ]],
    [40, 900, [
        ['cozier3dPhysics_whenHit'],
        when(both(same(get('Raiding'), 1), or(same(hitInfo('by'), 'Guard'), same(hitInfo('by'), 'Raider'))),
            change(health, minus(0, hitInfo('power'))),
            ['cozier3dCamera_shake', {V: 8, SECS: 0.15}],
            playOnce('hurt')
        )
    ]],
    [40, 1180, [hears('raid over'), unlabel('label'), body('none'), hide]]
]);

const ringCode = (player, health, color) => scripts([
    [40, 40, [flag, hide]],
    [40, 200, [
        hears('raid begins'),
        ...onlyIn(player, [
            setColor(color),
            show,
            until(or(same(get('Raiding'), 0), less(get(health), 1)),
                goTo(get(player === 'Player' ? 'P1 x' : 'P2 x'), 3, get(player === 'Player' ? 'P1 z' : 'P2 z'))),
            hide
        ])
    ]]
]);

const focusCode = () => scripts([
    [40, 40, [
        flag,
        hide,
        goTo(0, 0, 0),
        ['cozier3dCamera_follow', {'$MODE': 'top-down', '@OBJ:targets': 'Focus'}],
        ['cozier3dCamera_setAngle', {V: 48}],
        ['cozier3dCamera_setDistance', {V: 2100}],
        forever(when(same(get('Raiding'), 0), ['cozier3dCamera_turnCamera', {V: 0.08}]))
    ]],
    [40, 420, [
        hears('raid begins'),
        // The keys move you the way the camera looks: straight up the screen
        ['cozier3dCamera_turnCamera', {V: minus(0, ['cozier3dCamera_cameraProp', {$PROP: 'direction'}])}],
        ['cozier3dCamera_setAngle', {V: 62}],
        until(same(get('Raiding'), 0),
            either(both(duo, both(more(get('Health'), 0), more(get('Health2'), 0))), [
                goTo(divide(plus(get('P1 x'), get('P2 x')), 2), 0, divide(plus(get('P1 z'), get('P2 z')), 2)),
                ['cozier3dCamera_setDistance', {V: plus(1150, times(distanceTo('Player'), 1.3))}]
            ], [
                ['cozier3dCamera_setDistance', {V: 1150}],
                either(more(get('Health'), 0), [goTo(get('P1 x'), 0, get('P1 z'))], [goTo(get('P2 x'), 0, get('P2 z'))])
            ])
        )
    ]],
    [640, 420, [
        hears('raid over'),
        wait(1.5),
        goTo(0, 0, 0),
        ['cozier3dCamera_setAngle', {V: 48}],
        ['cozier3dCamera_setDistance', {V: 2100}]
    ]]
]);

/** Guards and rival raiders: one original makes the clones, which hunt the closest player. */
const hunterCode = ({name, count, spots, health, range, keepAway, speed, power, every, drops, color}) => {
    const v = n => mine(name, n);
    const ok = (who, hp) => both(same(get(v('target')), who), more(get(hp), 0));
    return scripts([
        [40, 40, [flag, set(v('clone'), 0), hide]],
        [40, 220, [
            hears('raid begins'),
            when(same(get(v('clone')), 0),
                repeat(count,
                    set(v('spot'), random(1, length(`${spots} x`))),
                    goTo(plus(item(get(v('spot')), `${spots} x`), random(-60, 60)), 100,
                        plus(item(get(v('spot')), `${spots} z`), random(-60, 60))),
                    setAxis('direction', random(0, 359)),
                    cloneMe
                )
            )
        ]],
        [640, 40, [
            asClone,
            set(v('clone'), 1),
            set(v('health'), health),
            set(v('next shot'), plus(timer, 1)),
            body('character'),
            show,
            animate,
            ...(name === 'Raider' ? [label('Rival')] : []),
            until(or(less(get(v('health')), 1), same(get('Raiding'), 0)),
                // The closest player still standing
                set(v('target'), 'Player'),
                when(both(duo, more(get('Health2'), 0)),
                    when(or(less(get('Health'), 1), less(distanceTo('Player 2'), distanceTo('Player'))),
                        set(v('target'), 'Player 2'))),
                set(v('distance'), distanceTo(get(v('target')))),
                either(both(or(ok('Player', 'Health'), ok('Player 2', 'Health2')), less(get(v('distance')), range)), [
                    face(get(v('target'))),
                    either(more(get(v('distance')), keepAway), [walk(1, speed)], [walk(0, speed)]),
                    when(both(more(timer, get(v('next shot'))), less(get(v('distance')), 900)),
                        ['cozier3dPhysics_hitLook', {DIST: 1000, P: power}],
                        ...tracer(color),
                        playOnce('attack'),
                        set(v('next shot'), plus(timer, plus(every, divide(random(0, 40), 100))))
                    )
                ], [
                    // Nobody near: wander
                    walk(1, speed / 3, 0.5),
                    when(or(['cozier3dPhysics_bumpedInto', {$WHAT: 'wall'}], same(random(1, 150), 1)),
                        ['cozier3d_turn', {$WAY: 'right', DEG: random(90, 200)}])
                ])
            ),
            when(less(get(v('health')), 1),
                change('Kills', 1),
                body('none'),
                unlabel('bar'),
                unlabel('label'),
                // What it carried falls on the ground
                repeat(drops,
                    add(plus(my('x'), random(-50, 50)), 'Drop x'),
                    add(plus(my('z'), random(-50, 50)), 'Drop z'),
                    add(name === 'Raider' ? item(random(4, 6), 'Item names') : item(random(1, length('Loot table')),
                        'Loot table'), 'Drop kind')
                ),
                playWait('die')
            ),
            deleteMe
        ]],
        [40, 700, [
            ['cozier3dPhysics_whenHit'],
            when(both(same(get(v('clone')), 1), or(same(hitInfo('by'), 'Player'), same(hitInfo('by'), 'Player 2'))),
                change(v('health'), minus(0, hitInfo('power'))),
                ['cozier3d_showBar', {V: get(v('health')), MAX: health, C: '#ff6b57'}],
                playOnce('hurt')
            )
        ]],
        [40, 1000, [hears('raid over'), when(same(get(v('clone')), 1), deleteMe)]]
    ]);
};

const lootCode = () => {
    const v = n => mine('Loot', n);
    const takeKind = (kind, x, z) => [
        set(v('kind'), kind),
        setColor(item(itemNumber(get(v('kind')), 'Item names'), 'Item colors')),
        goTo(x, 30, z),
        cloneMe
    ];
    const near = (who, hp) => both(more(get(hp), 0), less(distanceTo(who), 90));
    return scripts([
        [40, 40, [flag, set(v('clone'), 0), hide]],
        [40, 220, [
            hears('raid begins'),
            when(same(get(v('clone')), 0),
                repeat(20,
                    set(v('spot'), random(1, length('Loot x'))),
                    ...takeKind(item(random(1, length('Loot table')), 'Loot table'),
                        plus(item(get(v('spot')), 'Loot x'), random(-40, 40)),
                        plus(item(get(v('spot')), 'Loot z'), random(-40, 40)))
                ),
                // Loot dropped by the ones you beat
                until(same(get('Raiding'), 0),
                    when(more(length('Drop x'), 0),
                        ...takeKind(item(1, 'Drop kind'), item(1, 'Drop x'), item(1, 'Drop z')),
                        remove(1, 'Drop x'),
                        remove(1, 'Drop z'),
                        remove(1, 'Drop kind')
                    )
                ),
                clear('Drop x'),
                clear('Drop z'),
                clear('Drop kind')
            )
        ]],
        [640, 40, [
            asClone,
            set(v('clone'), 1),
            show,
            label(get(v('kind'))),
            until(same(get('Raiding'), 0),
                ['cozier3d_turn', {$WAY: 'right', DEG: 2}],
                when(or(near('Player', 'Health'), both(duo, near('Player 2', 'Health2'))),
                    either(less(length('Backpack'), BAG), [
                        add(get(v('kind')), 'Backpack'),
                        change('Carry', item(itemNumber(get(v('kind')), 'Item names'), 'Item values')),
                        ...notice(join('+ ', get(v('kind')))),
                        deleteMe
                    ], [
                        when(more(timer, get('Notice until')), ...notice('Backpack full'))
                    ])
                )
            ),
            deleteMe
        ]]
    ]);
};

const tracerCode = () => {
    const v = n => mine('Tracer', n);
    return scripts([
        [40, 40, [flag, set(v('clone'), 0), hide]],
        [40, 220, [
            hears('raid begins'),
            when(same(get(v('clone')), 0),
                until(same(get('Raiding'), 0),
                    when(more(length('Shot x'), 0),
                        set(v('x'), item(1, 'Shot x')),
                        set(v('z'), item(1, 'Shot z')),
                        set(v('direction'), item(1, 'Shot direction')),
                        set(v('length'), item(1, 'Shot length')),
                        set(v('color'), item(1, 'Shot color')),
                        ...['Shot x', 'Shot z', 'Shot direction', 'Shot length', 'Shot color'].map(l => remove(1, l)),
                        cloneMe
                    )
                )
            )
        ]],
        [640, 40, [
            asClone,
            set(v('clone'), 1),
            goTo(get(v('x')), 95, get(v('z'))),
            setAxis('direction', get(v('direction'))),
            ['cozier3d_setScale', {$AXIS: 'z', V: get(v('length'))}],
            ['cozier3d_moveSteps', {STEPS: divide(get(v('length')), 2)}],
            setColor(get(v('color'))),
            show,
            wait(0.05),
            deleteMe
        ]]
    ]);
};

/* ---------- Models ---------- */

/** A few moves from the Animate tab's list, by the name they have there. */
const withMoves = model => {
    const made = [];
    ['idle', 'walk', 'run', 'jump', 'attack', 'hurt', 'die'].forEach(kind =>
        made.push(Object.assign(makePreset(Object.assign({}, model, {anims: made}), kind), {name: kind})));
    return Object.assign(model, {anims: made});
};

/* ---------- The map ---------- */

const SIZE = 3000;
const tex = (kind, size) => ({kind, size, turn: 0, fit: 'tile', pixel: false});
const wall = (x, z, sx, sz) => ['Wall', {color: '#9b8f7a', x, y: 100, z, sx, sy: 200, sz, tex: tex('tiles', 160)}];
const crate = (x, z, size, yaw) => ['Crate',
    {color: '#c39a62', x, y: size / 2, z, sx: size, sy: size, sz: size, yaw, tex: tex('planks', size)}];
const MAP = [
    ['Ground', {color: '#8a7d66', y: -10, sx: SIZE, sy: 20, sz: SIZE, tex: tex('grid', 250)}],
    wall(0, -SIZE / 2, SIZE, 40),
    wall(0, SIZE / 2, SIZE, 40),
    wall(-SIZE / 2, 0, 40, SIZE),
    wall(SIZE / 2, 0, 40, SIZE),
    // Two ruined buildings, a broken wall in the middle and low cover
    wall(-700, -820, 420, 30),
    wall(-910, -620, 30, 400),
    wall(-490, -700, 30, 260),
    wall(650, -780, 440, 30),
    wall(870, -560, 30, 440),
    wall(430, -520, 30, 300),
    wall(0, -170, 520, 30),
    wall(-270, 20, 30, 300),
    wall(-360, 470, 260, 30),
    wall(420, 360, 30, 260),
    crate(-150, 700, 120, 10),
    crate(220, 800, 120, -15),
    crate(-820, 260, 140, 25),
    crate(920, 300, 140, -10),
    crate(0, -620, 140, 30),
    crate(-1020, -150, 120, 12),
    crate(1050, -1000, 120, -20),
    crate(-300, -1060, 120, 8)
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

/**
 * Replace the project with the example.
 * @param {VirtualMachine} vm the VM
 * @return {Promise} done
 */
const makeExtraction = vm => {
    const {runtime} = vm;
    clearProject(vm);
    setSpace('3d');
    updateWorld({sky: '#d9b98c',
        horizon: '#efe0c6',
        fogDistance: 6000,
        gravity: 100,
        camera: {mode: 'top-down', target: 'Focus', angle: 48, distance: 2100, yaw: 0}});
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
    const person = colors => withMoves(makeCharacter('person', colors));
    const capsule = {shape: 'capsule', w: 70, h: 180, d: 70};
    const map = addFolder('Map');
    let player = null;
    let made = give(stage, stageCode());
    made = MAP.reduce((before, [name, data]) => before
        .then(() => addObject(vm, name, data))
        .then(target => putInFolder(target, map)), made);
    [
        object('Exit', {shape: 'cylinder',
            color: '#59e08a',
            material: 'glow',
            opacity: 60,
            y: 4,
            sx: 260,
            sy: 8,
            sz: 260,
            body: 'none',
            shadow: false}, exitCode),
        object('Ring', {shape: 'cylinder',
            color: '#9aa6bb',
            material: 'glow',
            opacity: 55,
            y: 3,
            sx: 120,
            sy: 4,
            sz: 120,
            body: 'none',
            shadow: false}, () => ringCode('Player', 'Health',
            item(itemNumber(get('Character'), 'Character names'), 'Character color'))),
        object('Ring 2', {shape: 'cylinder',
            color: '#7fb2ff',
            material: 'glow',
            opacity: 55,
            y: 3,
            sx: 120,
            sy: 4,
            sz: 120,
            body: 'none',
            shadow: false}, () => ringCode('Player 2', 'Health2', '#7fb2ff')),
        object('Guard', {y: 100, body: 'none', model: withMoves(makeCharacter('robot')), hitbox: capsule}, () => hunterCode({
            name: 'Guard',
            count: plus(6, minus(times(duo, 2), times(same(get('Mode'), 'bots'), 2))),
            spots: 'Guard',
            health: 60,
            range: 800,
            keepAway: 380,
            speed: 5,
            power: 6,
            every: 1.1,
            drops: 1,
            color: '#ff6b57'})),
        object('Raider', {y: 100,
            body: 'none',
            model: person({shirt: '#7a3fc4', pants: '#2b2440', hair: '#14121c'}),
            hitbox: capsule}, () => hunterCode({
            name: 'Raider',
            count: times(same(get('Mode'), 'bots'), 4),
            spots: 'Raider',
            health: 100,
            range: 2200,
            keepAway: 300,
            speed: 7,
            power: 9,
            every: 0.7,
            drops: 2,
            color: '#d08cff'})),
        object('Loot', {color: '#ffd75e', material: 'glow', y: 30, sx: 36, sy: 36, sz: 36, body: 'none'}, lootCode),
        object('Tracer', {color: '#ffffff', material: 'glow', y: 95, sx: 4, sy: 4, sz: 100, body: 'none', shadow: false},
            tracerCode),
        object('Focus', {shape: 'sphere', sx: 10, sy: 10, sz: 10, body: 'none', shadow: false}, focusCode),
        object('Player 2', {y: 100,
            z: 1000,
            x: 120,
            body: 'none',
            model: person({shirt: '#3c6fd8', pants: '#2c3346'}),
            hitbox: capsule}, () => playerCode({name: 'Player 2',
            keys: 'arrow keys',
            health: 'Health2',
            shoot: 'enter',
            heal: 'p',
            mouse: false,
            start: 120,
            spot: ['P2 x', 'P2 z']}))
    ].forEach(step => {
        made = step(made);
    });
    SCREEN.forEach(([name, kind, text, where, size, color, screens, code, look, extra]) => {
        made = made
            .then(() => addHudSprite(vm, 'text'))
            .then(target => {
                vm.renameSprite(target.id, name);
                editHud(vm, target, Object.assign(kind === 'button' ? {kind, text, size, color: '#ffffff', back: color} :
                    {kind, text, size, color}, where ? {pin: 'none'} : null, look));
                if (where) target.setXY(where[0], where[1]);
                return give(target, scripts([[40, 40, onScreens(screens, extra)], ...code]));
            });
    });
    return made
        .then(() => addObject(vm, 'Player', {y: 100,
            z: 1000,
            x: -120,
            body: 'none',
            model: person({shirt: '#c9823a', pants: '#3b4358'}),
            hitbox: capsule}))
        .then(target => {
            player = target;
            return give(target, playerCode({name: 'Player',
                keys: 'WASD',
                health: 'Health',
                shoot: 'space',
                heal: 'q',
                mouse: true,
                start: -120,
                spot: ['P1 x', 'P1 z']}));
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

export {makeExtraction};

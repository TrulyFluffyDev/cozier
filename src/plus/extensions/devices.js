/**
 * "Devices" extension: lets a game adapt to phones, tablets, desktops and TVs.
 */

import {currentCategory, currentOrientation, isTouch, getProfiles, clampSize} from '../devices';
import {ANCHORS, ANCHOR_NAMES, setAnchor} from '../anchors';

const EXTENSION_ID = 'cozierDevices';

const ICON = `data:image/svg+xml;base64,${btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
    '<rect x="4" y="9" width="22" height="16" rx="2" fill="#fff" stroke="#3a6ea5" stroke-width="2"/>' +
    '<path d="M11 30h8" stroke="#3a6ea5" stroke-width="2" stroke-linecap="round"/>' +
    '<rect x="24" y="14" width="12" height="20" rx="2.5" fill="#fff" stroke="#3a6ea5" stroke-width="2"/>' +
    '<circle cx="30" cy="30.5" r="1.2" fill="#3a6ea5"/>' +
    '</svg>'
)}`;

/**
 * @param {object} vm the VirtualMachine (needed to change the stage size)
 * @returns {Function} extension class
 */
const createDevices = vm => {
    class Devices {
        constructor (runtime) {
            this.runtime = runtime;
        }

        getInfo () {
            return {
                id: EXTENSION_ID,
                name: 'Devices',
                color1: '#4a7fb5',
                color2: '#3f6f9f',
                color3: '#345d86',
                menuIconURI: ICON,
                blockIconURI: ICON,
                blocks: [
                    {
                        opcode: 'deviceType',
                        blockType: 'reporter',
                        text: 'device type'
                    },
                    {
                        opcode: 'isDevice',
                        blockType: 'Boolean',
                        text: 'device is [TYPE]?',
                        arguments: {
                            TYPE: {type: 'string', menu: 'type', defaultValue: 'phone'}
                        }
                    },
                    {
                        opcode: 'orientation',
                        blockType: 'reporter',
                        text: 'orientation'
                    },
                    {
                        opcode: 'touch',
                        blockType: 'Boolean',
                        text: 'touch screen?'
                    },
                    '---',
                    {
                        opcode: 'stageWidth',
                        blockType: 'reporter',
                        text: 'stage width'
                    },
                    {
                        opcode: 'stageHeight',
                        blockType: 'reporter',
                        text: 'stage height'
                    },
                    {
                        opcode: 'setStageSize',
                        blockType: 'command',
                        text: 'set stage size to width [W] height [H]',
                        arguments: {
                            W: {type: 'number', defaultValue: 480},
                            H: {type: 'number', defaultValue: 360}
                        }
                    },
                    {
                        opcode: 'useDeviceSize',
                        blockType: 'command',
                        text: 'use the stage size saved for this device'
                    },
                    '---',
                    {
                        opcode: 'anchorTo',
                        blockType: 'command',
                        text: 'anchor me and my clones to [ANCHOR] of the screen',
                        filter: ['sprite'],
                        arguments: {
                            ANCHOR: {type: 'string', menu: 'anchor', defaultValue: 'top left'}
                        }
                    }
                ],
                menus: {
                    anchor: {
                        acceptReporters: true,
                        items: ANCHORS.map(a => ({text: a === 'center' ? 'the middle (no anchor)' : a, value: a}))
                    },
                    type: {
                        acceptReporters: true,
                        items: [
                            {text: 'phone', value: 'phone'},
                            {text: 'tablet', value: 'tablet'},
                            {text: 'desktop', value: 'desktop'},
                            {text: 'TV', value: 'tv'}
                        ]
                    }
                }
            };
        }

        deviceType () {
            return currentCategory();
        }

        isDevice (args) {
            return currentCategory() === String(args.TYPE).toLowerCase();
        }

        orientation () {
            return currentOrientation();
        }

        touch () {
            return isTouch();
        }

        stageWidth () {
            return this.runtime.stageWidth;
        }

        stageHeight () {
            return this.runtime.stageHeight;
        }

        setStageSize (args) {
            vm.setStageSize(clampSize(args.W), clampSize(args.H));
        }

        anchorTo (args, util) {
            const anchor = String(args.ANCHOR).toLowerCase()
                .trim();
            setAnchor(util.target.sprite.clones[0] || util.target, ANCHOR_NAMES[anchor] ? anchor : 'center');
        }

        useDeviceSize () {
            const profile = getProfiles(vm)[currentCategory()];
            if (profile) vm.setStageSize(clampSize(profile.width), clampSize(profile.height));
        }
    }
    return Devices;
};

export {
    EXTENSION_ID,
    ICON as DEVICES_ICON,
    createDevices
};

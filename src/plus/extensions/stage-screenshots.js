/**
 * "Stage Screenshots" extension.
 * Take pictures of the stage, keep them by name, and turn them into costumes or backdrops.
 */

const EXTENSION_ID = 'stageScreenshots';
const COSTUME_PREFIX = 'screenshot: ';

const ICON = `data:image/svg+xml;base64,${btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
    '<rect x="5" y="11" width="30" height="21" rx="4" fill="#fff" stroke="#2a6476" stroke-width="2"/>' +
    '<path d="M14 11l2.5-4h7L26 11" fill="#fff" stroke="#2a6476" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="20" cy="21.5" r="6" fill="#3f8fa8" stroke="#2a6476" stroke-width="2"/>' +
    '<circle cx="29.5" cy="15.5" r="1.5" fill="#2a6476"/>' +
    '</svg>'
)}`;

const loadImage = src => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not read the screenshot'));
    image.src = src;
});

const canvasToPNG = canvas => new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
        if (!blob) {
            reject(new Error('Could not encode the screenshot'));
            return;
        }
        blob.arrayBuffer().then(buffer => resolve(new Uint8Array(buffer)), reject);
    }, 'image/png');
});

/**
 * @param {object} vm the VirtualMachine (needed to add costumes)
 * @returns {Function} extension class
 */
const createStageScreenshots = vm => {
    class StageScreenshots {
        constructor (runtime) {
            this.runtime = runtime;
            /** @type {Map<string, {canvas: HTMLCanvasElement, png: Uint8Array|null, width: number, height: number}>} */
            this.shots = new Map();
            runtime.on('PROJECT_LOADED', () => this.shots.clear());
        }

        getInfo () {
            return {
                id: EXTENSION_ID,
                name: 'Stage Screenshots',
                color1: '#3f8fa8',
                color2: '#357a90',
                color3: '#2a6476',
                menuIconURI: ICON,
                blockIconURI: ICON,
                blocks: [
                    {
                        opcode: 'takeScreenshot',
                        blockType: 'command',
                        text: 'take screenshot of stage as [NAME]',
                        arguments: {
                            NAME: {type: 'string', defaultValue: 'shot1'}
                        }
                    },
                    {
                        opcode: 'takeScreenshotWithout',
                        blockType: 'command',
                        text: 'take screenshot of stage as [NAME] without this sprite',
                        filter: ['sprite'],
                        arguments: {
                            NAME: {type: 'string', defaultValue: 'shot1'}
                        }
                    },
                    '---',
                    {
                        opcode: 'switchToScreenshot',
                        blockType: 'command',
                        text: 'switch costume to screenshot [NAME]',
                        filter: ['sprite'],
                        arguments: {
                            NAME: {type: 'string', defaultValue: 'shot1'}
                        }
                    },
                    {
                        opcode: 'switchBackdropToScreenshot',
                        blockType: 'command',
                        text: 'switch backdrop to screenshot [NAME]',
                        filter: ['stage'],
                        arguments: {
                            NAME: {type: 'string', defaultValue: 'shot1'}
                        }
                    },
                    {
                        opcode: 'addAsCostume',
                        blockType: 'command',
                        text: 'add screenshot [NAME] as costume',
                        filter: ['sprite'],
                        arguments: {
                            NAME: {type: 'string', defaultValue: 'shot1'}
                        }
                    },
                    {
                        opcode: 'addAsBackdrop',
                        blockType: 'command',
                        text: 'add screenshot [NAME] as backdrop',
                        filter: ['stage'],
                        arguments: {
                            NAME: {type: 'string', defaultValue: 'shot1'}
                        }
                    },
                    '---',
                    {
                        opcode: 'exists',
                        blockType: 'Boolean',
                        text: 'screenshot [NAME] exists?',
                        arguments: {
                            NAME: {type: 'string', defaultValue: 'shot1'}
                        }
                    },
                    {
                        opcode: 'count',
                        blockType: 'reporter',
                        text: 'number of screenshots',
                        disableMonitor: false
                    },
                    {
                        opcode: 'nameOf',
                        blockType: 'reporter',
                        text: 'name of screenshot # [INDEX]',
                        arguments: {
                            INDEX: {type: 'number', defaultValue: 1}
                        }
                    },
                    {
                        opcode: 'dataURL',
                        blockType: 'reporter',
                        text: 'screenshot [NAME] as data URL',
                        arguments: {
                            NAME: {type: 'string', defaultValue: 'shot1'}
                        }
                    },
                    '---',
                    {
                        opcode: 'deleteScreenshot',
                        blockType: 'command',
                        text: 'delete screenshot [NAME]',
                        arguments: {
                            NAME: {type: 'string', defaultValue: 'shot1'}
                        }
                    },
                    {
                        opcode: 'deleteAll',
                        blockType: 'command',
                        text: 'delete all screenshots'
                    }
                ]
            };
        }

        /**
         * Grab the stage as a canvas at 2x stage resolution (matches Scratch's bitmap costumes).
         * @param {object} hideTarget optional sprite to leave out of the picture
         * @returns {Promise<HTMLCanvasElement>} the picture
         */
        capture (hideTarget) {
            const renderer = this.runtime.renderer;
            if (!renderer) return Promise.reject(new Error('No renderer'));
            let dataURL = null;
            const hiddenDrawable = hideTarget && !hideTarget.isStage && hideTarget.visible ?
                hideTarget.drawableID : null;
            if (hiddenDrawable !== null) renderer.updateDrawableVisible(hiddenDrawable, false);
            try {
                renderer.requestSnapshot(url => {
                    dataURL = url;
                });
                // Drawing right away keeps everything synchronous: no flicker, exact current frame
                renderer.draw();
            } finally {
                if (hiddenDrawable !== null) {
                    renderer.updateDrawableVisible(hiddenDrawable, true);
                    renderer.dirty = true;
                }
            }
            if (!dataURL) return Promise.reject(new Error('Snapshot failed'));
            // In a 3D project the world is drawn under the stage: put it in the picture too
            let world = null;
            if (vm.cozierWorldShot) {
                const canvas = vm.cozierWorldShot();
                if (canvas) {
                    world = document.createElement('canvas');
                    world.width = canvas.width;
                    world.height = canvas.height;
                    world.getContext('2d').drawImage(canvas, 0, 0);
                }
            }
            return loadImage(dataURL).then(image => {
                const width = this.runtime.stageWidth * 2;
                const height = this.runtime.stageHeight * 2;
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.imageSmoothingQuality = 'high';
                if (world) ctx.drawImage(world, 0, 0, width, height);
                ctx.drawImage(image, 0, 0, width, height);
                return canvas;
            });
        }

        store (name, canvas) {
            this.shots.set(String(name), {canvas, png: null, width: canvas.width, height: canvas.height});
        }

        takeScreenshot (args) {
            return this.capture(null).then(canvas => this.store(args.NAME, canvas));
        }

        takeScreenshotWithout (args, util) {
            return this.capture(util.target).then(canvas => this.store(args.NAME, canvas));
        }

        getPNG (shot) {
            if (shot.png) return Promise.resolve(shot.png);
            return canvasToPNG(shot.canvas).then(png => {
                shot.png = png;
                return png;
            });
        }

        /**
         * Turn a screenshot into a costume of the target. Re-uses (replaces) a costume made from the
         * same screenshot name, so running the script again updates the picture.
         * @param {object} target target to add to
         * @param {string} name screenshot name
         * @param {boolean} switchTo switch to the new costume
         * @returns {Promise} resolves when done
         */
        toCostume (target, name, switchTo) {
            // One at a time: two scripts updating the same picture at once would swap the wrong costumes
            const run = () => this.putCostume(target, name, switchTo);
            this.queue = (this.queue || Promise.resolve()).then(run, run);
            return this.queue;
        }

        putCostume (target, name, switchTo) {
            const shot = this.shots.get(String(name));
            if (!shot || !target || !this.runtime.targets.includes(target)) return Promise.resolve();
            const storage = this.runtime.storage;
            const costumeName = `${COSTUME_PREFIX}${name}`;
            return this.getPNG(shot).then(png => {
                const asset = storage.createAsset(
                    storage.AssetType.ImageBitmap,
                    storage.DataFormat.PNG,
                    png,
                    null,
                    true
                );
                const costume = {
                    name: costumeName,
                    dataFormat: 'png',
                    asset,
                    assetId: asset.assetId,
                    md5: `${asset.assetId}.png`,
                    bitmapResolution: 2,
                    rotationCenterX: shot.width / 2,
                    rotationCenterY: shot.height / 2
                };
                const previousName = target.getCostumes()[target.currentCostume].name;
                const oldIndex = target.getCostumeIndexByName(costumeName);
                return vm.addCostume(costume.md5, costume, target.id).then(() => {
                    // addCostume appends and selects the new costume
                    const last = target.getCostumes().length - 1;
                    if (oldIndex !== -1 && oldIndex !== last) {
                        // Put the new picture where the old one was. Not with reorderCostume: the folders addon
                        // changes it to work only for the sprite open in the editor.
                        const made = target.sprite.costumes[last];
                        target.sprite.deleteCostumeAt(last);
                        target.sprite.deleteCostumeAt(oldIndex);
                        made.name = costumeName; // it was added as "name2" while the old one was there
                        target.sprite.addCostumeAt(made, oldIndex);
                    }
                    const newIndex = oldIndex === -1 ? last : oldIndex;
                    if (switchTo) {
                        target.setCostume(newIndex);
                    } else {
                        const previousIndex = target.getCostumeIndexByName(previousName);
                        if (previousIndex !== -1) target.setCostume(previousIndex);
                    }
                    vm.emitTargetsUpdate();
                });
            });
        }

        switchToScreenshot (args, util) {
            return this.toCostume(util.target, args.NAME, true);
        }

        addAsCostume (args, util) {
            return this.toCostume(util.target, args.NAME, false);
        }

        // Backdrops belong to the stage, whichever sprite runs the block
        switchBackdropToScreenshot (args) {
            return this.toCostume(this.runtime.getTargetForStage(), args.NAME, true);
        }

        addAsBackdrop (args) {
            return this.toCostume(this.runtime.getTargetForStage(), args.NAME, false);
        }

        exists (args) {
            return this.shots.has(String(args.NAME));
        }

        count () {
            return this.shots.size;
        }

        nameOf (args) {
            const index = Math.floor(Number(args.INDEX)) - 1;
            const names = Array.from(this.shots.keys());
            return index >= 0 && index < names.length ? names[index] : '';
        }

        dataURL (args) {
            const shot = this.shots.get(String(args.NAME));
            return shot ? shot.canvas.toDataURL('image/png') : '';
        }

        deleteScreenshot (args) {
            this.shots.delete(String(args.NAME));
        }

        deleteAll () {
            this.shots.clear();
        }
    }
    return StageScreenshots;
};

export {
    EXTENSION_ID,
    ICON as STAGE_SCREENSHOTS_ICON,
    createStageScreenshots
};

/**
 * Which block categories each sprite sees, depending on the project's space:
 * - 2D projects: no 3D categories
 * - 3D objects: 3D categories instead of 2D Motion, Animation and Physics
 * - 2D sprites in the world: 2D Motion and Animation work on them too, plus the 2.5D blocks
 * - HUD sprites in a 3D project: the usual 2D blocks plus Camera & World and HUD
 */
import {getSpace} from './state';
import {ANIM_ID, CAMERA_ID, FLAT_ID, HUD_ID, OBJECT_ID, PHYSICS_ID} from './blocks';
import {LIGHT_ID} from './blocks-light';

const ONLY_2D = ['cozierPhysics', 'cozierAnimation', 'cozierRig'];

/**
 * @param {Array<{id: string, xml: string}>} categories extension categories
 * @param {?RenderedTarget} target editing target
 * @return {Array} categories to show
 */
const filterCategories = (categories, target) => {
    const space = getSpace();
    let hidden;
    if (space !== '3d') {
        hidden = [OBJECT_ID, PHYSICS_ID, ANIM_ID, FLAT_ID, CAMERA_ID, HUD_ID, LIGHT_ID];
    } else if (target && target.cozier3d) {
        hidden = target.cozier3d.shape === 'sprite' ? ['cozierPhysics', HUD_ID, ANIM_ID] : ONLY_2D.concat(HUD_ID, FLAT_ID);
    } else if (!target || target.isStage) {
        hidden = [OBJECT_ID, PHYSICS_ID, ANIM_ID, FLAT_ID, HUD_ID];
    } else {
        hidden = [OBJECT_ID, PHYSICS_ID, ANIM_ID, FLAT_ID];
    }
    return categories.filter(c => !hidden.includes(c.id));
};

/** Remove the 2D Motion category for 3D objects (their motion blocks are in "3D"). */
const filterToolboxXML = (xml, target) => {
    if (getSpace() !== '3d' || !target || !target.cozier3d ||
        target.cozier3d.shape === 'sprite' || !xml) return xml;
    return xml.replace(/<category name="[^"]*" id="motion"[\s\S]*?<\/category>/, '');
};

export {filterCategories, filterToolboxXML};

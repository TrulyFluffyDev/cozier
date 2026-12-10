/**
 * Which block categories each sprite sees, depending on the project's space:
 * - 2D projects: no 3D categories
 * - 3D objects: 3D categories instead of 2D Motion and 2D Physics
 * - HUD sprites in a 3D project: the usual 2D blocks plus Camera & World and HUD
 */
import {getSpace} from './state';
import {CAMERA_ID, HUD_ID, OBJECT_ID, PHYSICS_ID} from './blocks';

const PHYSICS_2D = 'cozierPhysics';

/**
 * @param {Array<{id: string, xml: string}>} categories extension categories
 * @param {?RenderedTarget} target editing target
 * @return {Array} categories to show
 */
const filterCategories = (categories, target) => {
    const space = getSpace();
    let hidden;
    if (space !== '3d') {
        hidden = [OBJECT_ID, PHYSICS_ID, CAMERA_ID, HUD_ID];
    } else if (target && target.cozier3d) {
        hidden = [PHYSICS_2D, HUD_ID];
    } else if (!target || target.isStage) {
        hidden = [OBJECT_ID, PHYSICS_ID, HUD_ID];
    } else {
        hidden = [OBJECT_ID, PHYSICS_ID];
    }
    return categories.filter(c => !hidden.includes(c.id));
};

/** Remove the 2D Motion category for 3D objects (their motion blocks are in "3D"). */
const filterToolboxXML = (xml, target) => {
    if (getSpace() !== '3d' || !target || !target.cozier3d || !xml) return xml;
    return xml.replace(/<category name="[^"]*" id="motion"[\s\S]*?<\/category>/, '');
};

export {filterCategories, filterToolboxXML};

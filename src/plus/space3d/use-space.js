import {useEffect, useState} from 'react';
import {getSpace, subscribe} from './state';

/**
 * The current project's space ('2d' or '3d'), kept up to date.
 * @return {string} space
 */
const useSpace = () => {
    const [space, setSpace] = useState(getSpace());
    useEffect(() => subscribe(() => setSpace(getSpace())), []);
    return space;
};

export default useSpace;

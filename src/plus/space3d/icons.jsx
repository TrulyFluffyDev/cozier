/**
 * Small line icons for the 3D editor (16×16, drawn with currentColor).
 */
import PropTypes from 'prop-types';
import React from 'react';

const P = {
    box: 'M8 1.8l5.6 3.1v6.2L8 14.2l-5.6-3.1V4.9z M2.4 4.9L8 8l5.6-3.1 M8 8v6.2',
    sphere: 'M8 2a6 6 0 1 0 0 12A6 6 0 1 0 8 2z M2.2 8.6c1.6 1.2 3.6 1.7 5.8 1.7s4.2-.5 5.8-1.7',
    cylinder: 'M3 4c0-1.1 2.2-2 5-2s5 .9 5 2-2.2 2-5 2-5-.9-5-2z M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4',
    cone: 'M8 1.8L13 12c0 1.1-2.2 2-5 2s-5-.9-5-2z M3 12c0-1.1 2.2-2 5-2s5 .9 5 2',
    capsule: 'M5 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z',
    plane: 'M1.5 10.5L5.5 5h9l-4 5.5z',
    torus: 'M8 4c3.6 0 6.3 1.8 6.3 4S11.6 12 8 12 1.7 10.2 1.7 8 4.4 4 8 4z M5.5 8c0-.8 1.1-1.4 2.5-1.4s2.5.6 2.5 1.4',
    wedge: 'M2 12.5h9.5l3-3H5z M2 12.5V6.5l3 3 M2 6.5l9.5 6 M2 6.5L5 9.5',
    world: 'M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 1 0 8 1.8z M1.8 8h12.4 M8 1.8c1.8 1.7 2.6 3.8 2.6 6.2S9.8 12.5 8 14.2' +
        'C6.2 12.5 5.4 10.4 5.4 8S6.2 3.5 8 1.8z',
    camera: 'M2 5h8.5v6.5H2z M10.5 7.2L14 5.4v5.7l-3.5-1.8',
    hud: 'M1.8 3h12.4v8.5H1.8z M5.5 13.8h5 M4 6h3 M4 8.5h5',
    eye: 'M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8z M8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 1 0 0-3.6z',
    eyeOff: 'M2.5 2.5l11 11 M6.4 4.1C6.9 3.9 7.4 3.8 8 3.8c4 0 6.5 4.2 6.5 4.2s-.6 1.1-1.8 2.2 M10 11.7c-.6.3-1.3.5-2 ' +
        '.5-4 0-6.5-4.2-6.5-4.2s.8-1.4 2.3-2.6',
    code: 'M5.5 4.5L2 8l3.5 3.5 M10.5 4.5L14 8l-3.5 3.5 M9.2 3l-2.4 10',
    trash: 'M2.5 4.5h11 M6 4.5V2.8h4v1.7 M4 4.5l.7 9h6.6l.7-9 M6.8 7v4 M9.2 7v4',
    plus: 'M8 3v10 M3 8h10',
    play: 'M4.5 2.8v10.4L13 8z',
    stop: 'M3.5 3.5h9v9h-9z',
    full: 'M2.5 6V2.5H6 M10 2.5h3.5V6 M13.5 10v3.5H10 M6 13.5H2.5V10',
    select: 'M3 2l9 5.2-4 1.1-1.8 3.9z',
    move: 'M8 1.5v13 M1.5 8h13 M8 1.5L6.3 3.2 M8 1.5l1.7 1.7 M8 14.5l-1.7-1.7 M8 14.5l1.7-1.7 M1.5 8l1.7-1.7 ' +
        'M1.5 8l1.7 1.7 M14.5 8l-1.7-1.7 M14.5 8l-1.7 1.7',
    rotate: 'M13 8a5 5 0 1 1-1.6-3.7 M13.2 2.2v3h-3',
    scale: 'M2.5 9.5v4h4 M2.5 13.5l5-5 M9 2.5h4.5V7 M13.5 2.5l-4 4',
    magnet: 'M3.5 2.5v5.5a4.5 4.5 0 0 0 9 0V2.5h-2.8V8a1.7 1.7 0 0 1-3.4 0V2.5z M3.5 5h2.8 M9.7 5h2.8',
    focus: 'M2.5 5.5v-3h3 M10.5 2.5h3v3 M13.5 10.5v3h-3 M5.5 13.5h-3v-3 M8 6a2 2 0 1 0 0 4 2 2 0 1 0 0-4z',
    local: 'M8 1.8l5.6 3.1v6.2L8 14.2l-5.6-3.1V4.9z M8 4.5v5 M5 9.8l3-1.3 3 1.3',
    chevron: 'M5.5 3.5L10 8l-4.5 4.5',
    copy: 'M5.5 5.5h8v8h-8z M10.5 5.5v-3h-8v8h3',
    person: 'M8 2.2a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 1 0 0-4.6z M3.5 14c0-2.8 2-4.6 4.5-4.6s4.5 1.8 4.5 4.6',
    coin: 'M8 2a6 6 0 1 0 0 12A6 6 0 1 0 8 2z M8 4.8v6.4 M6.2 6.2c0-.7.8-1.2 1.8-1.2s1.8.5 1.8 1.2-.8 1-1.8 1.4' +
        '-1.8.7-1.8 1.4.8 1.2 1.8 1.2 1.8-.5 1.8-1.2',
    wall: 'M1.8 4h12.4v8H1.8z M1.8 8h12.4 M5.5 4v4 M10.5 4v4 M8 8v4',
    platform: 'M2 7.5h12v2.5H2z M4 10v3.5 M12 10v3.5',
    zone: 'M8 6c3.4 0 6.2 1.3 6.2 3S11.4 12 8 12s-6.2-1.3-6.2-3S4.6 6 8 6z M8 2v6',
    sprite: 'M3 2.5h10v11H3z M5.5 10.5l2-2.5 1.5 1.7 1-1.2 1.5 2 M6.2 5.2a.9.9 0 1 0 0 1.8.9.9 0 1 0 0-1.8z',
    library: 'M2.5 2.5h4v11h-4z M6.5 2.5h3.5v11H6.5z M10.5 3.4l3.1-.8 2 10.6-3.1.8z',
    grid: 'M2 2h12v12H2z M6 2v12 M10 2v12 M2 6h12 M2 10h12',
    link: 'M6.5 9.5l3-3 M7.2 4.6l1.1-1.1a2.6 2.6 0 0 1 3.7 3.7l-1.1 1.1 M8.8 11.4l-1.1 1.1a2.6 2.6 0 0 1-3.7-3.7l1.1-1.1',
    sound: 'M2.5 6h2.5l3.5-3v10L5 10H2.5z M11 5.5c.9.7 1.4 1.6 1.4 2.5s-.5 1.8-1.4 2.5',
    sparkle: 'M8 2l1.4 4.6L14 8l-4.6 1.4L8 14l-1.4-4.6L2 8l4.6-1.4z'
};

const Icon = ({name, size = 16, className}) => (
    <svg
        className={className}
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d={P[name] || P.box} />
    </svg>
);

Icon.propTypes = {
    className: PropTypes.string,
    name: PropTypes.string.isRequired,
    size: PropTypes.number
};

export default Icon;

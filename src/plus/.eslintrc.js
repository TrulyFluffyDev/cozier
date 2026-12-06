// Style rules for the plus features: same as the rest of the GUI, with a few relaxed for readability.
module.exports = {
    rules: {
        'max-len': ['error', {code: 140, ignoreStrings: true, ignoreTemplateLiterals: true}],
        'react/jsx-no-bind': 'off',
        'react/jsx-max-props-per-line': 'off',
        'valid-jsdoc': 'off',
        'no-undefined': 'off',
        // crashes on `import * as` with this ESLint version
        'import/namespace': 'off'
    }
};

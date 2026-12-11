// Legacy export format because this is used by some build-time scripts stuck in the past.
// eslint-disable-next-line import/no-commonjs
module.exports = {
    APP_NAME: 'Cozier',
    APP_FULL_NAME: 'Cozier',
    // Where this version's source code is on GitHub, filled in by scripts/build-site.mjs
    SOURCE_URL: process.env.SOURCE_URL || ''
};

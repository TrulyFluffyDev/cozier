/**
 * Makes the website in build/ (npm run build:site), and build/download/Cozier.zip: the same editor to keep on a
 * computer. Unzip that and open Cozier.html, it needs no server and no installing.
 *
 * Every link is relative, so the website works on any address, also in a folder like name.github.io/cozier/.
 */
import {execSync} from 'node:child_process';
import {mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import JSZip from '@turbowarp/jszip';

// Where the source code of this version is, for the links on the home page (the license asks for it)
const findSource = () => {
    if (process.env.SOURCE_URL) return process.env.SOURCE_URL;
    if (process.env.GITHUB_REPOSITORY) return `https://github.com/${process.env.GITHUB_REPOSITORY}`;
    try {
        const url = execSync('git remote get-url origin', {stdio: ['ignore', 'pipe', 'ignore']}).toString()
            .trim();
        const found = url.match(/github\.com[:/](.+?)(\.git)?$/);
        return found ? `https://github.com/${found[1]}` : '';
    } catch (e) {
        return '';
    }
};

rmSync('build', {recursive: true, force: true});
execSync('npx webpack --bail', {
    stdio: 'inherit',
    env: Object.assign({}, process.env, {NODE_ENV: 'production', BUILD_MODE: 'site', SOURCE_URL: findSource()})
});
// Pages for testing embeds, only useful while developing
['embedtest.html', 'embedtestbad.html'].forEach(file => rmSync(`build/${file}`, {force: true}));

const zip = new JSZip();
const add = path => {
    if (statSync(path).isDirectory()) readdirSync(path).forEach(name => add(`${path}/${name}`));
    else zip.file(path.replace('build', 'Cozier'), readFileSync(path));
};
['addons.html', 'credits.html', 'privacy.html', 'images', 'js', 'microbit', 'static'].forEach(name => {
    add(`build/${name}`);
});
zip.file('Cozier/LICENSE.txt', readFileSync('LICENSE'));
zip.file('Cozier/Cozier.html', readFileSync('build/editor.html', 'utf8').replace(/<link rel="manifest"[^>]*>/, ''));
mkdirSync('build/download');
writeFileSync('build/download/Cozier.zip', await zip.generateAsync({type: 'nodebuffer', compression: 'DEFLATE'}));

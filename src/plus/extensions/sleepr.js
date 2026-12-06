/**
 * "SLEEPR" extension (unlocked by connecting a SLEEPR account in the top bar): read the player's
 * SLEEPR profile and save/load game data to their account.
 */

import * as sleepr from '../sleepr/client';

const EXTENSION_ID = 'cozierSleepr';

const ICON = `data:image/svg+xml;base64,${btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">' +
    '<circle cx="20" cy="20" r="20" fill="#7b6cf0"/>' +
    '<path d="M25 7a13 13 0 1 0 8 21A11 11 0 0 1 25 7z" fill="#fff"/>' +
    '<path d="M27 12h5l-5 6h5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
)}`;

const toStored = v => {
    const t = String(v).trim();
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
        try {
            return JSON.parse(t);
        } catch (e) {
            return v;
        }
    }
    return v;
};

const fromStored = v => {
    if (v === null || typeof v === 'undefined') return '';
    return typeof v === 'object' ? JSON.stringify(v) : v;
};

const createSleepr = () => {
    class Sleepr {
        constructor (runtime) {
            this.runtime = runtime;
            this.game = 'my game';
            this.ok = true;
            this.error = '';
        }

        getInfo () {
            return {
                id: EXTENSION_ID,
                name: 'SLEEPR',
                color1: '#7b6cf0',
                color2: '#6a5bd9',
                color3: '#5a4cc0',
                menuIconURI: ICON,
                blockIconURI: ICON,
                blocks: [
                    {opcode: 'signedIn', blockType: 'Boolean', text: 'signed in to SLEEPR?'},
                    {opcode: 'whenSignedIn', blockType: 'hat', isEdgeActivated: true, text: 'when signed in to SLEEPR'},
                    {opcode: 'me', blockType: 'reporter', text: 'my SLEEPR [FIELD]', arguments: {FIELD: {type: 'string', menu: 'field', defaultValue: 'username'}}},
                    {opcode: 'refresh', blockType: 'command', text: 'refresh my SLEEPR profile'},
                    '---',
                    {opcode: 'useGame', blockType: 'command', text: 'use save file [GAME]', arguments: {GAME: {type: 'string', defaultValue: 'my game'}}},
                    {opcode: 'save', blockType: 'command', text: 'save [VALUE] as [KEY] to SLEEPR', arguments: {VALUE: {type: 'string', defaultValue: '0'}, KEY: {type: 'string', defaultValue: 'high score'}}},
                    {opcode: 'load', blockType: 'reporter', text: 'load [KEY] from SLEEPR', arguments: {KEY: {type: 'string', defaultValue: 'high score'}}},
                    {opcode: 'remove', blockType: 'command', text: 'delete [KEY] from SLEEPR', arguments: {KEY: {type: 'string', defaultValue: 'high score'}}},
                    {opcode: 'keys', blockType: 'reporter', text: 'all my saved keys'},
                    {opcode: 'lastOk', blockType: 'Boolean', text: 'last SLEEPR request worked?'},
                    {opcode: 'lastError', blockType: 'reporter', text: 'last SLEEPR error'}
                ],
                menus: {
                    field: {acceptReporters: false, items: ['username', 'display name', 'bio', 'pronouns', 'favorite color hue', 'coins', 'user id']}
                }
            };
        }

        attempt (promise, fallback) {
            return promise.then(v => {
                this.ok = true;
                this.error = '';
                return v;
            }, e => {
                this.ok = false;
                this.error = e.message;
                return fallback;
            });
        }

        signedIn () {
            return sleepr.getStatus().signedIn;
        }

        whenSignedIn () {
            return sleepr.getStatus().signedIn;
        }

        me ({FIELD}) {
            const s = sleepr.getStatus();
            const p = s.profile || {};
            if (FIELD === 'username') return p.username || '';
            if (FIELD === 'display name') return p.display_name || '';
            if (FIELD === 'bio') return p.bio || '';
            if (FIELD === 'pronouns') return p.pronouns || '';
            if (FIELD === 'favorite color hue') return typeof p.hue === 'number' ? p.hue : '';
            if (FIELD === 'coins') return p.balance || 0;
            if (FIELD === 'user id') return s.userId || '';
            return '';
        }

        refresh () {
            return this.attempt(sleepr.loadProfile());
        }

        useGame ({GAME}) {
            this.game = String(GAME).trim()
                .slice(0, 80) || 'my game';
        }

        save ({VALUE, KEY}) {
            return this.attempt(sleepr.saveValue(this.game, String(KEY).slice(0, 120), toStored(VALUE)));
        }

        load ({KEY}) {
            return this.attempt(sleepr.loadValue(this.game, String(KEY)).then(fromStored), '');
        }

        remove ({KEY}) {
            return this.attempt(sleepr.deleteValue(this.game, String(KEY)));
        }

        keys () {
            return this.attempt(sleepr.listKeys(this.game).then(k => JSON.stringify(k)), '[]');
        }

        lastOk () {
            return this.ok;
        }

        lastError () {
            return this.error;
        }
    }
    return Sleepr;
};

export {EXTENSION_ID, createSleepr};

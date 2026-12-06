/**
 * SLEEPR account connection. SLEEPR runs on Supabase, so this talks to its public REST + auth
 * endpoints with the publishable key (the same one SLEEPR's own site ships). What a signed-in
 * user can read or write is enforced by SLEEPR's row-level security rules.
 *
 * Game saves need the table in sleepr/cozier-saves.sql (run it once in the Supabase SQL editor).
 */

const DEFAULT_SERVER = {
    url: 'https://qtrlealqnyziwlqmblmb.supabase.co',
    key: 'sb_publishable_iXyK54O99PtJfPLb8gPOFg_9oJgFpqc'
};

const SESSION_KEY = 'cozier:sleepr:session';
const SERVER_KEY = 'cozier:sleepr:server';

const listeners = new Set();
let session = null;
let profile = null;

try {
    session = JSON.parse(localStorage.getItem(SESSION_KEY));
} catch (e) {
    session = null;
}

const server = () => {
    try {
        return Object.assign({}, DEFAULT_SERVER, JSON.parse(localStorage.getItem(SERVER_KEY)) || {});
    } catch (e) {
        return DEFAULT_SERVER;
    }
};

// eslint-disable-next-line no-use-before-define
const emit = () => listeners.forEach(fn => fn(getStatus()));
const subscribe = fn => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};

const getStatus = () => ({
    signedIn: !!session,
    userId: session && session.user ? session.user.id : null,
    profile
});

const saveSession = s => {
    session = s;
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
};

const authRequest = async (grant, body) => {
    const {url, key} = server();
    const res = await fetch(`${url}/auth/v1/token?grant_type=${grant}`, {
        method: 'POST',
        headers: {'apikey': key, 'Content-Type': 'application/json'},
        body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error_description || data.msg || data.message || `Sign-in failed (${res.status})`);
    return {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: Date.now() + ((data.expires_in || 3600) * 1000),
        user: {id: data.user && data.user.id}
    };
};

// Fresh access token (refreshes a few minutes before it expires)
const token = async () => {
    if (!session) return null;
    if (Date.now() < session.expires_at - (5 * 60 * 1000)) return session.access_token;
    try {
        saveSession(await authRequest('refresh_token', {refresh_token: session.refresh_token}));
    } catch (e) {
        saveSession(null);
        profile = null;
        emit();
        return null;
    }
    return session.access_token;
};

const rest = async (path, options = {}) => {
    const access = await token();
    if (!access) throw new Error('Not signed in to SLEEPR');
    const {url, key} = server();
    const res = await fetch(`${url}/rest/v1/${path}`, Object.assign({}, options, {
        headers: Object.assign({
            'apikey': key,
            'Authorization': `Bearer ${access}`,
            'Content-Type': 'application/json'
        }, options.headers || {})
    }));
    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || `SLEEPR request failed (${res.status})`);
    }
    return res.status === 204 ? null : res.json().catch(() => null);
};

const loadProfile = async () => {
    if (!session) return null;
    const uid = session.user.id;
    const [rows, wallets] = await Promise.all([
        rest(`profiles?id=eq.${uid}&select=username,display_name,pronouns,bio,hue`),
        rest(`wallets?user_id=eq.${uid}&select=balance`).catch(() => [])
    ]);
    profile = Object.assign({}, rows && rows[0], {balance: wallets && wallets[0] ? Number(wallets[0].balance) : 0});
    emit();
    return profile;
};

const signIn = async (email, password) => {
    saveSession(await authRequest('password', {email: email.trim(), password}));
    await loadProfile().catch(() => null);
    emit();
};

const signOut = () => {
    saveSession(null);
    profile = null;
    emit();
};

// ---------------------------------------------------------------------------
// Game saves (table public.cozier_saves)
// ---------------------------------------------------------------------------

const enc = encodeURIComponent;

const saveValue = (game, key, value) => rest('cozier_saves?on_conflict=user_id,game,key', {
    method: 'POST',
    headers: {Prefer: 'resolution=merge-duplicates,return=minimal'},
    body: JSON.stringify({game, key, value, updated_at: new Date().toISOString()})
});

const loadValue = async (game, key) => {
    const rows = await rest(`cozier_saves?game=eq.${enc(game)}&key=eq.${enc(key)}&select=value`);
    return rows && rows[0] ? rows[0].value : null;
};

const deleteValue = (game, key) => rest(`cozier_saves?game=eq.${enc(game)}&key=eq.${enc(key)}`, {method: 'DELETE'});

const listKeys = async game => {
    const rows = await rest(`cozier_saves?game=eq.${enc(game)}&select=key&order=key`);
    return (rows || []).map(r => r.key);
};

if (session) loadProfile().catch(() => null);

export {
    subscribe,
    getStatus,
    signIn,
    signOut,
    loadProfile,
    saveValue,
    loadValue,
    deleteValue,
    listKeys
};

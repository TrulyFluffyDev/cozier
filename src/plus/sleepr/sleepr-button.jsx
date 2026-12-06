// Top bar button: connect a SLEEPR account. Connecting unlocks the SLEEPR blocks in Extensions.

import PropTypes from 'prop-types';
import React, {useEffect, useState} from 'react';
import * as sleepr from './client';
import styles from '../plus.css';

const useSleepr = () => {
    const [status, setStatus] = useState(sleepr.getStatus());
    useEffect(() => sleepr.subscribe(setStatus), []);
    return status;
};

const SleeprDialog = ({onClose}) => {
    const status = useSleepr();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const p = status.profile || {};

    const submit = async e => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
            await sleepr.signIn(email, password);
            setPassword('');
        } catch (err) {
            setError(err.message);
        }
        setBusy(false);
    };

    return (
        <div
            className={styles.overlay}
            onMouseDown={e => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className={`${styles.dialog} ${styles.sleeprDialog}`} role="dialog" aria-label="SLEEPR account" onKeyDown={e => e.key === 'Escape' && onClose()}>
                <div className={styles.dialogHeader}>
                    <span className={styles.dialogTitle}>{'SLEEPR account'}</span>
                    <span className={styles.spacer} />
                    <button className={styles.iconButton} aria-label="Close" onClick={onClose}>{'✕'}</button>
                </div>
                <div className={styles.dialogBody}>
                    {status.signedIn ? (
                        <React.Fragment>
                            <div className={styles.sleeprCard}>
                                <span className={styles.sleeprAvatar} style={{background: `hsl(${p.hue || 210} 55% 55%)`}}>
                                    {(p.display_name || p.username || '?').slice(0, 1).toUpperCase()}
                                </span>
                                <div>
                                    <div className={styles.sleeprName}>{p.display_name || 'Connected'}</div>
                                    <div className={styles.hint}>{p.username ? `@${p.username}` : 'Loading profile…'}</div>
                                </div>
                                <span className={styles.spacer} />
                                <span className={styles.badge}>{`${p.balance || 0} coins`}</span>
                            </div>
                            <div className={styles.hint}>
                                {'Unlocked: the '}<b>{'SLEEPR'}</b>{' blocks are now in Extensions (bottom-left button). '}
                                {'Your games can read your profile and save progress to your account, in the editor and when played here.'}
                            </div>
                        </React.Fragment>
                    ) : (
                        <form onSubmit={submit} className={styles.sleeprForm}>
                            <div className={styles.hint}>{'Sign in with your SLEEPR email and password to unlock the SLEEPR blocks: profile info and cloud game saves.'}</div>
                            <input className={styles.input} type="email" autoComplete="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} required />
                            <input className={styles.input} type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} required />
                            {error ? <div className={styles.statusError}>{error}</div> : null}
                            <button className={`${styles.button} ${styles.primary}`} type="submit" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
                        </form>
                    )}
                </div>
                {status.signedIn ? (
                    <div className={styles.dialogFooter}>
                        <button className={styles.button} onClick={() => sleepr.signOut()}>{'Disconnect'}</button>
                        <span className={styles.spacer} />
                        <button className={`${styles.button} ${styles.primary}`} onClick={onClose}>{'Done'}</button>
                    </div>
                ) : null}
            </div>
        </div>
    );
};
SleeprDialog.propTypes = {onClose: PropTypes.func};

const SleeprButton = ({className}) => {
    const status = useSleepr();
    const [open, setOpen] = useState(false);
    const name = status.profile && (status.profile.display_name || status.profile.username);
    return (
        <React.Fragment>
            <div
                className={className}
                title={status.signedIn ? 'SLEEPR account connected' : 'Connect your SLEEPR account'}
                onClick={() => setOpen(true)}
            >
                <div className={styles.menuCommandButton}>
                    <span className={`${styles.sleeprDot} ${status.signedIn ? styles.sleeprDotOn : ''}`} aria-hidden="true" />
                    <span>{status.signedIn ? (name || 'SLEEPR') : 'SLEEPR'}</span>
                </div>
            </div>
            {open ? <SleeprDialog onClose={() => setOpen(false)} /> : null}
        </React.Fragment>
    );
};
SleeprButton.propTypes = {className: PropTypes.string};

export default SleeprButton;
export {useSleepr};

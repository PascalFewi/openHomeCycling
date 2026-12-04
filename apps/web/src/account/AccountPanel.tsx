import { type FormEvent, useEffect, useState } from 'react';
import { ApiError } from '../api/client.ts';
import { useI18n } from '../i18n/index.tsx';
import { browserData } from '../storage/db.ts';
import { useStores } from '../storage/stores.ts';
import type { Account } from './useAccount.ts';

/**
 * Sign in or create an account on this server. Shown only when the app is served by an
 * openHomeCycling server; on a static host there is nothing to sign in to.
 */
export function AccountPanel({ account, invite }: { account: Account; invite: string | null }) {
  const { t } = useI18n();
  const { state } = account;
  if (state.status === 'checking' || state.status === 'no-server') return null;

  if (state.status === 'signed-in') {
    const { user } = state.me;
    return (
      <section aria-labelledby="account-heading" className="account">
        <h2 id="account-heading" className="visually-hidden">
          {t.account.title}
        </h2>
        <p>
          {t.account.signedInAs} <strong data-testid="signed-in-as">{user.username}</strong>
          {user.role === 'admin' && ` (${t.common.admin})`}. {t.account.keptHere}{' '}
          <a href="#/account">{t.account.title}</a> ·{' '}
          <button type="button" className="link" onClick={() => void account.signOut()}>
            {t.account.signOut}
          </button>
        </p>
        <CopyBrowserData userId={user.id} />
      </section>
    );
  }

  return <SignInForm account={account} invite={invite} signup={state.instance.signup} />;
}

function SignInForm(props: {
  account: Account;
  invite: string | null;
  signup: 'first-user' | 'open' | 'invite';
}) {
  const { t, errorText } = useI18n();
  const { account, invite, signup } = props;
  const canCreate = signup !== 'invite' || invite !== null;
  const [mode, setMode] = useState<'sign-in' | 'create'>(
    signup === 'first-user' || invite !== null ? 'create' : 'sign-in',
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'create') await account.signUp(username.trim(), password, invite);
      else await account.signIn(username.trim(), password);
      if (invite) history.replaceState(null, '', location.pathname);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="account-heading" className="account">
      <h2 id="account-heading">{mode === 'create' ? t.account.create : t.account.signIn}</h2>
      <p className="meta">
        {signup === 'first-user' ? t.account.firstUser : t.account.why} {t.account.orJustRide}
      </p>
      <form className="sign-in" onSubmit={(event) => void submit(event)}>
        <label>
          {t.account.username}
          <input
            name="username"
            autoComplete="username"
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label>
          {t.account.password}
          <input
            name="password"
            type="password"
            autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
            required
            minLength={mode === 'create' ? 8 : undefined}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          {mode === 'create' ? t.account.createButton : t.account.signIn}
        </button>
        {signup !== 'first-user' &&
          (mode === 'create' ? (
            <button type="button" className="link" onClick={() => setMode('sign-in')}>
              {t.account.haveAccount}
            </button>
          ) : canCreate ? (
            <button type="button" className="link" onClick={() => setMode('create')}>
              {t.account.create}
            </button>
          ) : (
            <span className="meta">{t.account.askAdmin}</span>
          ))}
      </form>
      {mode === 'create' && <p className="meta">{t.account.passwordHint}</p>}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

const copiedKey = (userId: string) => `ohc.copied-to.${userId}`;

/**
 * Offer, once per account, to copy the workouts and rides kept in this browser to the account.
 * The browser keeps its copies, so signing out leaves them where they were.
 */
function CopyBrowserData({ userId }: { userId: string }) {
  const { t, errorText } = useI18n();
  const stores = useStores();
  const [counts, setCounts] = useState<{ workouts: number; rides: number } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (localStorage.getItem(copiedKey(userId))) return;
    let cancelled = false;
    Promise.all([browserData.workouts(), browserData.rides()]).then(
      ([workouts, rides]) => {
        if (!cancelled && (workouts.length > 0 || rides.length > 0)) {
          setCounts({ workouts: workouts.length, rides: rides.length });
        }
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (!counts && !status) return null;

  const done = (text: string) => {
    localStorage.setItem(copiedKey(userId), new Date().toISOString());
    setCounts(null);
    setStatus(text);
  };

  const copy = async () => {
    setBusy(true);
    let copied = 0;
    let skipped = 0;
    const attempt = async (work: () => Promise<void>) => {
      try {
        await work();
        copied++;
      } catch (error) {
        // Already in someone else's account, from this same browser.
        if (error instanceof ApiError && error.status === 409) skipped++;
        else throw error;
      }
    };
    try {
      for (const workout of await browserData.workouts()) {
        await attempt(() => stores.workouts.put(workout, 'private'));
      }
      for (const ride of await browserData.rides()) await attempt(() => stores.rides.put(ride));
      done(t.account.copied(copied) + (skipped > 0 ? ` ${t.account.skipped(skipped)}` : ''));
      window.dispatchEvent(new Event('ohc:data-changed'));
    } catch (error) {
      setStatus(t.account.copyStopped(errorText(error)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="notice" role="status">
      {counts ? (
        <>
          {t.account.browserHas(counts.workouts, counts.rides)}{' '}
          <button type="button" disabled={busy} onClick={() => void copy()}>
            {t.account.copyThem}
          </button>{' '}
          <button type="button" className="link" onClick={() => done('')}>
            {t.account.noThanks}
          </button>
          {status && <p>{status}</p>}
        </>
      ) : (
        status
      )}
    </div>
  );
}

import type { Invite, Me, SignupMode, User, UserList } from '@ohc/server/api';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.ts';
import { useI18n } from '../i18n/index.tsx';

/** The signed-in rider's account, and for the admin, who may join and who has. */
export function AccountScreen({ me, onBack }: { me: Me; onBack: () => void }) {
  const { t } = useI18n();
  return (
    <main>
      <header>
        <h1>{t.account.title}</h1>
        <p>
          {t.account.signedInAs} <strong>{me.user.username}</strong>
          {me.user.role === 'admin' && ` (${t.common.admin})`}.{' '}
          <button type="button" className="link" onClick={onBack}>
            {t.common.backToRiding}
          </button>
        </p>
      </header>
      <PasswordForm />
      {me.user.role === 'admin' && <AdminPanel me={me.user} />}
    </main>
  );
}

function PasswordForm() {
  const { t, errorText } = useI18n();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setStatus(null);
    try {
      await api('PUT', '/me/password', { current, password });
      setCurrent('');
      setPassword('');
      setStatus(t.account.passwordChanged);
    } catch (error) {
      setStatus(errorText(error));
    }
  };

  return (
    <section aria-labelledby="password-heading">
      <h2 id="password-heading">{t.account.changePassword}</h2>
      <form className="sign-in" onSubmit={(event) => void submit(event)}>
        <input type="text" name="username" autoComplete="username" hidden readOnly />
        <label>
          {t.account.currentPassword}
          <input
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
          />
        </label>
        <label>
          {t.account.newPassword}
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button type="submit">{t.account.changePassword}</button>
      </form>
      {status && <p role="status">{status}</p>}
    </section>
  );
}

function AdminPanel({ me }: { me: User }) {
  const { t, f, errorText } = useI18n();
  const [list, setList] = useState<UserList | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api<UserList>('GET', '/admin/users').then(setList, (e: unknown) => setError(errorText(e)));
  }, [errorText]);
  useEffect(refresh, [refresh]);

  const run = (work: Promise<unknown>) => {
    setError(null);
    work.then(refresh, (e: unknown) => setError(errorText(e)));
  };

  if (!list) return error ? <p className="notice">{error}</p> : null;
  const inviteLink = invite
    ? `${location.origin}${location.pathname}#/invite/${invite.token}`
    : null;

  return (
    <>
      <section aria-labelledby="signup-heading">
        <h2 id="signup-heading">{t.account.whoCanJoin}</h2>
        <fieldset className="inline">
          <legend className="visually-hidden">{t.account.whoCanCreate}</legend>
          {(
            [
              ['invite', t.account.inviteOnly],
              ['open', t.account.open],
            ] as [SignupMode, string][]
          ).map(([mode, label]) => (
            <label key={mode}>
              <input
                type="radio"
                name="signup"
                checked={list.signup === mode}
                onChange={() => {
                  // Show the choice at once; the refresh afterwards corrects it if refused.
                  setList({ ...list, signup: mode });
                  run(api('PUT', '/admin/signup', { mode }));
                }}
              />{' '}
              {label}
            </label>
          ))}
        </fieldset>
        <p className="meta">{t.account.openHint}</p>
        <button
          type="button"
          onClick={() => {
            setError(null);
            api<Invite>('POST', '/admin/invites').then(setInvite, (e: unknown) =>
              setError(errorText(e)),
            );
          }}
        >
          {t.account.createInvite}
        </button>
        {inviteLink && invite && (
          <p role="status">
            {t.account.inviteHint(f.date(new Date(invite.expiresAt)))}{' '}
            <input
              readOnly
              aria-label={t.account.inviteLink}
              className="invite-link"
              value={inviteLink}
              onFocus={(event) => event.target.select()}
            />{' '}
            <button type="button" onClick={() => void navigator.clipboard?.writeText(inviteLink)}>
              {t.account.copy}
            </button>
          </p>
        )}
      </section>

      <section aria-labelledby="users-heading">
        <h2 id="users-heading">{t.account.accounts}</h2>
        <ul className="history" aria-label={t.account.accounts}>
          {list.users.map((user) => (
            <li key={user.id}>
              <span>
                <strong>{user.username}</strong>
                <span className="route-stats">
                  {' '}
                  {user.role === 'admin' ? t.common.admin : t.common.member} ·{' '}
                  {t.account.since(f.date(new Date(user.createdAt)))}
                </span>
              </span>
              {user.id !== me.id && (
                <span className="actions">
                  {confirm === user.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirm(null);
                          run(api('DELETE', `/admin/users/${encodeURIComponent(user.username)}`));
                        }}
                      >
                        {t.account.confirmDelete(user.username)}
                      </button>
                      <button type="button" onClick={() => setConfirm(null)}>
                        {t.account.keep}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="link" onClick={() => setConfirm(user.id)}>
                      {t.common.delete}
                    </button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
        <p className="meta">
          {t.account.forgotten}{' '}
          <code>docker exec openhomecycling node server.js reset-password USERNAME</code>
        </p>
      </section>
      {error && <p className="notice">{error}</p>}
    </>
  );
}

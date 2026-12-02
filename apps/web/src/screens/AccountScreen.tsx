import type { Invite, Me, SignupMode, User, UserList } from '@ohc/server/api';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.ts';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The signed-in rider's account, and for the admin, who may join and who has. */
export function AccountScreen({ me, onBack }: { me: Me; onBack: () => void }) {
  return (
    <main>
      <header>
        <h1>Account</h1>
        <p>
          Signed in as <strong>{me.user.username}</strong>
          {me.user.role === 'admin' && ' (admin)'}.{' '}
          <button type="button" className="link" onClick={onBack}>
            Back to riding
          </button>
        </p>
      </header>
      <PasswordForm />
      {me.user.role === 'admin' && <AdminPanel me={me.user} />}
    </main>
  );
}

function PasswordForm() {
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
      setStatus('Password changed. You have been signed out everywhere else.');
    } catch (error) {
      setStatus(message(error));
    }
  };

  return (
    <section aria-labelledby="password-heading">
      <h2 id="password-heading">Change password</h2>
      <form className="sign-in" onSubmit={(event) => void submit(event)}>
        <input type="text" name="username" autoComplete="username" hidden readOnly />
        <label>
          Current password
          <input
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
          />
        </label>
        <label>
          New password
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button type="submit">Change password</button>
      </form>
      {status && <p role="status">{status}</p>}
    </section>
  );
}

function AdminPanel({ me }: { me: User }) {
  const [list, setList] = useState<UserList | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api<UserList>('GET', '/admin/users').then(setList, (e: unknown) => setError(message(e)));
  }, []);
  useEffect(refresh, [refresh]);

  const run = (work: Promise<unknown>) => {
    setError(null);
    work.then(refresh, (e: unknown) => setError(message(e)));
  };

  if (!list) return error ? <p className="notice">{error}</p> : null;
  const inviteLink = invite
    ? `${location.origin}${location.pathname}#/invite/${invite.token}`
    : null;

  return (
    <>
      <section aria-labelledby="signup-heading">
        <h2 id="signup-heading">Who can join</h2>
        <fieldset className="inline">
          <legend className="visually-hidden">Who can create an account</legend>
          {(
            [
              ['invite', 'Only people with an invite link'],
              ['open', 'Anyone who can reach this server'],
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
        <p className="meta">
          If this server can be reached from the internet, keep it to invite links.
        </p>
        <button
          type="button"
          onClick={() => {
            setError(null);
            api<Invite>('POST', '/admin/invites').then(setInvite, (e: unknown) =>
              setError(message(e)),
            );
          }}
        >
          Create an invite link
        </button>
        {inviteLink && invite && (
          <p role="status">
            Send this link to one person. It works once, until{' '}
            {new Date(invite.expiresAt).toLocaleDateString()}:{' '}
            <input
              readOnly
              aria-label="Invite link"
              className="invite-link"
              value={inviteLink}
              onFocus={(event) => event.target.select()}
            />{' '}
            <button type="button" onClick={() => void navigator.clipboard?.writeText(inviteLink)}>
              Copy
            </button>
          </p>
        )}
      </section>

      <section aria-labelledby="users-heading">
        <h2 id="users-heading">Accounts</h2>
        <ul className="history" aria-label="Accounts">
          {list.users.map((user) => (
            <li key={user.id}>
              <span>
                <strong>{user.username}</strong>
                <span className="route-stats">
                  {' '}
                  {user.role === 'admin' ? 'admin' : 'member'} · since{' '}
                  {new Date(user.createdAt).toLocaleDateString()}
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
                        Yes, delete {user.username} and everything they made
                      </button>
                      <button type="button" onClick={() => setConfirm(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <button type="button" className="link" onClick={() => setConfirm(user.id)}>
                      Delete
                    </button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
        <p className="meta">
          Forgotten passwords are reset on the server:{' '}
          <code>docker exec openhomecycling node server.js reset-password USERNAME</code>
        </p>
      </section>
      {error && <p className="notice">{error}</p>}
    </>
  );
}

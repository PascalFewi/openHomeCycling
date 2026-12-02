import type { InstanceInfo, Me } from '@ohc/server/api';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, findServer } from '../api/client.ts';

export type AccountState =
  | { status: 'checking' }
  /** A static host such as GitHub Pages: everything stays in the browser. */
  | { status: 'no-server' }
  | { status: 'signed-out'; instance: InstanceInfo }
  | { status: 'signed-in'; instance: InstanceInfo; me: Me };

export interface Account {
  state: AccountState;
  refresh(): Promise<void>;
  signIn(username: string, password: string): Promise<void>;
  signUp(username: string, password: string, invite: string | null): Promise<void>;
  signOut(): Promise<void>;
}

/** Whether there is a server, and who is signed in to it. */
export function useAccount(): Account {
  const [state, setState] = useState<AccountState>({ status: 'checking' });

  const refresh = useCallback(async () => {
    const instance = await findServer();
    if (!instance) {
      setState({ status: 'no-server' });
      return;
    }
    try {
      setState({ status: 'signed-in', instance, me: await api<Me>('GET', '/me') });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) console.warn(error);
      setState({ status: 'signed-out', instance });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signIn = useCallback(
    async (username: string, password: string) => {
      await api('POST', '/sessions', { username, password });
      await refresh();
    },
    [refresh],
  );

  const signUp = useCallback(
    async (username: string, password: string, invite: string | null) => {
      await api('POST', '/accounts', { username, password, invite });
      await refresh();
    },
    [refresh],
  );

  const signOut = useCallback(async () => {
    await api('DELETE', '/sessions/current');
    await refresh();
  }, [refresh]);

  return { state, refresh, signIn, signUp, signOut };
}

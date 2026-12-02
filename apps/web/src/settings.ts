import { DEFAULT_SETTINGS, type RiderSettings, sanitizeSettings } from '@ohc/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api/client.ts';
import type { AccountState } from './account/useAccount.ts';

export type Settings = RiderSettings;
export { DEFAULT_SETTINGS, sanitizeSettings };

const KEY = 'ohc.settings.v1';
/** Wait this long after the last change before sending settings to the server. */
const SYNC_DELAY_MS = 800;

function load(): Settings {
  try {
    return sanitizeSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function keep(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Private browsing can refuse storage; the settings still apply for this visit.
  }
}

/**
 * The rider's settings. Always kept in this browser. Signed in, the account's settings win
 * when the rider signs in, unless the account has none yet, in which case it gets this
 * browser's; after that every change is sent to the server.
 */
export function useSettings(
  account: AccountState,
): [Settings, (change: Partial<Settings>) => void, string | null] {
  const [settings, setSettings] = useState(load);
  const latest = useRef(settings);
  const [syncError, setSyncError] = useState<string | null>(null);
  const signedInAs = account.status === 'signed-in' ? account.me.user.id : null;
  const syncedFor = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const send = useCallback((next: Settings) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      api('PUT', '/me/settings', next).then(
        () => setSyncError(null),
        (error: unknown) =>
          setSyncError(
            `Settings are saved in this browser but not in your account: ${error instanceof Error ? error.message : String(error)}`,
          ),
      );
    }, SYNC_DELAY_MS);
  }, []);

  // On sign-in, take the account's settings, or give it ours.
  useEffect(() => {
    if (account.status !== 'signed-in') {
      syncedFor.current = null;
      return;
    }
    if (syncedFor.current === account.me.user.id) return;
    syncedFor.current = account.me.user.id;
    if (account.me.hasSettings) {
      const fromServer = sanitizeSettings(account.me.settings);
      latest.current = fromServer;
      keep(fromServer);
      setSettings(fromServer);
    } else {
      send(latest.current);
    }
  }, [account, send]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const update = useCallback(
    (change: Partial<Settings>) => {
      const next = sanitizeSettings({ ...latest.current, ...change });
      latest.current = next;
      keep(next);
      setSettings(next);
      if (signedInAs) send(next);
    },
    [signedInAs, send],
  );

  return [settings, update, syncError];
}

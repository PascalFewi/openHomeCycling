import { resolve } from 'node:path';

/** Everything the server reads from its environment. */
export interface Config {
  port: number;
  /** Folder for the database. In the Docker image this is the `/data` volume. */
  dataDir: string;
  /** Folder with the built web app, or null to serve only the API. */
  webDir: string | null;
  /**
   * Folder with the road dataset, served at `/roads/`, to use another dataset than the one in
   * the web app's `roads/` folder (for example a newer build). Null to use that one.
   */
  roadsDir: string | null;
  /**
   * Trust `X-Forwarded-For` and `X-Forwarded-Proto` from a reverse proxy in front of the server
   * (Tailscale Serve, Cloudflare Tunnel, Caddy). Only safe when the server cannot be reached
   * except through that proxy.
   */
  trustProxy: boolean;
  /** Origin the riders use, such as `https://bike.example.ts.net`, if it differs from the server's. */
  publicOrigin: string | null;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

function flag(value: string | undefined, name: string): boolean {
  if (value === undefined || value === '') return false;
  if (['1', 'true', 'yes'].includes(value.toLowerCase())) return true;
  if (['0', 'false', 'no'].includes(value.toLowerCase())) return false;
  throw new ConfigError(`${name} must be true or false, not "${value}"`);
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError(`PORT must be a port number, not "${env.PORT}"`);
  }
  let publicOrigin: string | null = null;
  if (env.OHC_PUBLIC_URL) {
    try {
      publicOrigin = new URL(env.OHC_PUBLIC_URL).origin;
    } catch {
      throw new ConfigError(`OHC_PUBLIC_URL must be a URL, not "${env.OHC_PUBLIC_URL}"`);
    }
  }
  return {
    port,
    dataDir: resolve(env.OHC_DATA_DIR ?? 'data'),
    webDir: env.OHC_WEB_DIR === '' ? null : resolve(env.OHC_WEB_DIR ?? '../web/dist'),
    roadsDir: env.OHC_ROADS_DIR ? resolve(env.OHC_ROADS_DIR) : null,
    trustProxy: flag(env.OHC_TRUST_PROXY, 'OHC_TRUST_PROXY'),
    publicOrigin,
  };
}

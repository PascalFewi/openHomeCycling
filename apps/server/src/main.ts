import { serve } from '@hono/node-server';
import { existsSync } from 'node:fs';
import { createInvite, findUser, listUsers, setPasswordHash } from './accounts.ts';
import { createApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { backupDatabase, openDataDir } from './db.ts';
import { hashPassword, randomPassword } from './password.ts';

const USAGE = `openHomeCycling server

Usage:
  server                        Start the server (the default).
  server backup <file>          Copy the database to <file> while the server keeps running.
  server reset-password <user>  Give <user> a new random password and sign them out everywhere.
  server invite                 Print an invite code from the first admin.
  server users                  List the accounts.

Environment:
  PORT             Port to listen on (3000).
  OHC_DATA_DIR     Folder for the database (./data; /data in Docker).
  OHC_WEB_DIR      Folder with the built web app (../web/dist), empty for API only.
  OHC_PUBLIC_URL   Address riders use, if a proxy is in front (https://bike.example.ts.net).
  OHC_TRUST_PROXY  true if a reverse proxy in front sets X-Forwarded-For and -Proto.
`;

const version = process.env.OHC_VERSION ?? 'dev';

async function main(args: string[]): Promise<number> {
  const config = loadConfig();
  const [command = 'serve', ...rest] = args;

  if (command === 'help' || command === '--help' || command === '-h') {
    console.log(USAGE);
    return 0;
  }

  const db = openDataDir(config.dataDir);
  switch (command) {
    case 'serve': {
      if (config.webDir && !existsSync(config.webDir)) {
        console.warn(`No web app at ${config.webDir}; serving the API only.`);
        config.webDir = null;
      }
      const app = createApp({ db, config, version });
      const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
        console.log(`openHomeCycling ${version} listening on http://localhost:${info.port}`);
        console.log(`Data in ${config.dataDir}`);
      });
      // Docker stops a container with SIGTERM and kills it ten seconds later. Close at once, so
      // SQLite writes its log back into the database file before the process ends.
      const stop = () => {
        server.close();
        (server as { closeAllConnections?: () => void }).closeAllConnections?.();
        db.close();
        process.exit(0);
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      return -1;
    }
    case 'backup': {
      const [file] = rest;
      if (!file) break;
      await backupDatabase(db, file);
      console.log(`Database copied to ${file}`);
      return 0;
    }
    case 'reset-password': {
      const [username] = rest;
      if (!username) break;
      const user = findUser(db, username);
      if (!user) {
        console.error(`No user called ${username}.`);
        return 1;
      }
      const password = randomPassword();
      setPasswordHash(db, user.id, await hashPassword(password));
      console.log(`New password for ${user.username}: ${password}`);
      console.log('They have been signed out everywhere. Ask them to change it after signing in.');
      return 0;
    }
    case 'invite': {
      const admin = listUsers(db).find((u) => u.role === 'admin');
      if (!admin) {
        console.error('There is no admin yet. The first account created becomes the admin.');
        return 1;
      }
      const token = createInvite(db, admin.id, Date.now());
      console.log(`Invite code: ${token}`);
      console.log(`Link: <your address>/#/invite/${token}  (valid for 7 days, once)`);
      return 0;
    }
    case 'users': {
      for (const user of listUsers(db)) {
        console.log(`${user.username}\t${user.role}\t${new Date(user.createdAt).toISOString()}`);
      }
      return 0;
    }
  }
  console.error(USAGE);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (error: unknown) => {
    console.error(error instanceof ConfigError ? error.message : error);
    process.exit(1);
  },
);

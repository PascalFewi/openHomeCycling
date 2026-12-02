# Self-hosting

Run openHomeCycling at home for your household, club or friends. The server adds accounts, a shared workout library and ride history kept in one place; riding itself works the same as on the [public site](https://pascalfewi.github.io/openHomeCycling/).

You need a 64-bit computer that stays on (PC, NAS, Raspberry Pi 4 or 5 with a 64-bit system) with [Docker](https://docs.docker.com/get-started/get-docker/). The image is built for x86-64 and ARM64.

## 1. Start it

```sh
docker run -d --name openhomecycling --restart unless-stopped \
  -p 3000:3000 -v ohc-data:/data \
  ghcr.io/pascalfewi/openhomecycling
```

Everything the server stores is in the `ohc-data` volume: one SQLite database.

## 2. Create the admin account

Open <http://localhost:3000> on the same computer. The page offers to create an account; the first one becomes the admin. Choose a long password.

New accounts need an invite link from then on. To invite someone, open **Account** and choose **Create an invite link**. Each link works once, for seven days. On the same page you can let anyone who reaches the server create an account instead; only do that if the server is not reachable from the internet.

## 3. Reach it from the bike

Browsers only allow Bluetooth on secure pages: HTTPS, or `localhost`. That gives two cases.

- **The trainer is paired with the computer running the server.** Use <http://localhost:3000>. Nothing else to do.
- **The trainer is paired with another device** (a laptop in the pain cave, a tablet, a phone). Plain `http://192.168.x.x:3000` loads, but the browser hides Bluetooth. Put HTTPS in front of the server with one of the options below.

All three options keep the server's port private to the machine and let a proxy do HTTPS. Start the container like this instead, so the port is only open locally, and tell the server it is behind a proxy:

```sh
docker run -d --name openhomecycling --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v ohc-data:/data \
  -e OHC_TRUST_PROXY=true \
  ghcr.io/pascalfewi/openhomecycling
```

`OHC_TRUST_PROXY=true` makes the server believe the proxy about the rider's address (for sign-in rate limits) and about HTTPS (for secure cookies). Only set it when the port is not reachable except through the proxy, as above.

### Option A: Tailscale Serve, private to your devices (recommended)

[Tailscale](https://tailscale.com) connects your own devices, and those of people you invite to your network, without opening anything to the internet. It hands out a real HTTPS certificate.

1. Install Tailscale on the server computer and on every device you ride with, signed in to the same account (or [share the server](https://tailscale.com/kb/1084/sharing) with friends).
2. On the server computer:

   ```sh
   tailscale serve --bg 3000
   ```

   It prints an address like `https://bikes.tail1234.ts.net`. The first time, it may ask you to enable HTTPS for your network in a browser.

3. Open that address on the riding device.

### Option B: Tailscale Funnel, public

Same as option A, but anyone on the internet can open the address, so riders do not need Tailscale. Keep sign-up on invite links.

```sh
tailscale funnel --bg 3000
```

### Option C: Cloudflare Tunnel, on your own domain

For a domain whose DNS is at Cloudflare. The tunnel runs as a second container next to the server and connects out to Cloudflare, so nothing is opened on your router.

1. In the Cloudflare dashboard, under **Networks › Tunnels**, create a tunnel and copy its token (the long `eyJ…` string in the install command). Treat it like a password.
2. Add a public hostname for the tunnel, for example `bike.example.com`, with the service `http://openhomecycling:3000`.
3. Run both containers on one Docker network. The server publishes no port at all:

   ```sh
   docker network create ohc
   docker run -d --name openhomecycling --restart unless-stopped --network ohc \
     -v ohc-data:/data -e OHC_TRUST_PROXY=true -e OHC_PUBLIC_URL=https://bike.example.com \
     ghcr.io/pascalfewi/openhomecycling
   docker run -d --name cloudflared --restart unless-stopped --network ohc \
     cloudflare/cloudflared:latest tunnel --no-autoupdate run --token <TOKEN>
   ```

4. Open `https://bike.example.com`. Keep sign-up on invite links.

## Looking after it

Commands run inside the container with `docker exec openhomecycling node server.js …`:

| Task                             | Command                                                                                                                                                                                                          |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List accounts                    | `docker exec openhomecycling node server.js users`                                                                                                                                                               |
| Reset a forgotten password       | `docker exec openhomecycling node server.js reset-password anna` prints a new password and signs Anna out everywhere. Works for the admin too.                                                                   |
| Invite code without the web page | `docker exec openhomecycling node server.js invite`                                                                                                                                                              |
| Back up while running            | `docker exec openhomecycling node server.js backup /data/backup.db`, then `docker cp openhomecycling:/data/backup.db ./openhomecycling-$(date +%F).db`. Keep the copy on another disk.                           |
| Update                           | Back up, then `docker pull ghcr.io/pascalfewi/openhomecycling`, `docker rm -f openhomecycling`, and the same `docker run` as before. The database is upgraded on start. An older image refuses a newer database. |

To restore a backup, stop the server, replace the database and remove SQLite's journal files next to it, then start again:

```sh
docker stop openhomecycling
docker run --rm -v ohc-data:/data -v "$PWD":/backup node:26-slim sh -c   'rm -f /data/openhomecycling.db-wal /data/openhomecycling.db-shm &&
   cp /backup/openhomecycling-2026-12-02.db /data/openhomecycling.db &&
   chown node:node /data/openhomecycling.db'
docker start openhomecycling
```

### The road map of Switzerland

Free riding and route planning use a dataset of every Swiss road a bicycle may use, with heights. It is inside the image, about the size given in [the dataset notes](DATASET.md), and comes with each update. Riders' browsers load it from your server in small pieces, so nobody else learns where they ride.

To use a newer dataset without waiting for an image, put the `roads-switzerland.pmtiles` from a [`roads-…` release](https://github.com/PascalFewi/openHomeCycling/releases) in a folder, mount it, and point the server at it:

```sh
docker run … -v /srv/ohc-roads:/roads:ro -e OHC_ROADS_DIR=/roads ghcr.io/pascalfewi/openhomecycling
```

Swap the file only while nobody rides: node numbers differ between builds.

### Docker Compose

The same as option A or B, as a `compose.yaml`:

```yaml
services:
  openhomecycling:
    image: ghcr.io/pascalfewi/openhomecycling
    restart: unless-stopped
    ports:
      - 127.0.0.1:3000:3000
    environment:
      OHC_TRUST_PROXY: 'true'
    volumes:
      - ohc-data:/data
volumes:
  ohc-data:
```

## Settings

| Variable          | Default    | Meaning                                                                                                                     |
| ----------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| `PORT`            | `3000`     | Port inside the container.                                                                                                  |
| `OHC_DATA_DIR`    | `/data`    | Folder for the database.                                                                                                    |
| `OHC_TRUST_PROXY` | `false`    | Trust `X-Forwarded-For` and `X-Forwarded-Proto` from a proxy in front. See section 3.                                       |
| `OHC_PUBLIC_URL`  | none       | The address riders use, if a proxy in front changes it. Used to recognise requests from the app and for HTTPS-only cookies. |
| `OHC_WEB_DIR`     | `/app/web` | The web app. Set it to an empty value to serve only the API.                                                                |
| `OHC_ROADS_DIR`   | none       | A folder with a road dataset to serve at `/roads/` instead of the one in the image. See "The road map of Switzerland".      |

## What the server protects, and what it does not

- Passwords are stored as Argon2id hashes. Sign-in and sign-up are rate limited per address and per username.
- The session cookie cannot be read by scripts, is not sent with requests from other sites, and is marked HTTPS-only when the server is reached over HTTPS. The database keeps only a hash of each session.
- Requests from other sites are refused, and the page may only load code from the server itself.
- Workouts are private unless their owner makes them unlisted or public, and even then only people with an account on your server see them. Rides and settings, including weight, are only ever shown to their owner.
- The server does not send email, so there is no password reset by mail: the admin resets passwords with the command above.
- There is no limit on how much one account stores. Invite people you trust.

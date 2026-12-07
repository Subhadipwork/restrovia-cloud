# Table QR ordering gateway

Guests who scan a Table QR code reach the café's POS through the ordering gateway. The gateway is
FloCafe's reference gateway in the `gateway/` folder of `restrovia-pos`; Restrovia runs one per
environment:

| Environment | Gateway address          | Free café names                              | Restrovia Cloud        |
| ----------- | ------------------------ | -------------------------------------------- | ---------------------- |
| Production  | `gateway.restrovia.in`   | `<café>-<4 characters>.order.restrovia.in`   | `cloud.restrovia.in`   |
| Development | `gateway.restrovia.shop` | `<café>-<4 characters>.order.restrovia.shop` | `cloud.restrovia.shop` |

The gateway address (`GATEWAY_HOST`) and the parent of café names (`GATEWAY_FREE_DOMAIN`) must be
different names, neither under the other. The gateway answers enrolment, POS connections and its
admin API only on its own address, and refuses any café name under it.

## How a café connects

1. The café gets the `table_qr` add-on (or `online_ordering`).
2. The POS calls `POST /api/pos/gateway/enrollment` on Restrovia Cloud.
3. The API enrols the café with the gateway's operator setup code (`GATEWAY_ENROLLMENT_TOKEN`):
   a new café gets a free name from its store name; a café enrolled before gets its address in
   `gateway_enrollments` again, so printed QR codes keep working after a reinstall or a restore.
4. The API returns the gateway address and that café's credential. The POS keeps the credential
   in the computer's secure storage and connects out to the gateway over a WebSocket.

The setup code never leaves the API: whoever holds it can enrol and replace any café's address.
Operator enrolment puts the café on the gateway's paid plan, so the free plan's limits don't apply.
Open enrolment stays off.

## Install (production VPS, PM2)

Same layout as [DEPLOY_VPS.md](DEPLOY_VPS.md): code in `/srv/restrovia`, settings in
`/srv/restrovia/env`, processes run as `deploy`. Run the commands as root.

| What                                                       | Where                                                                                  |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Code (restrovia-pos `main`, only `gateway/` and `shared/`) | `/srv/restrovia/gateway`                                                               |
| Settings                                                   | `/srv/restrovia/env/gateway.env`                                                       |
| Cafés on the gateway                                       | `/srv/restrovia/gateway-data/stores.json`                                              |
| Process                                                    | PM2 `restrovia-gateway` on `127.0.0.1:8787`                                            |
| HTTPS                                                      | Caddy: `on_demand_tls` in the global block, `/etc/caddy/sites/restrovia-gateway.caddy` |

### 1. Read-only deploy key

`restrovia-pos` is a private repository, so the server clones it with its own read-only key:

```sh
sudo -u deploy bash -lc 'ssh-keygen -t ed25519 -f ~/.ssh/restrovia_pos_read -N "" -C restrovia-gateway-read && cat ~/.ssh/restrovia_pos_read.pub'
```

Add the printed public key to restrovia-pos under Settings → Deploy keys, with write access off.

### 2. Clone and build

The gateway is built with restrovia-pos's `shared/` folder, so the sparse checkout takes both
folders. The POS app itself is not downloaded.

```sh
install -d -o deploy -g deploy -m 755 /srv/restrovia/gateway
install -d -o deploy -g deploy -m 700 /srv/restrovia/gateway-data
sudo -u deploy bash -lc 'export GIT_SSH_COMMAND="ssh -i ~/.ssh/restrovia_pos_read -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
  git clone --filter=blob:none --sparse --branch main git@github.com:Subhadipwork/restrovia-pos.git /srv/restrovia/gateway
  cd /srv/restrovia/gateway && git sparse-checkout set gateway shared
  git config core.sshCommand "ssh -i ~/.ssh/restrovia_pos_read -o IdentitiesOnly=yes"'
sudo -u deploy bash -lc 'cd /srv/restrovia/gateway/gateway && npm ci && npm run build'
```

### 3. Settings

`/srv/restrovia/env/gateway.env` (mode 600, owner `deploy`), with three new secrets. The command
leaves an existing file alone:

```sh
[ -e /srv/restrovia/env/gateway.env ] || { umask 077; cat > /srv/restrovia/env/gateway.env <<ENV
GATEWAY_HOST=gateway.restrovia.in
GATEWAY_FREE_DOMAIN=order.restrovia.in
GATEWAY_PORT=8787
GATEWAY_BIND=127.0.0.1
GATEWAY_DATA_DIR=/srv/restrovia/gateway-data
GATEWAY_TRUST_PROXY=true
GATEWAY_ENROLLMENT_TOKEN=$(openssl rand -hex 24)
GATEWAY_TLS_ASK_KEY=$(openssl rand -hex 24)
GATEWAY_ADMIN_TOKEN=$(openssl rand -hex 24)
ENV
chown deploy:deploy /srv/restrovia/env/gateway.env; }
```

### 4. Start

`ops/ecosystem.config.cjs` lists `restrovia-gateway` once
`/srv/restrovia/gateway/gateway/dist/gateway/src/main.js` exists. `ops/deploy.sh` does not start
or update it; start it once:

```sh
sudo -u deploy bash -lc 'cd /srv/restrovia/cloud && pm2 start ops/ecosystem.config.cjs --only restrovia-gateway && pm2 save'
curl -s http://127.0.0.1:8787/healthz   # {"ok":true}
```

### 5. Connect Restrovia Cloud

Set the gateway address and the gateway's enrolment code in `cloud.env`, check the file, and
restart the API (it reads `cloud.env` at every start). Each line is replaced where it exists (the
[DEPLOY_VPS.md](DEPLOY_VPS.md) template has both, the code empty) and added where it doesn't:

```sh
ENV=/srv/restrovia/env/cloud.env
TOKEN=$(grep '^GATEWAY_ENROLLMENT_TOKEN=' /srv/restrovia/env/gateway.env | cut -d= -f2)
set_env() { grep -q "^$1=" "$ENV" && sed -i "s|^$1=.*|$1=$2|" "$ENV" || printf '\n%s=%s\n' "$1" "$2" >> "$ENV"; }
set_env GATEWAY_URL https://gateway.restrovia.in
set_env GATEWAY_ENROLLMENT_TOKEN "$TOKEN"
sudo -u deploy bash -lc '/srv/restrovia/cloud/ops/deploy.sh --check && pm2 restart restrovia-api'
```

## DNS and certificates

- In Cloudflare, `gateway`, `order` and `*.order` are A records to the server, **DNS only** (grey
  cloud). Cloudflare's free certificate covers one level (`*.restrovia.in`), not
  `*.order.restrovia.in`: proxied, every café page shows phones a certificate error. Each record
  carries a comment saying so.
- Caddy asks the gateway before it issues a café's certificate (on-demand TLS), so it only issues
  for cafés the gateway knows. In the global options block at the top of `/etc/caddy/Caddyfile`,
  next to the existing `servers` block:

  ```caddy
  on_demand_tls {
  	ask http://127.0.0.1:8787/v1/tls/allow?key=<GATEWAY_TLS_ASK_KEY>
  }
  ```

- `/etc/caddy/sites/restrovia-gateway.caddy`:

  ```caddy
  gateway.restrovia.in {
  	reverse_proxy 127.0.0.1:8787
  }

  *.order.restrovia.in {
  	tls {
  		on_demand
  	}
  	reverse_proxy 127.0.0.1:8787
  }
  ```

  A café that connects its own domain (a CNAME to `gateway.restrovia.in`) also needs a catch-all
  `https://` site with `tls { on_demand }`. Leave it out until a café asks: on a shared Caddy it
  answers for every host no other site claims.

- Validate as the `caddy` user (as root it leaves root-owned files that break the next reload),
  then reload:

  ```sh
  cd / && sudo -u caddy caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
  ```

  `gateway.restrovia.in` gets its certificate at the reload; a café's name gets one on its first
  visit.

## Updating

The gateway runs restrovia-pos `main`. Pull, rebuild and restart:

```sh
sudo -u deploy bash -lc 'cd /srv/restrovia/gateway && git pull --ff-only && cd gateway && npm ci && npm run build && pm2 restart restrovia-gateway'
```

## Backups and checks

- Back up `/srv/restrovia/gateway-data/stores.json` with the database backup. Losing it disconnects
  every café until it enrols again (the POS does that by itself after a restore; otherwise press
  Connect in the POS under Settings → Online ordering).
- Health: `curl https://gateway.restrovia.in/healthz` answers `{"ok":true}`.
- Cafés on the gateway, and a certificate refused for an unknown name (`403`):

  ```sh
  ADMIN=$(grep '^GATEWAY_ADMIN_TOKEN=' /srv/restrovia/env/gateway.env | cut -d= -f2)
  curl -s -H "Authorization: Bearer $ADMIN" https://gateway.restrovia.in/v1/admin/stores
  KEY=$(grep '^GATEWAY_TLS_ASK_KEY=' /srv/restrovia/env/gateway.env | cut -d= -f2)
  curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:8787/v1/tls/allow?key=$KEY&domain=nobody.order.restrovia.in"
  ```

- Logs: `sudo -u deploy pm2 logs restrovia-gateway`.

## Development

The development server (`restrovia.shop`) runs the same way with `GATEWAY_HOST=gateway.restrovia.shop`,
`GATEWAY_FREE_DOMAIN=order.restrovia.shop`, its own three secrets, and
`GATEWAY_URL=https://gateway.restrovia.shop` in the development API's settings.

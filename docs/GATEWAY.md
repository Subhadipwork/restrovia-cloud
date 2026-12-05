# Table QR ordering gateway

Guests who scan a Table QR code reach the café's POS through the ordering gateway. The gateway is
FloCafe's reference gateway in the `gateway/` folder of `restrovia-pos`; Restrovia runs one per
environment:

| Environment | Gateway host | Free café names | Restrovia Cloud |
| --- | --- | --- | --- |
| Production | `order.restrovia.in` | `<café>-<4 characters>.order.restrovia.in` | `cloud.restrovia.in` |
| Development | `order.restrovia.shop` | `<café>-<4 characters>.order.restrovia.shop` | `cloud.restrovia.shop` |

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
`/srv/restrovia/env`, processes run as `deploy`.

```sh
# The gateway is built with restrovia-pos's shared/ folder, so check out both folders.
sudo -u deploy git clone --filter=blob:none --sparse https://github.com/Subhadipwork/restrovia-pos.git /srv/restrovia/gateway
cd /srv/restrovia/gateway
sudo -u deploy git sparse-checkout set gateway shared
sudo -u deploy git checkout production
cd gateway && sudo -u deploy npm ci && sudo -u deploy npm run build
```

`/srv/restrovia/env/gateway.env` (mode 600, owner `deploy`):

```sh
GATEWAY_HOST=order.restrovia.in
GATEWAY_FREE_DOMAIN=order.restrovia.in
GATEWAY_PORT=8787
GATEWAY_BIND=127.0.0.1
GATEWAY_DATA_DIR=/srv/restrovia/gateway-data
GATEWAY_TRUST_PROXY=true
# openssl rand -hex 24 for each. GATEWAY_ENROLLMENT_TOKEN also goes in cloud.env.
GATEWAY_ENROLLMENT_TOKEN=
GATEWAY_TLS_ASK_KEY=
GATEWAY_ADMIN_TOKEN=
```

Then in `/srv/restrovia/env/cloud.env` set `GATEWAY_URL=https://order.restrovia.in` and the same
`GATEWAY_ENROLLMENT_TOKEN`, and restart: `pm2 startOrReload ops/ecosystem.config.cjs` from the
cloud folder. `ops/ecosystem.config.cjs` starts `restrovia-gateway` once
`/srv/restrovia/gateway/gateway/dist/gateway/src/main.js` exists.

## DNS and certificates

- `order.restrovia.in` and `*.order.restrovia.in`: A records to the server, **DNS only** (not
  proxied). Cloudflare's free certificates cover one level (`*.restrovia.in`), not
  `*.order.restrovia.in`, so Caddy issues each café's certificate itself.
- Caddy asks the gateway before issuing one (on-demand TLS), so it only issues for cafés the gateway
  knows. Add to the global options block of `/etc/caddy/Caddyfile`:

  ```caddy
  on_demand_tls {
  	ask http://127.0.0.1:8787/v1/tls/allow?key=<GATEWAY_TLS_ASK_KEY>
  }
  ```

- `/etc/caddy/sites/restrovia-gateway.caddy`:

  ```caddy
  order.restrovia.in {
  	reverse_proxy 127.0.0.1:8787
  }

  *.order.restrovia.in {
  	tls {
  		on_demand
  	}
  	reverse_proxy 127.0.0.1:8787
  }
  ```

  A café that connects its own domain (a CNAME to `order.restrovia.in`) also needs a catch-all
  `https://` site with `tls { on_demand }`. Leave it out until a café asks: on a shared Caddy it
  answers for every host no other site claims.

Validate with `sudo -u caddy caddy validate --config /etc/caddy/Caddyfile`, then reload.

## Backups and checks

- Back up `/srv/restrovia/gateway-data/stores.json` with the database backup. Losing it disconnects
  every café until it enrols again (the POS does that by itself after a restore; otherwise press
  Connect in the POS under Settings → Online ordering).
- Health: `curl https://order.restrovia.in/healthz` answers `{"ok":true}`.
- Cafés on the gateway:
  `curl -H "Authorization: Bearer $GATEWAY_ADMIN_TOKEN" https://order.restrovia.in/v1/admin/stores`.

## Development

The development server (`restrovia.shop`) runs the same way with `order.restrovia.shop`, its own
three secrets, and `GATEWAY_URL=https://order.restrovia.shop` in the development API's settings.

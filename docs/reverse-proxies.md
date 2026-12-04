# Running Calomir behind a reverse proxy

Calomir listens on plain HTTP, on port **8080** by default (`PORT`, `HOST`; see [environment-variables.md](environment-variables.md)). Put a reverse proxy in front of it to serve HTTPS.

This page has ready-made configurations for SWAG, Nginx Proxy Manager, Caddy, Traefik, plain nginx and Cloudflare Tunnels. Every one of them needs the same two things from you:
1. The proxy must pass on who the visitor is and how they arrived: the `Host`, `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For` headers. All the configurations below do.
2. Calomir must **trust** the proxy, or it ignores those headers. That's step 1 below, and the step most often missed.

## What Calomir needs from a proxy

- **Its own subdomain,** for example `calomir.example.com`. **Subfolders (`example.com/calomir/`) aren't supported**: the pages, `/api` and the sign-in addresses are all served from `/`.
- **Trusted forwarded headers.** Calomir works out its public address from `X-Forwarded-Proto` and `X-Forwarded-Host` (or `Host`), and the visitor's address from `X-Forwarded-For`, but **only for requests from a proxy listed in `trustedProxies`**. When it's left out:
  - single sign-on sends `http://…` redirect URIs that the provider refuses;
  - sign-in cookies lose their `Secure` flag, and HSTS isn't sent;
  - the audit log and the password-guessing limits see the proxy's address instead of the visitor's.
- **Request bodies up to about 5 MB.** Widget packages are uploaded as up to 4 MB of JSON. nginx allows 1 MB by default, so the nginx-based configurations below raise it.
- **Live updates** use Server-Sent Events at `/api/menu/events`, not WebSockets.
  - Calomir sends `X-Accel-Buffering: no`, so nginx doesn't buffer them.
  - It sends a keep-alive every 25 seconds, so the usual 60-second proxy timeouts are fine.
  - WebSocket settings neither help nor hurt.
- **Leave framing and content-security headers to Calomir.**
  - It sends its own `Content-Security-Policy` and `frame-ancestors 'self'`.
  - A proxy that adds `X-Frame-Options: DENY` or its own `Content-Security-Policy` breaks the widgets on Home, which are iframes on the same site. `SAMEORIGIN` is fine.
  - Calomir also sends `Strict-Transport-Security` itself once it knows the request came over HTTPS.

## Step 1: tell Calomir which proxies to trust

Proxy trust lives in `DATA_DIR/config.json` (`/data/config.json` in the image), in the `trustedProxies` list. There's no environment variable for it.

Each entry can be:

| Entry | Trusts |
|---|---|
| `"loopback"` | `127.0.0.1` and `::1`. For a proxy on the same machine that reaches Calomir through a published port on `127.0.0.1`. |
| `"uniquelocal"` | Private networks: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` and `fc00::/7`. Covers a proxy in another container on a Docker network. |
| `"172.18.0.0/16"`, `"192.168.1.10"` | Exactly that network or address, which is tighter. Find a Docker network's subnet with `docker network inspect <network>`. |

Set it and restart. This works before or after setup; setup keeps the entry.

```sh
docker exec calomir node -e "
const fs = require('fs'), f = '/data/config.json';
const c = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { version: 1 };
c.trustedProxies = ['uniquelocal'];
fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 });
"
docker restart calomir
```

The resulting file looks like this:

```json
{
  "version": 1,
  "database": { "url": "sqlite:/data/calomir.db" },
  "trustedProxies": ["uniquelocal"]
}
```

**Keep Calomir reachable only through the proxy.** Anyone who can reach Calomir directly from a trusted address can claim any visitor address in `X-Forwarded-For`. With a proxy on the same Docker network, don't publish Calomir's port at all (no `ports:`). With a proxy on the host, publish it on `127.0.0.1` only (`127.0.0.1:8080:8080`).

The visitor's address also matters for [single-user mode](../README.md#single-user-mode)'s `allowedNetworks`, which only sees real visitor addresses once the proxy is trusted.

## Step 2: configure your proxy

The examples use `calomir.example.com`, and a Calomir container named `calomir` on the same Docker network as the proxy. Change both to match your setup.

### SWAG (LinuxServer.io)

Save this as `/config/nginx/proxy-confs/calomir.subdomain.conf`, then restart SWAG. Add `calomir` to SWAG's `SUBDOMAINS` (or use a wildcard certificate), and point a DNS record for `calomir` at SWAG.

```nginx
## Version 2026/12/01
# make sure that your calomir container is named calomir
# make sure that your dns has a cname set for calomir
# Calomir must trust SWAG: add "uniquelocal" (or SWAG's Docker network) to trustedProxies in /data/config.json.

server {
    listen 443 ssl;
    listen [::]:443 ssl;

    server_name calomir.*;

    include /config/nginx/ssl.conf;

    # Widget packages are uploaded as up to 4 MB of JSON.
    client_max_body_size 8m;

    # Docker's DNS, so nginx finds the calomir container even after it restarts.
    # (Newer SWAG versions ship this as /config/nginx/resolver.conf; use one or the other, not both.)
    resolver 127.0.0.11 valid=30s;

    location / {
        # Calomir signs people in itself (local accounts or single sign-on), so no SWAG auth here.
        # See "Forward auth" below before adding authelia.conf or authentik.conf.

        include /config/nginx/proxy.conf;
        set $upstream_app calomir;
        set $upstream_port 8080;
        set $upstream_proto http;
        proxy_pass $upstream_proto://$upstream_app:$upstream_port;
    }
}
```

SWAG's `proxy.conf` already sends `Host`, `X-Forwarded-Proto`, `X-Forwarded-Host`, `X-Forwarded-For` and `X-Real-IP`, so nothing else is needed.

**Subfolders:** a `calomir.subfolder.conf` won't work, because Calomir only runs at the root of its own subdomain.

### Nginx Proxy Manager

Add a **Proxy Host**:

| Tab | Setting | Value |
|---|---|---|
| Details | Domain Names | `calomir.example.com` |
| Details | Scheme | `http` |
| Details | Forward Hostname / IP | `calomir` (the container name, on the same Docker network as NPM) |
| Details | Forward Port | `8080` |
| Details | Cache Assets | off |
| Details | Block Common Exploits | on (optional) |
| Details | Websockets Support | optional (Calomir uses Server-Sent Events, which work either way) |
| SSL | SSL Certificate | Request a new certificate, or pick yours |
| SSL | Force SSL | on |
| SSL | HTTP/2 Support | on |
| SSL | HSTS Enabled | optional (Calomir sends HSTS itself) |

NPM's defaults send `Host`, `X-Forwarded-Proto`, `X-Forwarded-For` and `X-Real-IP`. In the **Advanced** tab, add the header NPM leaves out, plus a larger upload limit:

```nginx
proxy_set_header X-Forwarded-Host $host;
client_max_body_size 8m;
```

Then add NPM's Docker network (or `"uniquelocal"`) to `trustedProxies`.

### Caddy

```caddyfile
calomir.example.com {
	reverse_proxy calomir:8080
}
```

Caddy gets the certificate itself, keeps the original `Host`, and sets `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For`. It has no default body-size limit and streams Server-Sent Events as they come.
- **Caddy on the host:** with Calomir published on `127.0.0.1:8080`, use `reverse_proxy 127.0.0.1:8080` and trust `"loopback"`.
- **Caddy in Docker:** trust its Docker network (or `"uniquelocal"`).

### Traefik (v2 and v3)

Labels on the `calomir` service. This assumes an entrypoint named `websecure` and a certificate resolver named `letsencrypt`; change those names to match your Traefik setup.

```yaml
services:
  calomir:
    image: ghcr.io/shalar/calomir:1.1.0-alpha.4
    restart: unless-stopped
    volumes:
      - calomir-data:/data
    networks:
      - proxy            # the network Traefik uses
    # No "ports:": Traefik reaches Calomir over the Docker network.
    labels:
      - traefik.enable=true
      - traefik.docker.network=proxy
      - traefik.http.routers.calomir.rule=Host(`calomir.example.com`)
      - traefik.http.routers.calomir.entrypoints=websecure
      - traefik.http.routers.calomir.tls=true
      - traefik.http.routers.calomir.tls.certresolver=letsencrypt
      - traefik.http.services.calomir.loadbalancer.server.port=8080

networks:
  proxy:
    external: true

volumes:
  calomir-data:
```

Traefik keeps the original `Host` and sets `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For` itself. Trust its Docker network (or `"uniquelocal"`) in `trustedProxies`.
- **Something else in front of Traefik** (such as Cloudflare): Traefik replaces forwarded headers from senders it doesn't trust. List that front proxy under the entrypoint's `forwardedHeaders.trustedIPs`, or the visitor's address and scheme are lost before they reach Calomir.
- **Labels are the same in v2 and v3.**

### Plain nginx

A complete server block, with HTTPS on the proxy and Calomir published on `127.0.0.1:8080`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name calomir.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name calomir.example.com;

    ssl_certificate     /etc/letsencrypt/live/calomir.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/calomir.example.com/privkey.pem;

    # Widget packages are uploaded as up to 4 MB of JSON.
    client_max_body_size 8m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host  $host;

        # Live updates are Server-Sent Events: Calomir already asks nginx not to buffer them
        # (X-Accel-Buffering: no) and sends a keep-alive every 25 s, well inside the 60 s default timeout.
        # Calomir doesn't use WebSockets, so no Upgrade/Connection headers are needed.
    }
}
```

Trust `"loopback"`. If nginx runs in Docker next to Calomir, trust its network instead and use `proxy_pass http://calomir:8080;`.

### Cloudflare Tunnels (`cloudflared`)

Run `cloudflared` as a container on the same Docker network as Calomir. Then route the hostname to it in one of two ways.

**In the Zero Trust dashboard** (Networks → Tunnels → your tunnel → Public Hostname):

| Setting | Value |
|---|---|
| Subdomain / Domain | `calomir` / `example.com` |
| Service Type | `HTTP` |
| URL | `calomir:8080` |
| Additional settings → HTTP Settings → HTTP Host Header | leave empty (the public hostname is passed on) |

**Or in a locally managed `config.yml`:**

```yaml
tunnel: <tunnel-id>
credentials-file: /etc/cloudflared/<tunnel-id>.json

ingress:
  - hostname: calomir.example.com
    service: http://calomir:8080
  - service: http_status:404
```

Cloudflare ends HTTPS at its edge and the tunnel forwards plain HTTP. `cloudflared` passes the public hostname as `Host`, and sets `X-Forwarded-Proto: https` and `X-Forwarded-For`.
- **Trust:** trust the network `cloudflared` reaches Calomir from (its Docker network, or `"uniquelocal"`).
- **Check it:** run the checks below once it's up.
- **Cloudflare Access** in front of the hostname is a form of forward auth; see that section below.

## Check that it worked

1. **HTTPS is recognised.** Calomir sends HSTS only on requests it knows came over HTTPS:
   ```sh
   curl -sI https://calomir.example.com/ | grep -i strict-transport-security
   ```
   Expected: `strict-transport-security: max-age=31536000`. No such line means Calomir isn't trusting the proxy, or the proxy doesn't send `X-Forwarded-Proto`.
2. **Single sign-on addresses are right** (once a provider is set up; replace `authentik` with its slug):
   ```sh
   curl -s -o /dev/null -w '%{redirect_url}\n' https://calomir.example.com/api/auth/oidc/authentik/start
   ```
   Expected: the address contains `redirect_uri=https%3A%2F%2Fcalomir.example.com%2Fapi%2Fauth%2Foidc%2Fauthentik%2Fcallback`.
3. **Visitor addresses are recorded.** Sign in, then look at **Settings → System → Audit log**: the IP column should show your address, not the proxy's.

## Troubleshooting

### Single sign-on behind a proxy

Calomir builds its single sign-on addresses from the address it was reached at:
- the redirect URI: `https://calomir.example.com/api/auth/oidc/<slug>/callback`;
- the post-logout redirect: `https://calomir.example.com/signin?signed_out`.

The identity provider compares these with the ones you registered, character for character.

- **"Invalid redirect URI" or a `redirect_uri` mismatch, with `http://` where you registered `https://`.** Calomir doesn't trust the proxy, so it ignored `X-Forwarded-Proto`. Add the proxy to `trustedProxies` and restart (step 1), then run check 2.
- **Mismatch on the host name or port** (`calomir:8080`, `localhost`, or an internal name). The proxy isn't passing the original `Host` or `X-Forwarded-Host`. With nginx, `proxy_set_header Host $host;` is required, because nginx's default sends the upstream name instead.
- **"The sign-in attempt wasn't started in this browser" after coming back from the provider.** The short-lived sign-in cookie was set for a different address than the callback came back to. Usually it's the same cause as above. Otherwise something rewrites the host between the start and the callback, for example visiting by IP address and coming back by name.
- **Not signed back out of the provider when signing out.** Register `https://calomir.example.com/signin?signed_out` with the provider. In Authentik that's a redirect URI of type **Logout**, with an invalidation flow that signs out of Authentik; see the README's single sign-on section.
- **Secure cookies.** Calomir marks its cookies `Secure` only when it knows the visit is HTTPS. Behind an untrusted proxy they're sent without `Secure`, which still works but is weaker. Fixing trust fixes this too.

### Forward auth (Authelia, Authentik proxy outposts, Cloudflare Access, …)

Calomir signs people in itself, with local accounts or with OpenID Connect directly against your provider. It can also sign them in automatically when they're already signed in at the provider: see "Automatic sign-in and signing out" in the README. So you don't need forward auth in front of it, and putting it in front of everything causes problems:

- **Widgets on Home stop working.** Their files under `/api/widget-ui/` are loaded from a sandboxed frame. Browsers send no cookies for those requests, so forward auth refuses them.
- **The provider can't reach the back-channel logout endpoint** (`/api/auth/oidc/<slug>/backchannel-logout`). That's a server-to-server call with no browser session.
- **The break-glass sign-in** at `/signin?local` becomes unreachable when the provider is down, the very time you need it.
- **People sign in twice:** once at the proxy, once at Calomir.

If you must keep forward auth (for example, a policy that everything on the network sits behind Authelia), leave out at least:
- `/api/widget-ui/`
- `/api/auth/` (the sign-in, single sign-on callback and back-channel logout routes)
- `/signin`
- `/health`

Check the result with a widget on Home and a full sign-in and sign-out.

### Other symptoms

- **"413 Request Entity Too Large" when uploading a widget package.** Raise the proxy's body limit: `client_max_body_size 8m;` for nginx, SWAG and NPM.
- **The menu doesn't update live until a reload.** Something is buffering `/api/menu/events`. Check that the proxy doesn't override `X-Accel-Buffering`, and that no compression or caching layer holds back `text/event-stream` responses.
- **Widgets are blank, or show "This widget didn't start".** The proxy may be adding `X-Frame-Options: DENY` or its own `Content-Security-Policy`. Remove those for Calomir (`SAMEORIGIN` is fine).
- **Calomir is under a subfolder** (`example.com/calomir`). Not supported; give it its own subdomain.

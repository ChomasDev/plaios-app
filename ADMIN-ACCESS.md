# Main access

Main serves the management UI, private chat, configuration, logs, plugin controls and Vite assets on one origin. Access to Main grants administration of the running agent. The access check applies to all of those paths, including `/api/health`, and to WebSocket upgrades.

The guard runs on **Main's HTTP listener**. A dedicated plugin port (`webPort`) serves its static launcher and `GET /health` on loopback without administrator authentication. The browser then requests the actual panel from Main, where the guard runs. A plugin that creates its own server must secure that server independently.

## On the same machine

The default accepts connections from the loopback interface with an exact loopback Host and Main port. Open `http://127.0.0.1:3100/` or `http://localhost:3100/` for the default port. IPv6 loopback is supported. A wildcard bind does not authorize other machines. Prefer binding Main to loopback in `plaios.yaml`.

```yaml
server:
  host: 127.0.0.1
  port: 3100
```

Local processes can manage the agent in this mode. Configure authentication on a shared machine. Never expose the unauthenticated listener through a proxy that rewrites requests to look local.

## From another machine

For a personal installation, keep Main on loopback and forward the same port through a trusted tunnel. For example, replace the destination below with your SSH host.

```sh
ssh -N -L 127.0.0.1:3100:127.0.0.1:3100 user@agent-host
```

Open `http://127.0.0.1:3100/` locally. Keep both ends of the forwarding rule local. Access to the forwarded port grants the same privileges as sitting at the host.

For a private HTTPS reverse proxy, configure both variables in the **host process environment** and restart Main.

| Variable | Value |
| --- | --- |
| `PLAIOS_ADMIN_TOKEN` | A new, secret random bearer token. Use at least 32 random bytes encoded as base64url. |
| `PLAIOS_ADMIN_ORIGIN` | One exact HTTPS origin such as `https://main.private.example:8443`. Omit paths, query strings, user information and fragments. |

An empty or malformed token, an invalid origin or an origin without a token stops startup. The host checks token syntax. Choose the randomness and length when you generate the secret. A token alone protects local and tunneled access. With a token, **every Main request** requires it, including requests from loopback.

- Bind the backend to loopback. Restrict the proxy to trusted clients. Terminate TLS at the proxy, validate the external Host and preserve it with its nonstandard port. Pass the original Origin, Referer, Authorization and WebSocket upgrade headers through unchanged. Disable caching and credential logging at the proxy.
- Browser users enter username `plaios` and the token as the password when challenged. HTTP Basic credentials require a [protected transport](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Authentication#security_of_basic_authentication).
- Native callers can send one `Authorization: Bearer <token>` header. Keep the token out of URLs, frontend variables, project files and logs. Query parameters never authenticate access. Vite's own socket token is separate.
- Rotate access by replacing the token in the service environment and restarting the host. The token grants a single administrator identity.

The proxy setting adds one accepted authority and leaves loopback access available with the same token. Main recognizes the proxy by its exact `Host`, without checking a proxy peer allowlist or terminating TLS. Restrict direct access to the backend. A valid bearer token cannot authorize an arbitrary `Host`.

Keep the administrator variables in the host process. The host rejects plugin environment bindings for `PLAIOS_ADMIN_*` and filters these names from injected environment views. Review plugins as trusted code because they share the host process.

## Browser and desktop behavior

Main checks the socket peer for loopback requests. For both loopback and proxy requests it validates Host and any browser Origin, Referer and [Fetch Metadata](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html#use-fetch-metadata-headers-to-verify-nature-of-the-request) headers. The original authority, scheme and port must agree. Main disables cross-origin API access. Forwarding headers cannot establish identity. Local requests with `Forwarded` or `X-Forwarded-*` headers are rejected when authentication is disabled.

- A dedicated loopback port normally frames `/#plugin/…`. Main receives a navigation to `/` because the fragment stays in the browser. The local frame exception requires a GET navigation with no Origin or Referer and covers only that shell. Local pages allow their own origin and HTTP [frame ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors) on `127.0.0.1` or `localhost`. Private HTTPS pages allow only their own origin. With Basic authentication, open the exact Main origin first to authenticate.
- A native mutation without browser origin metadata should send `Content-Type: application/json`. Uploads use `X-File-Name` and their file type. A bearer-authenticated API client can also make an empty POST. Plain cross-origin forms and opaque origins are denied.
- Vite WebSocket clients must send a matching Origin and meet the same credential requirements. Main uses the HTTP server's upgrade listener. A separate HMR listener is unsupported.

### PLAIOS Desktop

Desktop opens `/?embed` in a webview. Its native process sends JSON directly for chat, history and voice. The pairing credential for the separate desktop socket on port 4777 does not authenticate Main.

When Main uses a token, supply the matching `PLAIOS_ADMIN_TOKEN` in Desktop's launch environment. Set the Desktop `PLAIOS_ADMIN_ORIGIN` to the exact origin in its Main connection settings, including scheme and port. In the table, “Unset” means omitting the variable entirely. An empty value on the server fails validation. Older clients need an update to use token mode.

| Connection | Server `PLAIOS_ADMIN_ORIGIN` | Desktop `PLAIOS_ADMIN_ORIGIN` |
| --- | --- | --- |
| Default loopback or same-port tunnel without a token | Unset | Unset |
| Loopback or same-port tunnel with a token | Unset | `http://127.0.0.1:3100` if that is the configured address |
| Private HTTPS proxy with a token | `https://main.private.example:8443` | The same HTTPS origin |

## Integration and checks

Register the guard before the runtime API and other plugins. Pass the effective host, port and process environment values. In middleware mode, pass Main's HTTP listener to the guard and reuse it for Vite HMR. Without that listener the guard disables Vite WebSockets in middleware mode. Leave Vite's CORS and allowed-host policy to the guard.

```ts
const access = adminAccess({
  listener,
  host: config.server.host,
  port: config.server.port,
  token: process.env.PLAIOS_ADMIN_TOKEN,
  origin: process.env.PLAIOS_ADMIN_ORIGIN,
});

// Vite options for the host-owned HTTP server.
const options = {
  plugins: [access, runtime.pluginBoundary.vitePlugin()],
  server: {
    middlewareMode: true,
    hmr: { server: listener },
    ...config.server,
  },
};
```

From `app-dynamic`, run `pnpm exec tsx --test test/admin-access.test.ts test/plugin-ports.test.ts`. Tests use ephemeral loopback listeners, generated credentials and a synthetic proxy authority. They do not contact an external service.

# Local plugin ports

Set `webPort` on a component in `plaios.yaml` to open its view directly from the machine running Main. Put it alongside `instanceId`, outside `config`. Choose an unused integer from 1 through 65535, excluding Main's port. Omit it to keep the view on Main alone.

```yaml
components:
  - package: "@plaios/telegram"
    interface: telegram.input
    instanceId: input:telegram
    webPort: 3210
```

Open `http://127.0.0.1:3210/`. The browser loads the plugin view from Main at `/#plugin/input%3Atelegram`, using the existing runtime and bundler.

## Access and authentication

The dedicated listener binds only to `127.0.0.1`. It accepts a single `Host` header for `127.0.0.1` or `localhost` with its own port. The port can be omitted for port 80. The listener serves two exact paths, both **without Main's administrator token**.

| Request | Response |
| --- | --- |
| `GET /` | A static frame pointing to Main, or a fixed redirect for an IPv6 destination. The URL includes the encoded instance ID. |
| `GET /health` | `{"status":"ok"}` when the listener is available. The component may be disabled or unhealthy. |

Other paths, including API routes, return 404. Other methods return 405. The listener never forwards requests, credentials or plugin data. The browser connects directly to Main for the interface, assets, API and WebSocket. [Main's access rules](./ADMIN-ACCESS.md) apply to those requests. Opening a dedicated port grants no extra privileges or process isolation.

The destination uses HTTP and Main's actual listening address. Wildcard binds fall back to `127.0.0.1`. An explicit IPv6 address uses a redirect instead of a frame. Neither request headers nor `PLAIOS_ADMIN_ORIGIN` change the destination. Use a loopback bind for this feature. A non-loopback HTTP destination can fail Main's authority check even when a token is configured.

With Basic authentication, first sign in at the exact Main origin used by the frame. For example, `http://localhost:3100` and `http://127.0.0.1:3100` are different origins. For a tunnel, forward Main's port as well, or open the plugin route directly on Main. For a private HTTPS proxy use the plugin route on the authenticated HTTPS origin. Keep the dedicated listener local.

## Host lifecycle

Create one `PluginPorts` per Main server with its effective `{ host, port }`. After Main starts and on each reload, call `await ports.reconcile(config.components)` with parsed instance IDs. Unchanged listeners stay open. Removing `webPort` closes the listener. Disabling a component alone leaves its configured port in place.

Main reports assignment conflicts and bind failures in `ports.errors.get(instanceId)` and the component's `webPortError`. A conflicting configuration retires all listeners for the disputed port. Interactive edits validate assignments before replacing a listener and restore the previous configuration if binding or saving fails. Correct the configuration or free the port and reconcile again. Call `await ports.close()` on shutdown.

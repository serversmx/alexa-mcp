<p align="center">
  <img src="docs/assets/banner.svg" alt="alexa-mcp: control Amazon Alexa from Claude and any MCP client" width="100%">
</p>

<p align="center">
  <b>An MCP server that lets Claude (and any MCP-compatible LLM) control your Amazon Alexa and Echo devices.</b><br>
  Announcements, text commands, smart-home control, routines, lists, volume and voice history, in plain language.
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-yellow.svg"></a>
  <a href="https://nodejs.org"><img alt="Node.js >= 18" src="https://img.shields.io/badge/node-%3E%3D18-brightgreen"></a>
  <a href="https://modelcontextprotocol.io"><img alt="MCP" src="https://img.shields.io/badge/MCP-server-6c5ce7"></a>
  <a href="https://github.com/serversmx/alexa-mcp/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/serversmx/alexa-mcp?color=00caff"></a>
  <img alt="23 tools" src="https://img.shields.io/badge/tools-23-00caff">
  <a href="https://github.com/serversmx/alexa-mcp/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/serversmx/alexa-mcp?style=social"></a>
</p>

---

## What you can do

Once connected, just talk to Claude:

- *"Announce on the kitchen Echo that dinner is ready."*
- *"Turn off all the lights."*
- *"What temperature does the living room Echo sensor read?"*
- *"Add milk and eggs to my shopping list."*
- *"Run my 'Good night' routine."*
- *"Which Echo turned on the lights last night?"*
- *"Set the bedroom speaker to 30% and enable Do Not Disturb."*

<p align="center">
  <img src="docs/assets/voice-history.png" alt="alexa_get_voice_history listing what each Echo heard overnight and what Alexa replied" width="100%">
</p>
<p align="center"><sub>Real output of alexa-mcp 1.2.0 run against sample data: fictional devices, no Amazon account.</sub></p>

## What's new in 1.2.0

- **Remote mode.** `src/http.js` serves MCP over Streamable HTTP behind a bearer token, with a Dockerfile, so one server can run on a home server or VPS for every client. See [Remote mode](#remote-mode-http--docker).
- **Echo built-in sensors.** `alexa_query_device` now reads the temperature, motion and light sensors inside Echo devices.
- **Voice history.** `alexa_get_voice_history` shows what each Echo heard in a nightly (or custom) window and what Alexa answered.
- **Safer writes.** Tools that change or delete things carry MCP `destructiveHint` / `readOnlyHint` annotations and only report success after a fresh read confirms the change. Deleting a device refuses while a group still lists it.

Full details in the [changelog](./CHANGELOG.md).

---

## Quick start

**1. Clone and install** (Node.js 18 or newer)

```bash
git clone https://github.com/serversmx/alexa-mcp.git
cd alexa-mcp
npm install
```

**2. Log in to Amazon once**

```bash
npm run auth
```

Open the printed URL (`http://localhost:3457`), pick your language and Amazon site, sign in with your normal Amazon account, and the session is saved locally.

**3. Add it to your MCP client**

```bash
claude mcp add alexa -- node /absolute/path/to/alexa-mcp/src/index.js
```

Using Claude Desktop or another client? See [Client configuration](#client-configuration). Restart the client and ask it to list your Echo devices.

---

## How it works

```mermaid
flowchart LR
    A["MCP client<br/>(Claude Desktop, Claude Code, ...)"] -- "stdio (MCP)" --> B["alexa-mcp<br/>src/index.js"]
    B --> C["alexa-remote2"]
    C -- "HTTPS" --> D["Amazon Alexa cloud"]
    D --> E["Echo devices"]
    D --> F["Smart-home devices<br/>lights, sensors, switches"]
    G[("auth.json<br/>in ALEXA_MCP_AUTH_DIR")] <-.-> B
```

The server runs locally, talks to your MCP client over stdio, and talks to Amazon through [`alexa-remote2`](https://github.com/Apollon77/alexa-remote). Your session cookies live in `auth.json` on your machine and nowhere else.

---

## Tool reference

23 tools, grouped by domain. Tools marked ⚠️ change or delete things, see [Safety checks](#safety-checks).

<details>
<summary>All 23 tools at a glance</summary>
<p align="center"><img src="docs/assets/tools.png" alt="tools/list output of alexa-mcp 1.2.0, grouped by domain" width="100%"></p>
</details>

### Devices

| Tool | What it does |
|---|---|
| `alexa_list_devices` | List every Echo in the account with serial number, type and online status |
| `alexa_set_volume` | Set the volume (0-100) of one Echo |
| `alexa_get_volumes` | Read the current volume of all Echo devices |
| `alexa_do_not_disturb` | Enable or disable Do Not Disturb on one Echo |

### Speech and announcements

| Tool | What it does |
|---|---|
| `alexa_announce` | Speak an announcement on a specific Echo |
| `alexa_text_command` | Send a text command as if you had spoken it ("turn on the kitchen lights") |
| `alexa_speak_ssml` | Make Alexa speak SSML for fine-grained voice control |

### Smart home

| Tool | What it does |
|---|---|
| `alexa_list_smarthome_devices` | List all paired smart-home devices (lights, switches, sensors...). The output can be very large |
| `alexa_list_smarthome_summary` | Read-only compact listing: name, applianceId, enablement, category, manufacturer and groups |
| `alexa_query_device` | Read the current state of one or more devices (on/off, brightness, temperature...) |
| ⚠️ `alexa_set_device_enabled` | Enable or disable one device (the app's "Disable device" setting) |
| ⚠️ `alexa_delete_smarthome_device` | Remove one device entry. Refuses if a group still lists it. Skill-linked devices reappear on the next discovery unless removed in the vendor app |

<p align="center"><img src="docs/assets/smart-home.png" alt="alexa_list_smarthome_summary and alexa_query_device reading an Echo temperature sensor" width="100%"></p>
<p align="center"><sub>Sample data, fictional devices.</sub></p>

### Groups and rooms

| Tool | What it does |
|---|---|
| `alexa_list_groups` | List smart-home groups/rooms and the devices in each |
| `alexa_create_group` | Create a group with a name and an optional list of appliance IDs |
| `alexa_update_group` | Rename a group and set its full list of appliance IDs |
| ⚠️ `alexa_delete_group` | Delete a group/room (the devices in it are kept) |

### Routines

| Tool | What it does |
|---|---|
| `alexa_list_routines` | List every routine with its triggers and actions |
| `alexa_execute_routine` | Run a routine using its automation definition from `alexa_list_routines` |
| ⚠️ `alexa_delete_routine` | Permanently delete one routine. Returns the deleted definition so you can recreate it in the Alexa app |

### Lists

| Tool | What it does |
|---|---|
| `alexa_list_lists` | List shopping, to-do and custom lists |
| `alexa_get_list_items` | Read the items of a list |
| `alexa_add_list_item` | Add an item to a list |

### History

| Tool | What it does |
|---|---|
| `alexa_get_voice_history` | Read-only: what was said to each Echo in a daily time window (night hours by default) over the last N days, which Echo heard it and what Alexa answered. Handy for tracking down an unexpected action |

### Safety checks

Tools marked ⚠️ change or delete things. Three of them (`alexa_delete_routine`, `alexa_set_device_enabled`, `alexa_delete_smarthome_device`) require **both the ID and the exact name** of the target (take them from `alexa_list_routines` or `alexa_list_smarthome_summary`). If they do not match, nothing is changed. This prevents the model from acting on the wrong item because of a typo or a stale ID.

---

## Requirements

- Node.js 18 or newer for stdio; HTTP/OAuth mode requires Node.js ≥ 20
- An Amazon account with at least one registered Alexa/Echo device
- An MCP client such as [Claude Desktop](https://claude.ai/download) or Claude Code

---

## Authentication

Amazon's Alexa API is private and needs a real browser login (no API keys). `npm run auth`:

1. Serves a small page on `http://localhost:3457` (this machine only) where you pick the language and Amazon site.
2. Starts the Amazon login proxy on `http://localhost:3458` with your choice and sends your browser there.
3. You sign in with your normal Amazon credentials (2FA/OTP works because it is the real Amazon page, proxied).
4. The proxy captures the session and saves it to `.auth-data/auth.json` (mode `0600`, git-ignored).

You only need to do this once. `alexa-remote2` refreshes tokens automatically. If you ever see `Authentication failed`, re-run `npm run auth`.

### Language and Amazon site

The first page of `npm run auth` lets you pick the language (for the Amazon login page and Alexa's replies) and the Amazon site of your account. Picking a language suggests the usual site for it, for example `es-MX` → `amazon.com.mx`; change it if your account lives elsewhere.

The language is saved in `auth.json`, so the server keeps using it with no extra setup. To change it later, run `npm run auth` again.

Environment variables are optional. With `npm run auth` they only change what the picker pre-selects; set `ALEXA_MCP_LANGUAGE` in your MCP client's `env` to override the saved language for the server.

```bash
ALEXA_MCP_LANGUAGE=en-US npm run auth   # picker opens with English pre-selected
```

| Variable | Example values | Default |
|---|---|---|
| `ALEXA_MCP_LANGUAGE` | `es-MX`, `en-US`, `de-DE`, `en-GB` | `es-MX` |
| `ALEXA_MCP_AMAZON_PAGE` | `amazon.com`, `amazon.com.mx`, `amazon.de`, `amazon.co.uk` | `amazon.com` |

### Multiple Alexa accounts

One clone can serve several accounts: set `ALEXA_MCP_AUTH_DIR` to a per-account directory. Each one keeps its own `auth.json`.

```bash
ALEXA_MCP_AUTH_DIR=~/.alexa-mcp/home npm run auth   # first account
ALEXA_MCP_AUTH_DIR=~/.alexa-mcp/work npm run auth   # second account
```

When `ALEXA_MCP_AUTH_DIR` is unset, the project-local `.auth-data/` is used. Register one MCP server per account, each with its own `env` (see below).

---

## Client configuration

### Claude Desktop

Edit the config file:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "alexa": {
      "command": "node",
      "args": ["/absolute/path/to/alexa-mcp/src/index.js"]
    }
  }
}
```

Restart Claude Desktop. The Alexa tools should appear in the tool picker.

### Claude Code

```bash
claude mcp add alexa -- node /absolute/path/to/alexa-mcp/src/index.js
```

### Other MCP clients

Any client that speaks MCP over stdio works. Point it at `node /absolute/path/to/alexa-mcp/src/index.js`.

<details>
<summary>Two accounts side by side (home + work)</summary>

```json
{
  "mcpServers": {
    "alexa-home": {
      "command": "node",
      "args": ["/absolute/path/to/alexa-mcp/src/index.js"],
      "env": { "ALEXA_MCP_AUTH_DIR": "/Users/you/.alexa-mcp/home" }
    },
    "alexa-work": {
      "command": "node",
      "args": ["/absolute/path/to/alexa-mcp/src/index.js"],
      "env": { "ALEXA_MCP_AUTH_DIR": "/Users/you/.alexa-mcp/work" }
    }
  }
}
```

With Claude Code: `claude mcp add alexa-work -e ALEXA_MCP_AUTH_DIR=/Users/you/.alexa-mcp/work -- node /absolute/path/to/alexa-mcp/src/index.js`

</details>

---

## Remote mode (HTTP + Docker)

Besides stdio, the server can run as a remote MCP endpoint (Streamable HTTP), for example on a home server, so several clients can share one Amazon session.

- Entry point: `node src/http.js`. MCP lives at `POST /mcp`, and `GET /healthz` is a liveness check. It only says the process is up, not that the Amazon session is valid.
- Auth: every request needs `Authorization: Bearer <MCP_ACCESS_TOKEN>`. The server refuses to start unless the token has at least 32 random bytes (hex or base64), for example `openssl rand -hex 32`. Requests with an `Origin` header are rejected (no browser clients).
- Env: `MCP_ACCESS_TOKEN` (required), `PORT` (default `3000`), `ALEXA_MCP_AUTH_DIR` (`/data` in the image), `ALEXA_MCP_LANGUAGE` (optional).

<details>
<summary>Docker</summary>

```bash
docker build -t alexa-mcp .

# Create the session on a machine with a browser first (npm run auth),
# then copy that auth.json into a directory the container user (UID 1000) can write:
docker run -d --name alexa-mcp \
  -e MCP_ACCESS_TOKEN="$(openssl rand -hex 32)" \
  -v /srv/alexa-mcp/data:/data \
  -p 127.0.0.1:3000:3000 \
  alexa-mcp
```

Mount the whole directory, not just `auth.json`: token refreshes are written next to it (`auth.json.prev` is kept as a backup). Give each deployment its own session. Two processes refreshing the same registration can invalidate each other. Put a TLS reverse proxy in front if the endpoint leaves your LAN.

</details>

---

## Optional OAuth listener (claude.ai / ChatGPT)

`node src/http.js` can also serve OAuth on a separate port in the same process,
sharing the Amazon account. This listener accepts **only JWT access tokens**;
`MCP_ACCESS_TOKEN` continues to protect the existing listener on `PORT` (default
`3000`) and is never accepted by the OAuth listener.

Set all of these variables to enable OAuth; leave all `OAUTH_` variables unset to disable it. Any partial OAuth configuration prevents startup:

```dotenv
OAUTH_ISSUER=https://auth.example.com/oidc
OAUTH_JWKS_URL=https://auth.example.com/oidc/jwks
OAUTH_RESOURCE=https://mcp.example.com/mcp
OAUTH_SCOPE=mcp:access
OAUTH_ALLOWED_SUBJECTS=example-subject
OAUTH_ALLOWED_CLIENT_IDS=example-client
OAUTH_ALLOWED_TOOLS=alexa_list_devices,alexa_list_groups
OAUTH_PORT=3001
# Optional, default ES384; supported: ES256, ES384, RS256
OAUTH_JWT_ALGORITHMS=ES384
```

`OAUTH_PORT` must differ from `PORT`. URLs require HTTPS; JWKS must share the
issuer origin, and the resource path must be exactly `/mcp`. Allowlists are
comma-separated, nonempty, and reject wildcards. Configure the identity provider
to issue tokens with this exact issuer, resource audience, scope, subject and
`client_id` or `azp` (both must match if present). Tokens require `typ: at+jwt`;
the audience must be the exact resource string or a single-element array containing it.

JWKS downloads use a 10-second deadline and a 64 KiB response limit. Good keys
are cached for 10 minutes; an unknown `kid` triggers a refresh with a 30-second
cooldown. JWKS is preloaded asynchronously at startup. Concurrent requests share
the download. If a refresh fails, cached
keys younger than 24 hours remain usable and a safe warning is logged to stderr.
Without usable keys, authentication returns `503 temporarily_unavailable` with
`Retry-After: 10`; failures without usable keys are cached for 15 seconds. An
unknown key with a fresh JWKS returns `401`.

Do not publish the OAuth port on the host; expose it only behind a proxy with request rate limits.
Route the public HTTPS endpoint to the OAuth port, including
`/.well-known/oauth-protected-resource` and
`/.well-known/oauth-protected-resource/mcp`. Keep the existing listener's proxy
and Cloudflare Access configuration. OAuth requests with `Origin` are rejected.
Expose only the tools each client needs: excluded tools cannot be listed or
called. Each OAuth tool execution writes one JSON audit record to stderr with
subject, client, tool name and success status, without arguments or results.
OAuth denials (`401`/`403`/`503`) and blocked tool calls also emit JSON audit
records; subject and client are included only after cryptographic verification.
OAuth requests require `application/json`, accept a single JSON-RPC object, and
limit the body to 64 KiB. The OAuth server limits request time to 30 seconds,
header time to 15 seconds, and headers to 16 KiB.

---

## Security

- `.auth-data/` (or your `ALEXA_MCP_AUTH_DIR`) holds your session cookies. Treat it like a password: anyone with that file can control your Alexa account. It is git-ignored; never commit or share it.
- The auth file is written with mode `0600` (owner read/write only).
- The server runs **locally** and talks to Amazon directly. No third-party services are involved.
- In stdio mode the server opens no network port (only `npm run auth` briefly listens: the picker on `localhost:3457`, then the Amazon login proxy on port `3458`). Remote mode listens on `PORT` and requires the bearer token on every request.

<details>
<summary>Known upstream advisory</summary>

`alexa-cookie2` (a transitive dependency of `alexa-remote2`) pins an old `cookie` version (`<0.7.0`) flagged as **low** severity. The fix is not available without downgrading `alexa-remote2` by 7 majors, which would break the integration. It only affects parsing of malformed cookie names and does not impact normal use. Track upstream: [Apollon77/alexa-cookie2](https://github.com/Apollon77/alexa-cookie2).

</details>

---

## Troubleshooting

<details>
<summary>Common problems and fixes</summary>

| Symptom | What to try |
|---|---|
| `Authentication failed` / commands silently fail | Re-run `npm run auth` (with the right `ALEXA_MCP_AUTH_DIR` if you use several accounts) |
| Commands "succeed" but the device does nothing | Check that the device is online in the official Alexa app |
| MCP doesn't appear in Claude | Make sure the path in your client config is absolute, then restart the client |
| Wrong language / region | Re-run `npm run auth` and pick another language or site (see [Language and Amazon site](#language-and-amazon-site)) |
| `Port 3457 is already in use` / `EADDRINUSE` during auth | Stop whatever uses port 3457 or 3458, or change `PICKER_PORT` / `PROXY_PORT` in `src/auth.js` |
| Asked to log in again soon after authenticating | Upgrade to v1.1.1 or later. Earlier versions rotated the Amazon token on every start without saving it. The previous registration is kept in `auth.json.prev` |
| One account works and the other doesn't | Confirm each server entry in your client config has its own `env.ALEXA_MCP_AUTH_DIR` |

</details>

---

## Project structure

<details>
<summary>Show layout</summary>

```
alexa-mcp/
├── src/
│   ├── index.js         # stdio entry point
│   ├── http.js          # Remote entry point: Streamable HTTP on /mcp with bearer auth
│   ├── server.js        # createServer(): registers all 23 tools
│   ├── alexa-client.js  # Thin wrapper around alexa-remote2
│   ├── voice-history.js # Time windows and paging for alexa_get_voice_history
│   ├── routines.js      # ID + name safety check for alexa_delete_routine
│   ├── devices.js       # ID + name and group checks for the smart-home device tools
│   ├── locale.js        # Language and Amazon site settings
│   ├── auth-picker.js   # Language / Amazon site picker page for npm run auth
│   └── auth.js          # Interactive auth flow (run once)
├── test/                # Offline tests (node --test)
├── docs/assets/         # README images
├── Dockerfile           # Image for remote mode (node src/http.js, data in /data)
├── package.json
└── LICENSE
```

</details>

---

## Contributing

Issues and pull requests are welcome. Run the offline test suite with:

```bash
npm test
```

(it runs `test/*.test.mjs` with the Node test runner and needs no Amazon account). Ideas worth tackling:

- Expose more `alexa-remote2` capabilities (timers, alarms, music providers)

---

## Disclaimer

This project uses Amazon's unofficial, undocumented Alexa API through `alexa-remote2`. It is not affiliated with or endorsed by Amazon, and the API can change or break without notice. Use it at your own risk and only with accounts you own.

## Acknowledgments

- [Apollon77](https://github.com/Apollon77) for maintaining [`alexa-remote2`](https://github.com/Apollon77/alexa-remote), which does the heavy lifting of talking to Amazon.
- The [Model Context Protocol](https://modelcontextprotocol.io) team at Anthropic.

## License

[MIT](./LICENSE) © Renato Ascencio

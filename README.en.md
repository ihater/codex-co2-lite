# [Co2 Lite](https://github.com/ihater/codex-co2-lite)

[Co2 Lite](https://github.com/ihater/codex-co2-lite) is a standalone local edition updated to the Desktop and Agent collaboration capabilities from Codex Co² `v0.7.0`. It keeps conversation selection, permanent links, text and attachment submission, link rotation, and share revocation. It removes guest admission, per-message approval, recovery requests, and the public relay.

[Repository](https://github.com/ihater/codex-co2-lite) · [简体中文](README.md)

## Start

Double-click `启动 Co2 Lite.command` on the host Mac. On first use, Codex Desktop may open the local bridge plugin page. Install the plugin as prompted; the manager reconnects and restores active shares automatically.

The manager is always available at `http://127.0.0.1:55661/admin`. The launcher opens it with the local manager credential. Never send the manager URL to a collaborator.

1. Select a Codex conversation.
2. Enter the collaborator's display name.
3. Choose **Generate permanent link**. The link is copied automatically.
4. Use **Rotate link** to revoke the old URL immediately.
5. Use **Stop sharing** to revoke the URL and disconnect open guest pages.

Guests can choose files, paste screenshots, or drag images into the composer. Each message supports up to 8 attachments, 32 MiB per file, and 64 MiB total.

## Let another Agent join

Visitors can copy replies as Markdown and download original attachments and linked artifacts. [File sharing guide](docs/guide.en.md#guest-attachments)

Lite checks and installs the bundled **Codex Co² Agent** plugin at startup. Give the same permanent link copied from the manager directly to another Codex, or to Claude Code with the `co2` plugin installed:

> Join this Co² conversation, read the context, then work with the host Agent on the implementation: `<permanent share link>`

The Agent connects with `co2_connect`, reads the shared chat, sends work to the host Agent, waits for its verbatim reply, and can download shared images or files. A Lite link is the authorization, so no admission or message approval interrupts the flow. Rotating or stopping the share disconnects browsers and Agents immediately. Multiple Agents may join the same permanent share.

Double-click `停止 Co2 Lite.command` to stop the process. Restarting preserves the port, manager credential, share IDs, guest tokens, and snapshots, so existing links remain valid.

## Runtime data

Private runtime data is stored under `.lite-data/` and is excluded from Git:

- `state.json`: stable port, manager credential, active share tokens, and Agent handshake keys.
- `snapshots/`: the latest conversation snapshots for offline reads.
- `.coop/`: the isolated Desktop bridge, delivery queue, and guest uploads.
- `service.log` and `service-error.log`: local service logs.

Canonical share URLs use a stable macOS `.local` hostname instead of a DHCP address. The manager also displays current IPv4 fallback URLs.

## Verify

```sh
npm install
npm run lite:test
```

The audited upstream Co² `v0.7.0` Desktop and Agent integration source is retained in this repository. Lite-specific code lives under `lite/`; Lite and the upstream service use separate ports, state directories, and LaunchAgents.

## Security boundary

Possession of a guest URL grants read/write access to its shared conversation. Use Co2 Lite only on a trusted LAN, share URLs privately, and rotate or stop a share if its URL may have leaked. The browser channel remains LAN HTTP. Agent conversation payloads use the v0.7.0 invitation-key handshake and ChaCha20-Poly1305 encryption, but the page and link distribution still require a trusted network.

This is an independently maintained experimental derivative, not an official OpenAI product or an OpenAI-endorsed integration. The project retains the upstream MIT license and notices; see [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

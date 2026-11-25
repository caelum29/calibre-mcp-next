---
status: accepted
date: 2026-11-25
---

# Log in to the Content Server only when credentials are set

Because every Calibre call goes over Content Server HTTP ([ADR-0002](0002-writes-over-content-server-http.md))
and Book text is downloaded before it is converted ([ADR-0004](0004-extract-book-text-locally.md)),
the server can work with a Content Server on another machine. The old server had no login at all.

The server does not guess whether a Content Server is local or remote from its address. Instead:

- **No credentials set** (`CALIBRE_MCP_USERNAME` / `CALIBRE_MCP_PASSWORD` empty): requests are anonymous.
  This is the usual local setup; writes then work only where Calibre allows anonymous writes
  (`--enable-local-write` from localhost).
- **Credentials set:** the HTTP adapter answers the server's challenge with digest or basic auth. Calibre's
  `--auth-mode auto` uses basic when the server has SSL and digest otherwise (`src/calibre/srv/opts.py`),
  so both are supported.
- **The server asks for a login and none is set** (HTTP 401): a clear error code that names the two
  settings, never a generic failure.
- **Basic auth over plain `http://` to a host other than localhost:** the status tool warns that the
  password travels almost in clear text.

A login also gives writes a cleaner safety boundary than local anonymous writes: Calibre allows writes
only for a logged-in user who is not read-only, so a read-only account can serve everyday use and a
separate account the writes. Calibre's typed write routes refuse users restricted to some libraries.

## HTTPS

`CALIBRE_MCP_SERVER_URL` may be `http://` or `https://`. Calibre serves HTTPS itself (`--ssl-certfile`,
`--ssl-keyfile`) or sits behind a TLS reverse proxy, for which Calibre recommends `--auth-mode basic`.
Certificates are always verified: a self-signed certificate is trusted by adding its CA through Node's
`NODE_EXTRA_CA_CERTS`, never by a setting that turns verification off.

## Consequences

Login support is built with the HTTP adapter in the Read slice; a real remote server is first tested in
the live probe before the Write slice. The password lives in the client's MCP config as an environment
variable, like the other settings.

#!/usr/bin/env bash
# PROTOTYPE: add (default) or remove (`remove`) the prototype server in Claude Desktop's config.
# Backs the config up first. Restart Claude Desktop afterwards.
set -euo pipefail
C="$HOME/Library/Application Support/Claude/claude_desktop_config.json"
P="$(cd "$(dirname "$0")" && pwd)"
R="$(cd "$P/../.." && pwd)"
NODE="$(command -v node)"
cp "$C" "$C.bak-proto24"
if [[ "${1:-add}" == "remove" ]]; then
  jq 'del(.mcpServers["calibre-proto-widget"])' "$C.bak-proto24" > "$C"
  echo "removed calibre-proto-widget"
else
  jq --arg node "$NODE" --arg cli "$R/node_modules/tsx/dist/cli.mjs" --arg ts "$P/tsconfig.json" --arg srv "$P/server.ts" \
    '.mcpServers["calibre-proto-widget"] = {command: $node, args: [$cli, "--tsconfig", $ts, $srv]}' "$C.bak-proto24" > "$C"
  echo "added calibre-proto-widget ($NODE)"
fi

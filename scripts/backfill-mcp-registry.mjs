#!/usr/bin/env node
// One-time migration for conversations created before conversation_registry existed.
// Cloudflare credentials stay in this local process and are never sent to the Worker;
// the Worker receives only Durable Object hash IDs in batches of 100.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = `Usage:
  CLOUDFLARE_API_TOKEN=... MCP_ADMIN_TOKEN=... \\
  node scripts/backfill-mcp-registry.mjs --base-url https://polis.example.com \\
    --account-id <cloudflare-account-id> [--namespace-id <durable-object-namespace-id>] \\
    [--script-name <worker-name>] [--allow-prod] [--allow-insecure-local]

Options:
  --base-url <origin>     Required HTTPS origin (http://localhost or http://127.0.0.1 requires --allow-insecure-local)
  --account-id <id>       Cloudflare account ID (or CLOUDFLARE_ACCOUNT_ID env)
  --namespace-id <id>     Durable Object namespace ID (auto-discovered if omitted)
  --script-name <name>    Optional Worker script name filter for namespace discovery
  --allow-prod            Required when targeting polis.tw
  --allow-insecure-local  Allow http://localhost or http://127.0.0.1 for local testing only

The tokens are read from the environment and are never printed.`;

export function isProdHost(hostname) {
  const lower = String(hostname ?? "").toLowerCase().replace(/\.+$/, "");
  return lower === "polis.tw" || lower.endsWith(".polis.tw");
}

function isLoopbackHost(hostname) {
  const lower = String(hostname ?? "").toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

export function validateBaseUrl(raw, { allowProd = false, allowInsecureLocal = false } = {}) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid --base-url: "${raw}"`);
  }
  if (url.username || url.password) {
    throw new Error("--base-url must not contain embedded credentials");
  }
  if (url.search || url.hash || (url.pathname && url.pathname !== "/")) {
    throw new Error("--base-url must be a clean origin without path, query, or fragment");
  }
  if (url.protocol === "https:") {
    // Allowed
  } else if (url.protocol === "http:") {
    if (!allowInsecureLocal || !isLoopbackHost(url.hostname)) {
      throw new Error(
        "Refusing non-HTTPS --base-url: MCP_ADMIN_TOKEN requires https: (for local loopback dev, pass --allow-insecure-local with http://localhost or http://127.0.0.1).",
      );
    }
  } else {
    throw new Error(`Unsupported --base-url protocol "${url.protocol}" (expected https:)`);
  }

  if (isProdHost(url.hostname) && !allowProd) {
    throw new Error("Refusing to target production host polis.tw without explicit --allow-prod.");
  }
  return url.origin;
}

export function parseArgs(argv) {
  const parsed = { allowProd: false, allowInsecureLocal: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--allow-prod") {
      parsed.allowProd = true;
    } else if (flag === "--allow-insecure-local") {
      parsed.allowInsecureLocal = true;
    } else if (flag === "--help" || flag === "-h") {
      parsed.help = true;
    } else if (flag === "--base-url" || flag === "--account-id" || flag === "--namespace-id" || flag === "--script-name") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
      if (flag === "--base-url") parsed.baseUrl = value;
      else if (flag === "--account-id") parsed.accountId = value;
      else if (flag === "--namespace-id") parsed.namespaceId = value;
      else if (flag === "--script-name") parsed.scriptName = value;
    } else {
      throw new Error(`unknown argument: ${flag}`);
    }
  }
  return parsed;
}

async function discoverNamespace(accountId, token, scriptName) {
  const response = await cloudflareApi(
    `/accounts/${encodeURIComponent(accountId)}/workers/durable_objects/namespaces?per_page=1000`,
    token,
  );
  const candidates = response.result.filter(
    (item) => item.class === "Conversation" && (!scriptName || item.script === scriptName),
  );
  if (candidates.length !== 1) {
    const suffix = candidates.length === 0 ? "none found" : `${candidates.length} found`;
    throw new Error(`Could not select one Conversation namespace (${suffix}); pass --namespace-id explicitly.`);
  }
  return candidates[0].id;
}

async function listObjectIds(accountId, namespaceId, token) {
  const ids = [];
  let cursor;
  do {
    const query = new URLSearchParams({ limit: "10000" });
    if (cursor) query.set("cursor", cursor);
    const response = await cloudflareApi(
      `/accounts/${encodeURIComponent(accountId)}/workers/durable_objects/namespaces/${encodeURIComponent(namespaceId)}/objects?${query}`,
      token,
    );
    for (const item of response.result ?? []) {
      if (item.hasStoredData && /^[0-9a-f]{64}$/.test(item.id ?? "")) ids.push(item.id);
    }
    cursor = response.result_info?.cursor || undefined;
  } while (cursor);
  return ids;
}

async function cloudflareApi(path, token) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error",
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) {
    throw new Error(`Cloudflare API ${response.status}: ${body?.errors?.[0]?.message ?? "request failed"}`);
  }
  return body;
}

async function callBackfillTool(baseOrigin, token, objectIds, requestId) {
  const response = await fetch(`${baseOrigin}/mcp`, {
    method: "POST",
    redirect: "error",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": "backfill_conversation_registry",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: requestId,
      method: "tools/call",
      params: {
        name: "backfill_conversation_registry",
        arguments: { objectIds },
        _meta: {
          "io.modelcontextprotocol/clientInfo": { name: "pocket-polis-registry-backfill", version: "1.0.0" },
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`MCP backfill ${response.status}: ${body?.error?.message ?? "request failed"}`);
  const result = body?.result;
  if (result?.isError) throw new Error(result.content?.[0]?.text ?? "MCP backfill failed");
  const data = result?.structuredContent?.data;
  if (!data || !Array.isArray(data.registered) || !Array.isArray(data.skipped)) {
    throw new Error("MCP backfill returned an unexpected response");
  }
  return data;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const accountId = args.accountId ?? process.env.CLOUDFLARE_ACCOUNT_ID;
  const cloudflareToken = process.env.CLOUDFLARE_API_TOKEN;
  const mcpAdminToken = process.env.MCP_ADMIN_TOKEN;

  if (!args.baseUrl || !accountId || !cloudflareToken || !mcpAdminToken) {
    console.error(USAGE);
    process.exit(1);
  }

  const baseOrigin = validateBaseUrl(args.baseUrl, {
    allowProd: args.allowProd,
    allowInsecureLocal: args.allowInsecureLocal,
  });

  const namespaceId = args.namespaceId ?? (await discoverNamespace(accountId, cloudflareToken, args.scriptName));
  const objectIds = await listObjectIds(accountId, namespaceId, cloudflareToken);
  console.log(`Found ${objectIds.length} stored Durable Objects; inspecting them in MCP batches…`);

  let registered = 0;
  let skipped = 0;
  for (let offset = 0; offset < objectIds.length; offset += 100) {
    const batch = objectIds.slice(offset, offset + 100);
    const result = await callBackfillTool(baseOrigin, mcpAdminToken, batch, offset / 100 + 1);
    registered += result.registered.length;
    skipped += result.skipped.length;
    console.log(`  inspected ${Math.min(offset + batch.length, objectIds.length)}/${objectIds.length}`);
  }
  console.log(`Registry backfill complete: ${registered} conversations registered, ${skipped} non-conversation objects skipped.`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dataDir = process.env.CODEXHOST_DATA_DIR || path.join(os.homedir(), ".codexhost");
const webReadyPath = path.join(dataDir, "web-service-ready.json");
const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
const zipPath = path.resolve("dist", `${manifest.id}.zip`);
const zipBytes = await readFile(zipPath);

const ready = JSON.parse(await readFile(webReadyPath, "utf8"));
const baseUrl = new URL(ready.address);
const loginUrl = new URL(ready.loginUrl);
if (!["http:", "https:"].includes(baseUrl.protocol) ||
    !["127.0.0.1", "[::1]", "localhost"].includes(baseUrl.hostname) ||
    baseUrl.origin !== loginUrl.origin || baseUrl.username || baseUrl.password) {
  throw new Error("The local installer requires a matching loopback Host URL.");
}
const token = loginUrl.searchParams.get("token");
if (!token) {
  throw new Error(`No auth token found in ${webReadyPath}`);
}

const rpcUrl = new URL("/api/ch/v1/rpc", baseUrl);

async function rpc(method, params = {}) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ method, params }),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || payload?.error) {
    const msg = payload?.error?.message || `HTTP ${res.status}`;
    const err = new Error(`RPC ${method} failed: ${msg}`);
    err.code = payload?.error?.code ?? res.status;
    throw err;
  }
  return payload.result;
}

const listed = await rpc("codexhost/extensions/list", {});
const existing = (listed.extensions ?? []).find((item) => item.id === manifest.id);
const source = { type: "zip", base64: zipBytes.toString("base64") };

if (existing && existing.state === "valid") {
  const updated = await rpc("codexhost/extensions/update", {
    id: manifest.id,
    expectedDigest: existing.digest,
    expectedActivationId: existing.activationId,
    source,
  });
  console.log(`Updated ${manifest.id} v${manifest.version} (activationId=${updated.activationId ?? "ok"})`);
} else {
  const installed = await rpc("codexhost/extensions/install", { source });
  console.log(`Installed ${manifest.id} v${manifest.version} (activationId=${installed.activationId ?? "ok"})`);
}

let current = await rpc("codexhost/extensions/list", {});
const isEnabled = (id) => (current.configuration?.enabled ?? []).includes(id);

if (!isEnabled(manifest.id)) {
  const enabledRes = await rpc("codexhost/extensions/enable", {
    id: manifest.id,
    expectedRevision: current.configuration.revision,
  });
  console.log(`Enabled ${manifest.id} (state=${enabledRes.state})`);
  current = await rpc("codexhost/extensions/list", {});
}

// A Host can mark an extension enabled even if its worker failed at startup.
const active = current.extensions?.find(item => item.id === manifest.id);
if (!isEnabled(manifest.id) || !active?.enabled || active.state !== "valid" || active.manifest?.version !== manifest.version) {
  throw new Error("The selected extension version is not active.");
}
if (manifest.backend && active.backendState !== "running") {
  throw new Error("CodexHost has not confirmed a running extension backend. Check the local Host version and extension status before using it.");
}
console.log("Enabled and running:", manifest.id);

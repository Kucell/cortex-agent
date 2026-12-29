"use strict";

// ─── secrets (L1 secrets-vcs — credential storage abstraction) ────────────────
// Pluggable credential storage.  Agent references `secret://<namespace>/<ref>`
// and the framework resolves it through a platform backend (keychain,
// secret-service, win-dpapi, file-gpg, env). POSIX backends are shell scripts;
// win-dpapi is a native PowerShell script. This CLI is the orchestrator.
//
// Why a thin CLI over shells (not a single binary per backend):
//   - Pluggable: new backends ship as POSIX shell, framework stays small.
//   - Auditable: each backend's behavior is one shell script; operators
//     can `cat` it instead of reverse-engineering a Node module.
//   - Cross-platform: macOS, Linux, CI containers each route to the
//     native store that already exists.
//
// Contracts:
//   action=get      input: {action,ref,service,account?}
//   action=store    input: {action,ref,service,account?,value}
//   action=rotate   input: {action,ref,service}
//   action=delete   input: {action,ref,service}
//   action=audit    input: {action}  -- logs only (no value)
//   action=list     input: {action}  -- reads config, no values
//
// Output:
//   always JSON.  On success: {ok:true, action, ref, ...}.
//   On error:    {ok:false, error, ...}.
//
// Redaction:
//   any stdout / stderr from a backend is scrubbed by redact.js before it
//   reaches the caller.  `--no-mask` allows raw value passthrough; even
//   so, callers that consume `--no-mask` (vcs-pr create) must not embed
//   the value into any agent-visible log.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const {
  redactUnknown,
  makeRedactor,
  wrapSpawnResult,
  REDACT_TOKEN,
} = require("./redact.js");

const AGENT_ROOT = path.join(process.cwd(), ".agent");
const BACKENDS_DIR = path.join(__dirname, "backends");

const BACKENDS = new Set(["keychain", "secret-service", "win-dpapi", "file-gpg", "env"]);
const ACTIONS = new Set(["get", "store", "rotate", "delete", "list", "audit"]);
const GATE_STRICT = new Set(["user"]);

function defaultBackend(platform = process.platform) {
  return platform === "win32" ? "win-dpapi" : "keychain";
}

function flag(name, argv) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}

function emit(obj) {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
}

function fail(error, message, code = 2) {
  emit({ ok: false, error, message });
  process.exit(code);
}

function requireGate(allowed) {
  const gate = flag("--gate", process.argv.slice(2));
  if (!allowed.includes(gate)) {
    fail("workflow_gate_required", `--gate must be one of: ${allowed.join(", ")}`);
  }
  return gate;
}

function readPayload() {
  const raw = flag("--payload-json", process.argv.slice(2));
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (err) {
    fail("invalid_payload_json", err.message);
    return {};
  }
}

function loadConfig() {
  const configPath = path.join(AGENT_ROOT, "config", "secrets.yml");
  if (!fs.existsSync(configPath)) return null;
  // Minimal line-level YAML-ish parser (sufficient for our flat schema).
  // For richer YAML, users can rely on a real YAML parser; this keeps zero
  // dependency.  Keeps indices so we can locate the `service:` line of
  // a given ref and read its value (the indent-based parser below).
  const text = fs.readFileSync(configPath, "utf8");
  const lines = text.split(/\r?\n/);
  const out = { default_backend: null, secrets: [] };
  let inSecrets = false;
  for (const line of lines) {
    // Fail closed on identity scalars the minimal parser cannot safely decode.
    // In particular, '#' inside quotes must not silently change the account.
    const identity = line.match(/^\s*(?:-\s*)?(?:ref|service|account):\s*(.*)$/);
    if (identity) {
      // A comment starts only after whitespace outside a complete scalar.
      const raw = identity[1].trim();
      const quoted = /^["']/.test(raw);
      const scalar = quoted ? raw.match(/^(?:"[^"\\#]*"|'[^'\\#]*')(?:\s+#.*)?$/)
        : raw.match(/^[^#]+?(?:\s+#.*)?$/);
      if (!scalar) fail("unsupported_identity_scalar", "Ambiguous identity or quoted escape.");
    }
    const trimmed = line.replace(/#.*$/, "").trim();
    if (!trimmed) continue;
    if (trimmed === "secrets:") {
      inSecrets = true;
      continue;
    }
    if (inSecrets && !line.startsWith(" ") && !line.startsWith("-") && !line.startsWith("\t")) {
      inSecrets = false;
    }
    if (inSecrets) {
      const m = trimmed.match(/^-\s+ref:\s+(\S+)$/);
      if (m) {
        const ref = /^["']/.test(m[1]) ? m[1].slice(1, -1) : m[1];
        if (!ref || out.secrets.some(item => item.ref === ref)) fail("unsupported_identity_scalar", "Empty or duplicate ref.");
        out.secrets.push({ ref });
      } else if (/^-\s*ref:/.test(trimmed)) {
        fail("unsupported_identity_scalar", "Expected a single ref token.");
      }
      // Child line: `    service: <value>` etc., must attach to the most
      // recently pushed ref. Test the trimmed prefix so leading indent
      // does NOT make us skip the match.
      const child = trimmed.match(/^(\w+):\s+(.+?)\s*$/);
      if (child && child[1] === "ref") fail("unsupported_identity_scalar", "Expected a new ref list item.");
      if (child) {
        const last = out.secrets[out.secrets.length - 1];
        if (last && ["service", "account"].includes(child[1]) && Object.hasOwn(last, child[1])) {
          fail("unsupported_identity_scalar", "Duplicate identity field.");
        }
        if (last && !last[child[1]]) {
          const raw = child[2];
          const isIdentity = child[1] === "service" || child[1] === "account";
          if (isIdentity && /^["']/.test(raw)) {
            const quote = raw[0];
            if (raw.length < 2 || raw.at(-1) !== quote || raw.slice(1, -1).includes(quote)) {
              fail("unsupported_identity_scalar", "Identity values must use simple matching quotes or an unquoted scalar.");
            }
            last[child[1]] = raw.slice(1, -1);
          } else {
            if (isIdentity && /^[\[\]{},|>!&*]/.test(raw)) fail("unsupported_identity_scalar", "Unsupported identity scalar.");
            last[child[1]] = isIdentity ? raw : raw.replace(/^["']|["']$/g, "");
          }
        }
      }
      continue;
    }
    const m = trimmed.match(/^default_backend:\s+(\S+)/) || trimmed.match(/^backend:\s+(\S+)/);
    if (m) out.default_backend = m[1];
  }
  return out;
}

function backendInvocation(name, platform = process.platform) {
  const windows = name === "win-dpapi";
  if (windows && platform !== "win32") {
    return { ok: false, error: "backend_platform_unsupported", message: "win-dpapi requires Windows" };
  }
  const script = path.join(BACKENDS_DIR, `${name}.${windows ? "ps1" : "sh"}`);
  if (!fs.existsSync(script)) {
    return { ok: false, error: "backend_unavailable", message: `${name} backend not present at ${script}` };
  }
  return windows
    ? { ok: true, command: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script] }
    : { ok: true, command: "/bin/bash", args: [script] };
}

function runBackend(backend, payload, knownSecrets = []) {
  const invocation = backendInvocation(backend);
  if (!invocation.ok) return invocation;
  const json = JSON.stringify(payload);
  const result = backend === "win-dpapi"
    ? spawnSync(invocation.command, invocation.args, { input: json, encoding: "utf8" })
    : spawnSync(invocation.command, [...invocation.args, json], { encoding: "utf8" });
  const safe = wrapSpawnResult(result, knownSecrets);
  let body = {};
  try {
    body = JSON.parse(safe.stdout || "{}");
  } catch (_) {
    body = {
      ok: false,
      error: "backend_unparseable_response",
      raw: safe.stdout,
      stderr: safe.stderr,
    };
  }
  return body;
}

function redactForCallers(value) {
  if (typeof value !== "string") return REDACT_TOKEN;
  if (value.length === 0) return "";
  if (value.length <= 4) return REDACT_TOKEN;
  return `${REDACT_TOKEN}(len=${value.length})`;
}

function main() {
  const argv = process.argv.slice(2);
  const [command] = argv;
  const action = flag("--action", argv) || (ACTIONS.has(command) ? command : null);
  if (!action || !ACTIONS.has(action)) {
    // `generate` is intentionally NOT in the ACTIONS set: it does not resolve
    // a `ref` against any backend, does not touch keychain / gpg / secret-service,
    // and does not consult loadConfig(). It is dispatched to its own module
    // before the ACTIONS check fails, so the user sees a clean entry point.
    if (command === "generate" || action === "generate") {
      require("./generate.js").main(argv.slice(command === "generate" ? 1 : argv.indexOf("--action") + 2));
      return;
    }
    fail(
      "unknown_command",
      "Usage: node secrets/index.js get|store|rotate|delete|list|audit|generate [--ref REF] [--backend …] [--gate …]",
    );
  }

  if (action === "list") {
    requireGate(["agent", "user", "mission"]);
    const cfg = loadConfig();
    if (!cfg) {
      emit({ ok: true, action: "list", secrets: [], note: "no config/secrets.yml; run secrets store to register." });
      return;
    }
    emit({ ok: true, action: "list", default_backend: cfg.default_backend, secrets: cfg.secrets });
    return;
  }

  if (action === "audit") {
    requireGate(["agent", "user", "mission"]);
    const cfg = loadConfig();
    const known = Array.isArray(cfg?.secrets) ? cfg.secrets.map((s) => s.ref) : [];
    emit({ ok: true, action: "audit", known_refs: known, backend_set: Array.from(BACKENDS), note: "audit logged to runs.events[] when --run-id present" });
    return;
  }

  // get / store / rotate / delete — the security-sensitive path.
  const ref = flag("--ref", argv);
  const backend = flag("--backend", argv) || loadConfig()?.default_backend || defaultBackend();
  if (!ref) fail("missing_ref", "--ref is required for get / store / rotate / delete.");
  if (!BACKENDS.has(backend)) {
    fail("unknown_backend", `--backend must be one of: ${[...BACKENDS].join(", ")}`);
  }
  if (action === "store" || action === "get") {
    requireGate([...GATE_STRICT]);
  } else {
    requireGate(["agent", "user", "mission"]);
  }

  // Resolve actual service name through the config (`service:` field under
  // each ref), not the ref itself.  Allows users to keep stable ref names
  // ("gitea-pr") while pointing at OS-specific backend keys ("gitea-..."
  // in keychain).  Falls back to ref if config is absent — same code path
  // as before the fix.
  const cfg = loadConfig();
  const declared = cfg?.secrets?.find?.((s) => s && s.ref === ref);
  const serviceOverride = flag("--service", argv);
  if (declared && serviceOverride !== null && serviceOverride !== (declared.service || ref)) {
    fail("service_override_disallowed", `--service must match the configured service for ref '${ref}'.`);
  }
  const service = serviceOverride || declared?.service || ref;
  // Account is the (service, account) tuple from config — never the operator's
  // --account flag.  Honoring --account would let a caller reach a different
  // row's secret (the yunxiao-pkg-upload incident).  Reject explicit overrides
  // that don't match the declared account for this ref.
  const account = declared?.account;
  const accountOverride = flag("--account", argv);
  if (accountOverride !== null && accountOverride !== account) {
    fail("account_override_disallowed", `--account must not be supplied; it is resolved from config for ref '${ref}'. Got: ${accountOverride}`);
  }
  const payload = {
    action,
    ref,
    service,
    account,
  };
  if (action === "store") {
    let value = flag("--value", argv) || readPayload().value;
    // --from-env <NAME> resolves the value from process.env without ever placing
    // the secret on the command line (defense against shell-history / process
    // listing leaks).  The env backend still rejects store by design.
    const fromEnv = flag("--from-env", argv);
    if (fromEnv) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(fromEnv)) {
        fail("invalid_from_env", `--from-env must be a valid env var name, got: ${fromEnv}`);
      }
      value = process.env[fromEnv];
      if (value === undefined) {
        fail("missing_value", `--from-env '${fromEnv}' is not set in the environment.`);
      }
      if (value === "") {
        fail("empty_value", `--from-env '${fromEnv}' is set but empty.`);
      }
    }
    if (!value) fail("missing_value", "--value or --payload-json value or --from-env is required for store.");
    payload.value = value;
  }

  // For get, mask by default.  --no-mask lets the secret come through
  // unwrapped (still redacted in transit via wrapSpawnResult).
  // --no-mask is a standalone boolean flag (no value). `flag("--no-mask")`
  // would happily read the next argv element even if it's not a value, but
  // we treat it explicitly so callers can pass it as the trailing arg.
  const wantMask = argv.includes("--no-mask") ? false : true;
  // Run backend — input is the JSON payload, output is JSON.
  const rawBody = runBackend(backend, payload, []);
  if (!rawBody.ok) {
    emit(rawBody);
    process.exit(1);
  }
  if (action === "get") {
    if (wantMask) {
      emit({
        ok: true,
        action: "get",
        ref,
        backend,
        masked: redactForCallers(rawBody.value),
        secret_uri: `secret://${ref}`,
      });
      return;
    }
    emit({ ok: true, action: "get", ref, backend, value: rawBody.value });
    return;
  }
  // store / rotate / delete — emit plain ok.
  emit(rawBody);
}

if (require.main === module) main();
module.exports = { redactUnknown, makeRedactor, BACKENDS, ACTIONS, backendInvocation, defaultBackend };

"use strict";

// ─── L1 script upgrade engine ─────────────────────────────────────────────────
// Cortex Agent `upgrade` is additive-only: walkAndAdd only copies files that do
// not yet exist, so bug fixes to already-installed L1 skill scripts (*.js) never
// reach existing user projects. This module provides a hash-ledger mechanism to
// safely update those managed scripts without clobbering user customizations.
//
// Ownership boundary (see .agent/rules/agent-scope.md):
//   Scripts are discovered from templates/<lang>/.agent/**/*.js. Two exact
//   Registry contract assets from _base also use this ownership ledger.
//   L3 framework-bootstrap scripts (self-check, reality-reconciliation, ...) are
//   NOT in the templates, so they are never managed here. This is by design.
//
// Zero dependency: only Node built-ins (fs, path, crypto) — bin/cli.js stays clean.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const team = require("../team-pack");

const MANIFEST_RELATIVE = path.join(".agent", ".script-manifest.json");
const SCHEMA_VERSION = 1;
// Exact framework contracts only; never include Owner policy or Agent profiles.
const SECRETS_ENTRY = "skills/secrets/scripts/index.js";
const KEYCHAIN_BACKEND = "skills/secrets/scripts/backends/keychain.sh";
const WORKTREE_DOC = "workflows/worktree.md";
// SHA-256 of the unmodified localized files in cortex-agent@1.16.0.
const WORKTREE_1160 = Object.freeze({
  zh: "91d19c77e28ace8b6dc139967445db3943f4bb2ce6273669e29d51302e20a18e",
  en: "ded5a05ec54fe3f4c579e81c0843e8d416f51d13aa74afe43d07d79b205a1bec",
});
const REGISTRY_CONTRACTS = ["agents/agent.schema.json", "agents/README.md"];

// The Team Pack receipt is L2's installation evidence. It never becomes an
// L1 manifest baseline. Accept ownership only when pack, receipt and installed
// bytes all agree; stale/unverifiable evidence keeps ordinary protection.
function verifiedTeamFiles(projectRoot) {
  const owned = new Set();
  const agent = path.join(projectRoot, ".agent");
  const receiptPath = team.receiptFile(projectRoot);
  const packPath = team.manifestPath(projectRoot);
  try {
    if (team.hasSymlinkInPath(agent, receiptPath)
        || team.hasSymlinkInPath(projectRoot, packPath)
        || !fs.statSync(receiptPath).isFile()) return owned;
    const receipt = team.readReceipt(projectRoot);
    const manifest = team.readManifest(projectRoot);
    if (receipt?.schema_version !== 1 || !receipt.pack
        || !Array.isArray(receipt.files) || !manifest) return owned;
    // Validate paths before loadPack hashes source files, never through links.
    if (manifest.files.some(file => team.hasSymlinkInPath(
      projectRoot, path.join(projectRoot, team.PACK_ROOT, file.path)))) return owned;
    const loaded = team.loadPack(projectRoot);
    if (!loaded.ok || receipt.pack.name !== manifest.name
        || receipt.pack.version !== manifest.version
        || receipt.pack.manifest_sha256 !== loaded.manifestSha256) return owned;
    const files = new Map(manifest.files.map(file => [file.path, file]));
    if (files.size !== manifest.files.length) return owned;
    const seen = new Set();
    for (const file of receipt.files) {
      if (seen.has(file.path)) return new Set();
      seen.add(file.path);
      const source = files.get(file.path);
      if (!source || file.status !== "installed"
          || file.baseline_sha256 !== source.sha256
          || file.installed_sha256 !== source.sha256) continue;
      const dest = path.join(agent, file.path);
      if (team.hasSymlinkInPath(agent, dest)
          || !fs.existsSync(dest)
          || !fs.statSync(dest).isFile()
          || team.hashFile(dest) !== file.installed_sha256) continue;
      owned.add(file.path);
    }
  } catch (_) { return new Set(); }
  return owned;
}


// ─── path helpers ─────────────────────────────────────────────────────────────

function manifestPath(cwd) {
  return path.join(cwd, MANIFEST_RELATIVE);
}

function templateAgentDir(templateDir) {
  return path.join(templateDir, ".agent");
}

function projectAgentDir(cwd) {
  return path.join(cwd, ".agent");
}

function sharedAgentDir(templateDir) {
  return path.resolve(templateDir, "..", "_shared", ".agent");
}

// ─── hashing ──────────────────────────────────────────────────────────────────

function hashFile(absPath) {
  const buffer = fs.readFileSync(absPath);
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

// ─── template scanning (whitelist source) ─────────────────────────────────────

// Recursively collect *.js files under templateDir/.agent, returning paths
// relative to .agent/ (posix-style separators for stable manifest keys).
// Excludes *.bak / *.bak.prev and schema files.
// If includeDirs is an array of absolute root dirs, all of them are scanned
// and deduped (first root wins when a relative path appears in multiple dirs).
function discoverTemplateScriptEntries(templateDir, includeDirs = []) {
  const roots = [templateAgentDir(templateDir), ...includeDirs];
  const seen = new Set();
  const results = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;

    const walk = (dir) => {
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(abs);
        } else if (entry.isFile() && isManagedScriptName(entry.name)) {
          const rel = toRelative(root, abs);
          if (!seen.has(rel)) {
            seen.add(rel);
            results.push({ rel, root });
          }
        }
      }
    };

    walk(root);
  }
  return results.sort((a, b) => a.rel.localeCompare(b.rel));
}

// Keep the public API backward-compatible: callers that only need the
// whitelist receive relative path strings, while reconciliation can retain
// the source root selected by the language-overlay precedence rule.
function discoverTemplateScripts(templateDir, includeDirs = []) {
  return discoverTemplateScriptEntries(templateDir, includeDirs).map(({ rel }) => rel);
}

// Keep script discovery's public *.js contract. The same proven-ownership
// ledger/backup engine also carries these two mode-independent _base assets.
function discoverManagedEntries(templateDir) {
  const entries = discoverTemplateScriptEntries(templateDir, [sharedAgentDir(templateDir)]);
  // Keep public script discovery JS-only. Append the single dependent
  // backend after the entry point, without reordering other managed files.
  for (const layer of [templateAgentDir(templateDir), sharedAgentDir(templateDir)]) {
    const backend = path.join(layer, KEYCHAIN_BACKEND);
    if (fs.existsSync(backend) && fs.lstatSync(backend).isFile()) {
      entries.push({ rel: KEYCHAIN_BACKEND, root: layer });
      break;
    }
  }
  const root = path.resolve(templateDir, "..", "_base", ".agent");
  for (const rel of REGISTRY_CONTRACTS) {
    const file = path.join(root, rel);
    if (fs.existsSync(file) && fs.lstatSync(file).isFile() && !entries.some(e => e.rel === rel)) {
      entries.push({ rel, root });
    }
  }
  return entries;
}

function unsafeManagedContract(agentDir, rel) {
  if (!REGISTRY_CONTRACTS.includes(rel) && rel !== SECRETS_ENTRY && rel !== KEYCHAIN_BACKEND && rel !== WORKTREE_DOC) return false;
  const dest = path.join(agentDir, rel);
  const checks = [[dest, false], [dest + ".bak", false], [dest + ".bak.prev", false]];
  let dir = agentDir;
  for (const part of rel.split("/").slice(0, -1)) {
    dir = path.join(dir, part);
    checks.unshift([dir, true]);
  }
  for (const [file, directory] of checks) {
    try {
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink() || (!directory && stat.nlink > 1) || (directory ? !stat.isDirectory() : !stat.isFile())) return true;
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return false;
}

function isManagedScriptName(name) {
  if (!name.endsWith(".js")) return false;
  if (name.endsWith(".schema.json")) return false; // defensive; .js check already excludes
  if (name.endsWith(".bak") || name.endsWith(".bak.prev")) return false;
  return true;
}

function toRelative(root, abs) {
  return path.relative(root, abs).split(path.sep).join("/");
}

// ─── manifest read / write ─────────────────────────────────────────────────────

function emptyManifest() {
  return { schema_version: SCHEMA_VERSION, scripts: {} };
}

// Returns null when the manifest is missing OR unreadable/corrupt, so callers
// can treat "no manifest" and "broken manifest" identically (conservative).
function readManifest(cwd) {
  const file = manifestPath(cwd);
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || typeof parsed.scripts !== "object") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeManifest(cwd, manifest) {
  const file = manifestPath(cwd);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function manifestEntry(sha, templateSha, lang, size) {
  return {
    sha256: sha,
    origin_hash: sha,
    ownership_proof: "template_match",
    size,
    last_updated: new Date().toISOString(),
    source_template_sha256: templateSha,
    source_template_lang: lang,
  };
}

// ─── init-time registration ─────────────────────────────────────────────────────

// Called right after init copies templates into the project. An existing
// script may have been preserved by the additive copy, so only an exact match
// to the language or shared template proves framework ownership.
function ensureManifestForInit(cwd, templateDir, lang) {
  const sharedDir = sharedAgentDir(templateDir);
  const templateDirs = [templateAgentDir(templateDir), sharedDir, path.resolve(templateDir, "..", "_base", ".agent")];
  const relPaths = discoverManagedEntries(templateDir);
  const manifest = readManifest(cwd) || emptyManifest();
  const agentDir = projectAgentDir(cwd);
  const teamFiles = verifiedTeamFiles(cwd);

  for (const { rel } of relPaths) {
    if (teamFiles.has(rel)) continue;
    if (unsafeManagedContract(agentDir, rel)) continue;
    const dest = path.join(agentDir, rel);
    if (!fs.existsSync(dest)) continue; // template file not installed in project
    const sha = hashFile(dest);
    const matchesTemplate = templateDirs.some((dir) => {
      const source = path.join(dir, rel);
      return fs.existsSync(source) && hashFile(source) === sha;
    });
    if (!matchesTemplate) continue;
    manifest.scripts[rel] = manifestEntry(sha, sha, lang, statSize(dest));
  }

  writeManifest(cwd, manifest);
  return manifest;
}

function statSize(absPath) {
  try {
    return fs.statSync(absPath).size;
  } catch {
    return 0;
  }
}

// ─── reconciliation (upgrade / doctor core) ────────────────────────────────────

// Decide, for every managed template script, whether the project copy should be
// updated. Pure planning when apply=false; performs writes (with .bak backup and
// rollback) when apply=true.
//
// options: { cwd, templateDir, lang, apply, force }
// returns: {
//   updates:  [{ path, reason }]           — would be / were updated
//   skipped:  [{ path, reason }]           — left untouched (e.g. user-modified)
//   applied:  [ path ]                     — actually written (apply=true only)
//   failed:   [{ path, error }]            — write failed & rolled back
//   backedUp: [ path ]                     — .bak created (apply=true only)
//   manifestMissing: bool                  — true when no manifest existed (cold start)
// }
function reconcileScripts(options) {
  const { cwd, templateDir, lang, apply = false, force = false } = options;
  // _shared base layer + language-specific overlay.
  const relPaths = discoverManagedEntries(templateDir);
  const pair = new Map();
  const existingManifest = readManifest(cwd);
  const manifestMissing = existingManifest === null;
  const manifest = existingManifest || emptyManifest();
  const agentDir = projectAgentDir(cwd);
  const teamFiles = verifiedTeamFiles(cwd);

  const report = {
    updates: [],
    skipped: [],
    applied: [],
    failed: [],
    backedUp: [],
    manifestMissing,
  };

  for (const { rel, root } of relPaths) {
    if (teamFiles.has(rel)) {
      report.skipped.push({ path: rel, reason: "team_pack_managed" });
      continue;
    }
    if (unsafeManagedContract(agentDir, rel)) {
      report.skipped.push({ path: rel, reason: "user_modified" });
      continue;
    }
    const srcAbs = path.join(root, rel);
    const destAbs = path.join(agentDir, rel);
    let templateSha;
    try {
      templateSha = hashFile(srcAbs);
    } catch {
      continue; // template file vanished mid-scan; skip
    }

    const decision = classify({
      rel,
      destAbs,
      templateSha,
      entry: manifest.scripts[rel],
      manifestMissing,
      // --force-scripts does not authorize replacing custom JSON/Markdown.
      force: force && !REGISTRY_CONTRACTS.includes(rel),
    });

    if (rel === SECRETS_ENTRY || rel === KEYCHAIN_BACKEND) {
      pair.set(rel, { rel, decision, srcAbs, destAbs, templateSha });
      continue;
    }
    if (decision.action === "skip") {
      report.skipped.push({ path: rel, reason: decision.reason });
      // Exact template equality is sufficient proof of framework ownership.
      // Repair stale or missing ledger entries so a manually backported fix
      // does not remain permanently classified as a local customization.
      if (apply && decision.reason === "in_sync") {
        manifest.scripts[rel] = manifestEntry(templateSha, templateSha, lang, statSize(destAbs));
      }
      continue;
    }

    // decision.action === "update"
    report.updates.push({ path: rel, reason: decision.reason });
    if (!apply) continue;

    const result = writeManagedScript(srcAbs, destAbs);
    if (result.ok) {
      report.applied.push(rel);
      if (result.backedUp) report.backedUp.push(rel);
      const sha = hashFile(destAbs);
      manifest.scripts[rel] = manifestEntry(sha, templateSha, lang, statSize(destAbs));
    } else {
      report.failed.push({ path: rel, error: result.error });
    }
  }

  reconcileSecretsPair(pair, manifest, report, lang, apply);
  if (options.updateWorktree === true && report.failed.length === 0) {
    migrateWorktreeDoc({ agentDir, templateDir, lang, teamFiles, report, apply });
  }

  // A dry run must not create a manifest or claim ownership of old scripts.
  if (apply) {
    writeManifest(cwd, manifest);
  }

  return report;
}

// One-time correction of obsolete merge instructions. Do not make Markdown
// script-owned or let --force-scripts override a project's workflow policy.
function migrateWorktreeDoc({ agentDir, templateDir, lang, teamFiles, report, apply }) {
  const rel = WORKTREE_DOC;
  if (!Object.hasOwn(WORKTREE_1160, lang) || path.basename(templateDir) !== lang) return;
  if (teamFiles.has(rel)) {
    report.skipped.push({ path: rel, reason: "team_pack_managed" });
    return;
  }
  const src = path.join(templateAgentDir(templateDir), rel);
  const dest = path.join(agentDir, rel);
  try {
    const protect = () => report.skipped.push({ path: rel, reason: "user_modified" });
    if (!fs.existsSync(agentDir) || !fs.existsSync(src)) return;
    if (fs.lstatSync(agentDir).isSymbolicLink() || unsafeManagedContract(agentDir, rel)) return protect();
    if (!fs.existsSync(dest)) return;
    const installed = hashFile(dest);
    const expected = hashFile(src);
    if (installed === expected) return;
    const stat = fs.statSync(dest);
    const backup = dest + ".bak";
    // No earlier version owned backups for this path. Never rotate user files.
    if (installed !== WORKTREE_1160[lang] || fs.existsSync(backup) ||
        fs.existsSync(backup + ".prev") || !(stat.mode & 0o200)) return protect();
    report.updates.push({ path: rel, reason: "known_bad_published_version" });
    if (!apply) return;

    // Stage on the same volume and preserve the original mode. An exclusive
    // hard link keeps the old inode as the backup until the rename succeeds.
    const temp = fs.mkdtempSync(path.join(path.dirname(dest), ".worktree-update-"));
    const staged = path.join(temp, "worktree.md");
    try {
      fs.copyFileSync(src, staged, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(staged, stat.mode & 0o777);
      if (hashFile(staged) !== expected) throw new Error("worktree_staging_mismatch");
      fs.linkSync(dest, backup);
      try {
        const linked = fs.lstatSync(backup);
        if (!linked.isFile() || linked.nlink !== 2 || linked.ino !== stat.ino ||
            linked.dev !== stat.dev || linked.mode !== stat.mode || hashFile(backup) !== installed) {
          throw new Error("worktree_changed_during_update");
        }
        fs.renameSync(staged, dest);
      } catch (error) {
        fs.unlinkSync(backup);
        throw error;
      }
      report.applied.push(rel);
      report.backedUp.push(rel);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  } catch (error) {
    report.failed.push({ path: rel, error: error.message });
  }
}

// The entry and its account-aware backend form one compatibility unit.
// Plan both before writing either. Publish ownership only after both verify.
function reconcileSecretsPair(pair, manifest, report, lang, apply) {
  const items = [pair.get(SECRETS_ENTRY), pair.get(KEYCHAIN_BACKEND)];
  const ready = item => item && (item.decision.action === "update" || item.decision.reason === "in_sync");
  const pending = [];
  for (const item of items) {
    if (!item) continue;
    const { rel, decision } = item;
    if (decision.action === "skip") {
      report.skipped.push({ path: rel, reason: decision.reason });
    } else if (!items.every(ready)) {
      report.skipped.push({ path: rel, reason: rel === SECRETS_ENTRY
        ? "keychain_backend_not_updated" : "secrets_entrypoint_not_updated" });
    } else {
      report.updates.push({ path: rel, reason: decision.reason });
      pending.push(item);
    }
  }
  if (!apply || !items.every(ready)) return;

  const saved = new Map();
  const completed = [];
  let current;
  try {
    for (const item of pending) {
      current = item;
      for (const file of [item.destAbs, item.destAbs + ".bak", item.destAbs + ".bak.prev"]) {
        saved.set(file, fs.existsSync(file) ? fs.readFileSync(file) : null);
      }
      const result = writeManagedScript(item.srcAbs, item.destAbs);
      if (!result.ok) throw new Error(result.error);
      completed.push({ rel: item.rel, backedUp: result.backedUp });
    }
    for (const item of items) {
      current = item;
      if (hashFile(item.destAbs) !== item.templateSha) throw new Error("secrets_pair_hash_mismatch");
    }
  } catch (error) {
    report.failed.push({ path: current.rel, error: error.message });
    if (current.rel === SECRETS_ENTRY && pending.includes(items[1]) && !completed.length) {
      report.skipped.push({ path: KEYCHAIN_BACKEND, reason: "secrets_entrypoint_not_updated" });
    }
    for (const [file, bytes] of saved) {
      try {
        if (bytes === null) fs.rmSync(file, { force: true });
        else if (!fs.existsSync(file) || !bytes.equals(fs.readFileSync(file))) fs.writeFileSync(file, bytes);
      } catch (rollback) {
        report.failed.push({ path: file, error: "rollback_failed: " + rollback.message });
      }
    }
    return;
  }
  for (const { rel, templateSha, destAbs } of items) {
    manifest.scripts[rel] = manifestEntry(templateSha, templateSha, lang, statSize(destAbs));
  }
  for (const { rel, backedUp } of completed) {
    report.applied.push(rel);
    if (backedUp) report.backedUp.push(rel);
  }
}

// ─── Known-bad published wrappers (issue #152) ───────────────────────────────
//
// The post-commit hook wrapper shipped by commit a2e778fc could never
// resolve its shared implementation inside a consumer project: it exited 0
// in silence and the knowledge graph stopped updating everywhere. Projects
// installed before the fix still carry that exact wrapper.
//
// The manifest cannot prove ownership of such a file, because a project
// that was installed before the manifest recorded it has no entry for it —
// it would be classified `unmanaged_cold_start` and left alone forever, so
// the fix would never reach the projects it is meant to repair.
//
// The allowlist below is therefore an exact-hash migration list: a file is
// replaced ONLY when its content is byte-identical to a wrapper the
// framework itself published. Anything else — a user-modified wrapper, or
// a wrapper from a different framework version — is left untouched. The
// hash is of the published file, so a project that edited the wrapper
// never matches and its local change is preserved.
const KNOWN_BAD_SCRIPTS = Object.freeze({
  [SECRETS_ENTRY]: Object.freeze([
    "sha256:476b71f05fd0858218eabaf94be73ae38c4d27b7f21200b5de4e6247abd2bec4",
  ]),
  [KEYCHAIN_BACKEND]: Object.freeze([
    "sha256:6c56342c51aba686b635c603ce2b2a63c303e5ccc1da4cd560c1052c28c7b130",
  ]),
  // Published _base contracts before Registry reconcile (and before managed
  // registration). Exact hashes prove ownership for projects without a ledger.
  "agents/agent.schema.json": Object.freeze([
    "sha256:7d39ef086f82d095cbaab520474ee0ec7acdd15e8a4da02137d333315645125f",
    "sha256:2827fb122a11c6a8ed020ce52450f0f564f9f0c022c43aac8dd270d1005a583f",
    "sha256:a0a738b413f0b578c257ce210347828b113998590cb4813beb942b70888d15c3",
  ]),
  "agents/README.md": Object.freeze([
    "sha256:060dd4f8b7cba9cab0aaef6f684c2a409de682e66de7ea7a57579e9d46fc2b39",
    "sha256:e3847a86335254d67ad0b9edee20f72c03248f54ecf839ca40b6420c142c758b",
    "sha256:a0e1896b4076ac8a21ab687eaa637735d06618a2e5d999c746426da4bbecb220",
  ]),
  "plugins/graphify/scripts/post-commit-update.js": Object.freeze([
    // a2e778fc — the wrapper that resolved lib/graphify/hook.js relative
    // to the consumer project root and could never find it.
    "sha256:12375992de45cf8f187e76a00ab398c794a69a42b0b922da6d4d16ea55c6202d",
    // f87c0aad — the first wrapper that could resolve the shared
    // implementation, but through five candidate paths, two of them
    // outside the project. It could pick up a DIFFERENT framework copy
    // than the project-local runtime, which mixes marker and density
    // protocols. Superseded by the project-local-only wrapper.
    "sha256:7b92765b850b1645ab206b0ce843a617d74eeb10b1c406d5a2494358e5a53147",
    // 466144fc — the same multi-candidate wrapper after the density
    // fallback moved into the shared runtime. Same supersession reason:
    // the wrapper must load the project-local runtime and nothing else.
    "sha256:39d872bad98dae7e0050fb1d38b62723344bbae3b6c213fca6a67c899d5cc809",
  ]),
});

// True when the file's content is byte-identical to a wrapper the
// framework published and later superseded. Only such a file may be
// replaced without manifest proof of ownership.
function isKnownBadScript(rel, absPath) {
  const allowed = KNOWN_BAD_SCRIPTS[rel];
  if (!allowed) return false;
  let sha;
  try {
    sha = "sha256:" + hashFile(absPath);
  } catch {
    return false;
  }
  return allowed.includes(sha);
}

// Determine update vs skip for a single script. See the decision table in
// the implementation plan (缺口 B, safe replacement rules).
function classify({ rel, destAbs, templateSha, entry, manifestMissing, force }) {
  if (!fs.existsSync(destAbs)) {
    return { action: "update", reason: "missing" };
  }

  const userSha = hashFile(destAbs);

  if (userSha === templateSha) {
    return { action: "skip", reason: "in_sync" };
  }

  if (force) {
    return { action: "update", reason: "forced" };
  }

  // Older ledgers did not record ownership proof for these two scripts.
  // Only exact published bytes qualify for this narrow migration.
  if ((rel === SECRETS_ENTRY || rel === KEYCHAIN_BACKEND) &&
      KNOWN_BAD_SCRIPTS[rel].includes("sha256:" + userSha)) {
    return { action: "update", reason: "known_bad_published_version" };
  }

  // No manifest (or corrupt): cannot prove the file is unmodified → conservative.
  if (manifestMissing || !entry) {
    // Exception: a wrapper the framework itself published and later
    // superseded is provably framework-owned by content, not by ledger.
    if (rel && isKnownBadScript(rel, destAbs)) {
      return { action: "update", reason: "known_bad_published_version" };
    }
    return { action: "skip", reason: "unmanaged_cold_start" };
  }

  // User file matches what the framework last wrote → user hasn't touched it.
  if (userSha === entry.origin_hash) {
    // Pre-fix manifests also recorded unknown cold-start files as origins.
    // Without proof of a template match, their ownership is ambiguous.
    if (entry.ownership_proof !== "template_match") {
      return { action: "skip", reason: "unverified_legacy_manifest" };
    }
    return { action: "update", reason: "stale_template" };
  }

  return { action: "skip", reason: "user_modified" };
}

// Write srcAbs → destAbs with a .bak backup and rollback-on-failure. Verifies
// the written content hash matches the source before declaring success.
function writeManagedScript(srcAbs, destAbs) {
  const backup = `${destAbs}.bak`;
  let backedUp = false;
  try {
    if (fs.existsSync(destAbs)) {
      if (fs.existsSync(backup)) {
        fs.copyFileSync(backup, `${destAbs}.bak.prev`);
      }
      fs.copyFileSync(destAbs, backup);
      backedUp = true;
    } else {
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    }

    fs.copyFileSync(srcAbs, destAbs);

    if (hashFile(destAbs) !== hashFile(srcAbs)) {
      throw new Error("post_write_hash_mismatch");
    }

    return { ok: true, backedUp };
  } catch (error) {
    // Roll back from backup when we have one.
    if (backedUp && fs.existsSync(backup)) {
      try {
        fs.copyFileSync(backup, destAbs);
      } catch {
        /* leave .bak in place for manual recovery */
      }
    }
    return { ok: false, error: error.message, backedUp };
  }
}

module.exports = {
  verifiedTeamFiles,
  SCHEMA_VERSION,
  MANIFEST_RELATIVE,
  manifestPath,
  hashFile,
  discoverTemplateScripts,
  discoverTemplateScriptEntries,
  readManifest,
  writeManifest,
  ensureManifestForInit,
  reconcileScripts,
  classify,
};

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

// Store fingerprints, never the private identifiers this check protects.
const protectedTokens = new Set([
  "c7c084318b6f1bece6f74ffce1ea53596070345272dee8040037497c7d4cbffe",
  "1f866d986ecb0367af29aaeab9c870a063f50043ac05ed4b1a8fad9d6fc895cd",
  "1aff284123666cf9938a9df6ae806f352c0f38f2b9c24de42eda6e1c595af4b4",
  "3be829953b09df705c77baaa32c57cabd7dc187e0f0b0b5eece388a1d2760b91",
  "0e78de47b979cb8a6092a60272dfb89f6559264ec2f556e217084912e2263417",
  "1b82a48b2f41fa6ec812db3eec697ce1fd084778525286733ec115426cf27418",
  "dce458759239ae5b7c5bbdc1e481a041a9d7a5ec9dc02154771e19a170654424"
]);
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const git = args => execFileSync("git", args, { cwd: root, maxBuffer: 64 * 1024 * 1024 });
// A third-party vendor licence contains an unrelated author with the same given name.
const vendorGivenNameHash = "c7c084318b6f1bece6f74ffce1ea53596070345272dee8040037497c7d4cbffe";
const sensitive = (text, vendor = false) => (text.toLowerCase().match(/[a-z0-9]+(?:[._@+-][a-z0-9]+)*/g) || [])
  .flatMap(token => [token, ...token.split(/[._@+-]+/)])
  .some(token => {
    const hash = createHash("sha256").update(token).digest("hex");
    return protectedTokens.has(hash) && !(vendor && hash === vendorGivenNameHash);
  });
const privatePath = /(^|\/)(?:\.codex-attachments|ocr-work|converted-rosters|tmp|outputs?|\.playwright-cli)(?:\/|$)/i;
const privateDocument = /\.(?:pdf|tiff?|jpe?g|png)$/i;
const staged = process.argv.includes("--staged");
const paths = git(staged ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"] : ["ls-files", "-z"])
  .toString("utf8").split("\0").filter(Boolean);
let failed = false;
for (const path of paths) {
  const content = git(["show", `:${path}`]);
  if (privatePath.test(path) || /^(?:roster-analyser\/data\/(?:scenarios|masters\/bundled)\/|archive\/defunct-reference-before-import\/)/.test(path) || privateDocument.test(path) || sensitive(path) || sensitive(content.toString("utf8"), path.startsWith("roster-analyser/vendor/"))) {
    // Do not echo the identifier or potentially identifying filename into public CI logs.
    console.error("Privacy check blocked a private identifier, input document or generated file. Review the staged files locally.");
    failed = true;
    break;
  }
}
for (const kind of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]) {
  let identity = "";
  try { identity = execFileSync("git", ["var", kind], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { /* CI may have no author identity configured. */ }
  if (sensitive(identity)) {
    console.error("Privacy check blocked identifying Git metadata. Use the project account and its GitHub noreply email.");
    failed = true;
  }
}
if (sensitive(git(["log", "-1", "--format=%an%n%ae%n%cn%n%ce"]).toString("utf8"))) {
  console.error("Privacy check blocked identifying commit metadata.");
  failed = true;
}
if (failed) process.exit(1);
console.log(`Privacy check passed (${paths.length} tracked files checked).`);

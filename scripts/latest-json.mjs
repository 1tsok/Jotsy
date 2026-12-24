// Writes latest.json, the file installed copies of Jotsy read to find a new version.
// Run after `npm run tauri build`, then attach it to the GitHub release with the installer:
//   node scripts/latest-json.mjs
// The notes are the version's part of src/lib/changelog.md, which the app shows as What's new.
// They're also written to release-notes.md beside it, for the GitHub release.
// The signature comes from the build (TAURI_SIGNING_PRIVATE_KEY); the updater refuses an
// installer whose signature doesn't match the public key in tauri.conf.json.

import { existsSync, readFileSync, writeFileSync } from "node:fs";

const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const version = conf.version;
const exe = `Jotsy_${version}_x64-setup.exe`;
const dir = "src-tauri/target/release/bundle/nsis";
const sig = `${dir}/${exe}.sig`;
if (!existsSync(sig)) {
  console.error(`${sig} is missing: build with TAURI_SIGNING_PRIVATE_KEY set.`);
  process.exit(1);
}

const changelog = readFileSync("src/lib/changelog.md", "utf8").replaceAll("\r\n", "\n");
const part = changelog.split(/^## /m).find((p) => p.split("\n", 1)[0].trim() === version);
if (!part) {
  console.error(`src/lib/changelog.md has nothing about ${version}: add it, then build again.`);
  process.exit(1);
}
const notes = part.slice(part.indexOf("\n")).trim();
writeFileSync(`${dir}/release-notes.md`, notes + "\n");
const latest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature: readFileSync(sig, "utf8").trim(),
      url: `https://github.com/1tsok/Jotsy/releases/download/v${version}/${exe}`,
    },
  },
};
writeFileSync(`${dir}/latest.json`, JSON.stringify(latest, null, 2) + "\n");
console.log(`${dir}/latest.json for ${version}`);

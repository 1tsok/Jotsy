// Update check: is there a GitHub release newer than the running version?

export interface Release {
  /** "1.2.0", without the tag's "v". */
  version: string;
  /** The release's page on GitHub. */
  url: string;
}

/**
 * A newer version the updater found. Its file is signed with Jotsy's key, and the updater
 * refuses to install one whose signature doesn't match the public key built into the app.
 */
export interface UpdateHandle {
  version: string;
  /** The release notes from latest.json. */
  notes: string;
  /** Downloads the installer and checks its signature; progress in bytes, total when known. */
  download(progress: (done: number, total: number | undefined) => void): Promise<void>;
  /** Runs the downloaded installer without its pages; Jotsy exits, and starts again if `restart`. */
  install(restart: boolean): Promise<void>;
}

/** How Jotsy deals with updates (Settings → General). */
export type UpdateMode = "ask" | "auto" | "off";
export const isUpdateMode = (v: unknown): v is UpdateMode => v === "ask" || v === "auto" || v === "off";

const REPO = "1tsok/Jotsy";
export const REPO_URL = `https://github.com/${REPO}`;
/** A version's release page, with its notes. */
export const releaseUrl = (version: string) => `${REPO_URL}/releases/tag/v${version}`;

/**
 * The newest published release (GitHub leaves out drafts and pre-releases here).
 * Throws offline or when GitHub refuses, for example over its hourly limit.
 */
export async function fetchLatestRelease(): Promise<Release | null> {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
  });
  return r.ok ? parseRelease(await r.json()) : null;
}

/** A release from GitHub's answer; null when it isn't one, or its page isn't in Jotsy's repository. */
export function parseRelease(json: unknown): Release | null {
  const { tag_name: tag, html_url: url } = (json ?? {}) as { tag_name?: unknown; html_url?: unknown };
  if (typeof tag !== "string" || typeof url !== "string") return null;
  if (!parseVersion(tag) || !url.startsWith(`https://github.com/${REPO}/releases/`)) return null;
  return { version: tag.replace(/^v/i, ""), url };
}

function parseVersion(v: string): { nums: number[]; pre: boolean } | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/i.exec(v.trim());
  return m && { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: !!m[4] };
}

/** True when version `a` is newer than `b`. A pre-release (1.2.0-beta) is older than its release. */
export function isNewer(a: string, b: string): boolean {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] > y.nums[i];
  return y.pre && !x.pre;
}

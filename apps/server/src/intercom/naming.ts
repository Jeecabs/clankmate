import { isPlaceholderThreadTitle } from "../orchestration-v2/placeholderThreadTitle.ts";

const MAX_NAME_LENGTH = 40;

/**
 * The intercom name for a thread with this title: what other agents type to reach its session, so
 * lowercase words joined by hyphens. Undefined while the thread has no title worth a name.
 */
export function intercomNameForTitle(title: string): string | undefined {
  const trimmed = title.trim();
  if (trimmed.length === 0 || trimmed === "New thread" || isPlaceholderThreadTitle(trimmed)) {
    return undefined;
  }
  const slug = trimmed
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= MAX_NAME_LENGTH) return slug.length > 0 ? slug : undefined;
  const cut = slug.slice(0, MAX_NAME_LENGTH + 1);
  const lastBreak = cut.lastIndexOf("-");
  return (lastBreak > 0 ? cut.slice(0, lastBreak) : cut.slice(0, MAX_NAME_LENGTH)).replace(
    /-+$/,
    "",
  );
}

/** The broker numbers a name another live session holds, so `fix-login-2` already carries `fix-login`. */
export function carriesIntercomName(current: string, wanted: string): boolean {
  return (
    current === wanted ||
    (current.startsWith(`${wanted}-`) && /^\d+$/.test(current.slice(wanted.length + 1)))
  );
}

/**
 * Accepts only same-site paths such as "/oauth/authorize?...". Anything that
 * could leave the site (absolute URLs, protocol-relative "//host", backslash
 * tricks) returns null so callers fall back to their default destination.
 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/")) return null;
  if (value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}

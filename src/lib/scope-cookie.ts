/**
 * The admin's selected client workspace lives in one cookie, so every admin section shows the same client.
 * Shared by the server scope helpers, the switcher action and the request proxy (which must not import server-only code).
 */
export const SCOPE_COOKIE = "pd_ws";

export const SCOPE_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production",
  maxAge: 60 * 60 * 24 * 180,
};

/** A workspace id worth storing, or null for "all clients" (and anything malformed). */
export function scopeValue(raw: string | null | undefined): string | null {
  return raw && raw !== "all" && /^[0-9a-f-]{36}$/i.test(raw) ? raw.toLowerCase() : null;
}

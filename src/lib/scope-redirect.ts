import { NextResponse, type NextRequest } from "next/server";
import { SCOPE_COOKIE, SCOPE_COOKIE_OPTIONS, scopeValue } from "@/lib/scope-cookie";

/**
 * An admin link or filter that names a client (?workspace=…) makes that client the app-wide selection:
 * the choice is saved in the scope cookie and the parameter is dropped, so every other section, the
 * top-bar switcher and later visits follow it instead of only the one page that received it.
 * Prefetches are left alone, so merely showing a link never switches the client.
 */
export function applyWorkspaceParam(request: NextRequest, response: NextResponse): NextResponse | null {
  const url = request.nextUrl;
  if (request.method !== "GET" || !url.searchParams.has("workspace")) return null;
  if (url.pathname !== "/admin" && !url.pathname.startsWith("/admin/")) return null;
  const purpose = `${request.headers.get("next-router-prefetch") ?? ""} ${request.headers.get("sec-purpose") ?? ""} ${request.headers.get("purpose") ?? ""}`;
  if (/1|prefetch/i.test(purpose)) return null;
  const id = scopeValue(url.searchParams.get("workspace"));
  const target = url.clone();
  target.searchParams.delete("workspace");
  const redirect = NextResponse.redirect(target);
  response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
  if (id) redirect.cookies.set(SCOPE_COOKIE, id, SCOPE_COOKIE_OPTIONS);
  else redirect.cookies.delete(SCOPE_COOKIE);
  return redirect;
}

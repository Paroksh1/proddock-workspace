import { describe, expect, it } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { applyWorkspaceParam } from "@/lib/scope-redirect";
import { SCOPE_COOKIE, scopeValue } from "@/lib/scope-cookie";

const A = "3f6c2a90-1d4e-4b7a-8c25-6e9f0a1b2c3d";
const B = "5b1c0f3e-7a3d-4c55-9d1e-2f6a8b0c4d21";
const req = (url: string, init?: { method?: string; headers?: Record<string, string> }) =>
  new NextRequest(new URL(url, "http://localhost:3150"), init);
const run = (r: NextRequest) => applyWorkspaceParam(r, NextResponse.next());

describe("admin client selection from ?workspace=", () => {
  it("saves the client app-wide and drops the parameter, keeping other filters", () => {
    const res = run(req(`/admin/outreach?workspace=${B}&campaign=${A}&tab=ready`))!;
    expect(res.status).toBe(307);
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/admin/outreach");
    expect(to.searchParams.has("workspace")).toBe(false);
    expect(to.searchParams.get("campaign")).toBe(A);
    expect(to.searchParams.get("tab")).toBe("ready");
    expect(res.cookies.get(SCOPE_COOKIE)?.value).toBe(B);
  });

  it("works for the Today page and clears the selection for 'all'", () => {
    const res = run(req("/admin?workspace=all&campaign="))!;
    expect(new URL(res.headers.get("location")!).pathname).toBe("/admin");
    expect(res.cookies.get(SCOPE_COOKIE)?.value).toBe("");
  });

  it("treats a malformed value as all clients", () => {
    const res = run(req("/admin/prospects?workspace=not-a-uuid"))!;
    expect(res.cookies.get(SCOPE_COOKIE)?.value).toBe("");
  });

  it("leaves prefetches, non-GET requests, other areas and plain URLs alone", () => {
    expect(run(req(`/admin/prospects?workspace=${B}`, { headers: { "next-router-prefetch": "1" } }))).toBeNull();
    expect(run(req(`/admin/prospects?workspace=${B}`, { headers: { "sec-purpose": "prefetch" } }))).toBeNull();
    expect(run(req(`/admin/prospects?workspace=${B}`, { method: "POST" }))).toBeNull();
    expect(run(req(`/api/export/prospects?workspace=${B}`))).toBeNull();
    expect(run(req(`/c/example?workspace=${B}`))).toBeNull();
    expect(run(req("/admin/prospects?campaign=x"))).toBeNull();
  });

  it("keeps the session cookies the proxy refreshed", () => {
    const next = NextResponse.next();
    next.cookies.set("sb-auth", "refreshed");
    const res = applyWorkspaceParam(req(`/admin?workspace=${A}`), next)!;
    expect(res.cookies.get("sb-auth")?.value).toBe("refreshed");
    expect(res.cookies.get(SCOPE_COOKIE)?.value).toBe(A);
  });

  it("normalises stored ids", () => {
    expect(scopeValue(A.toUpperCase())).toBe(A);
    expect(scopeValue("all")).toBeNull();
    expect(scopeValue(undefined)).toBeNull();
  });
});

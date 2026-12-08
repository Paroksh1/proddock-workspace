/** Shape of the client-safe research snapshot produced by app.build_prospect_snapshot(). */
export interface Snapshot {
  organisation: {
    name: string;
    website: string | null;
    industry: string | null;
    category: string | null;
    country: string | null;
    region: string | null;
    city: string | null;
    address: string | null;
    description: string | null;
    parent_company: string | null;
    project_name: string | null;
  };
  research: Record<
    | "opportunity_summary" | "project_identified" | "relevance" | "why_now" | "relevant_service" | "business_requirement"
    | "project_stage" | "timeframe" | "commercial_opportunity" | "risks" | "competitor_relationship" | "needs_verification",
    string | null
  > & { qualification_reasoning?: string | null };
  findings: { statement: string; basis: "confirmed" | "reported" | "hypothesis"; source?: string | null }[];
  rationale: Record<
    | "primary_reason" | "positioning" | "personalisation_angle" | "value_proposition" | "opening_approach" | "client_service"
    | "suggested_next_action" | "objections",
    string | null
  >;
  priority: "high" | "medium" | "low";
  confidence: "high" | "medium" | "low";
  score: null | {
    total: number | null;
    max: number | null;
    threshold: number | null;
    criteria: { criterion_id: string | null; label: string; points: number; status: "awarded" | "not_awarded" | "unverified"; justification: string | null }[];
    breakdown_established: boolean;
    note: string | null;
    template_name: string | null;
    template_version: number | null;
  };
  contacts: {
    id: string;
    full_name: string | null;
    job_title: string | null;
    department: string | null;
    email: string | null;
    verification_status: string;
    profile_url: string | null;
    phone: string | null;
    source: string | null;
    relevance: string | null;
    is_primary: boolean;
    last_verified_on: string | null;
    /** Present on snapshots published after verification records were introduced. */
    email_type?: "named" | "role_based" | null;
    email_publication?: "published" | "inferred" | "other_approved" | null;
    email_source_url?: string | null;
    role_status?: string | null;
    verification?: { status: string; provider: string | null; verified_at: string | null; origin: string; illustrative: boolean } | null;
    eligibility?: { status: string; assessed_on: string | null; recipient_jurisdiction: string | null; framework: string | null; summary: string | null; illustrative: boolean } | null;
  }[];
  evidence: {
    id: string;
    title: string;
    publication: string | null;
    url: string | null;
    published_on: string | null;
    accessed_on: string | null;
    finding: string | null;
    reliability: string;
    note: string | null;
    related_kind?: string | null;
  }[];
  attachments: { id: string; filename: string; size_bytes: number | null }[];
}

export function location(s: Pick<Snapshot["organisation"], "address" | "city" | "region" | "country">, short = false): string {
  const parts = short ? [s.city, s.country] : [s.address, s.city, s.region, s.country];
  return parts.filter(Boolean).join(", ") || "—";
}

export function primaryContact(s: Snapshot) {
  return s.contacts.find((c) => c.is_primary) ?? s.contacts[0] ?? null;
}

export function contactLabel(c: Snapshot["contacts"][number] | null): string {
  if (!c) return "—";
  if (c.full_name && c.job_title) return `${c.full_name}, ${c.job_title}`;
  return c.full_name ?? c.job_title ?? "—";
}

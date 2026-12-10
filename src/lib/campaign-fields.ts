/** Operating-agreement fields stored in campaigns.settings. Shared by the form and the client view. */

export type SettingKind = "text" | "textarea" | "list" | "number" | "time" | "days";

export interface SettingField {
  key: string;
  label: string;
  kind: SettingKind;
  group: "targeting" | "exclusions" | "outreach" | "operations" | "definitions";
  hint?: string;
  /** Shown to clients on the Campaign Settings page. All current fields are client-visible. */
  clientVisible?: boolean;
}

export const SETTING_GROUPS: { key: SettingField["group"]; label: string; description: string }[] = [
  { key: "targeting", label: "Targeting", description: "Who ProdDock researches on the client's behalf." },
  { key: "exclusions", label: "Exclusions", description: "Organisations that must not be researched or contacted." },
  { key: "outreach", label: "Outreach approach", description: "How outreach is written and sent (externally, by ProdDock)." },
  { key: "operations", label: "Operating rhythm", description: "Volumes, timings and review expectations." },
  { key: "definitions", label: "Definitions of success", description: "What counts as a qualified opportunity and a successful campaign." },
];

export const SETTING_FIELDS: SettingField[] = [
  { key: "services", label: "Services or products being introduced", kind: "textarea", group: "targeting" },
  { key: "target_industries", label: "Target industries", kind: "list", group: "targeting", hint: "One per line." },
  { key: "target_org_types", label: "Target organisation types", kind: "list", group: "targeting", hint: "One per line." },
  { key: "target_regions", label: "Target countries and regions", kind: "list", group: "targeting", hint: "One per line." },
  { key: "priority_cities", label: "Priority cities", kind: "list", group: "targeting", hint: "One per line." },
  { key: "decision_maker_roles", label: "Preferred decision-maker roles", kind: "list", group: "targeting", hint: "One per line." },
  { key: "ideal_characteristics", label: "Ideal company characteristics", kind: "textarea", group: "targeting" },
  { key: "min_qualification_score", label: "Minimum qualification score", kind: "number", group: "targeting", hint: "Used as the qualification threshold when the campaign has no scorecard threshold. Scores are assigned by ProdDock; nothing is approved automatically." },
  { key: "exclusion_criteria", label: "Exclusion criteria", kind: "textarea", group: "exclusions" },
  { key: "existing_customers_exclude", label: "Existing customers to exclude", kind: "list", group: "exclusions", hint: "One per line. Add them to the exclusion list too, so outreach is blocked." },
  { key: "active_quotations_exclude", label: "Existing active quotations or opportunities to exclude", kind: "list", group: "exclusions", hint: "One per line." },
  { key: "competitors_exclude", label: "Competitors to exclude", kind: "list", group: "exclusions", hint: "One per line." },
  { key: "outreach_tone", label: "Preferred outreach tone", kind: "textarea", group: "outreach" },
  { key: "sender_identity", label: "Approved sender identity", kind: "text", group: "outreach", hint: "The name and role the emails are sent as." },
  { key: "sender_email", label: "Sender email address (reference only)", kind: "text", group: "outreach", hint: "For reference only. The platform never stores mailbox credentials or sends email." },
  { key: "sending_window", label: "Preferred sending window", kind: "text", group: "outreach", hint: "For example 09:30–11:30 target-market time." },
  { key: "privacy_notice_url", label: "Approved privacy notice URL", kind: "text", group: "outreach", hint: "The client's published privacy notice, as supplied by the client. Leave blank until it is published; outreach is blocked while it is missing where the policy requires it." },
  { key: "privacy_notice_published_on", label: "Privacy notice publication date", kind: "text", group: "outreach", hint: "YYYY-MM-DD, as confirmed by the client. Leave blank until it is published." },
  { key: "sender_postal_address", label: "Sender postal address (privacy footer)", kind: "textarea", group: "outreach" },
  { key: "opt_out_wording", label: "Opt-out wording (privacy footer)", kind: "textarea", group: "outreach" },
  { key: "footer_text_a", label: "Privacy footer text: type A (official website source)", kind: "textarea", group: "outreach" },
  { key: "footer_text_b", label: "Privacy footer text: type B (historical provider discovery, confirmed on the official website)", kind: "textarea", group: "outreach" },
  { key: "footer_text_c", label: "Privacy footer text: type C (historical job-posting discovery, confirmed on the official website)", kind: "textarea", group: "outreach" },
  { key: "follow_up_intervals", label: "Follow-up intervals", kind: "text", group: "outreach", hint: "For example: 4 working days, then 7 working days." },
  { key: "daily_research_target", label: "Target daily research volume", kind: "number", group: "operations" },
  { key: "daily_outreach_target", label: "Target daily outreach volume", kind: "number", group: "operations" },
  { key: "publication_time", label: "Research publication time", kind: "text", group: "operations", hint: "For example 17:30 client time." },
  { key: "client_review_expectations", label: "Client review expectations", kind: "textarea", group: "operations" },
  { key: "client_timezone", label: "Client time zone", kind: "text", group: "operations", hint: "IANA name, e.g. Asia/Kolkata." },
  { key: "target_timezone", label: "Target market time zone", kind: "text", group: "operations", hint: "IANA name, e.g. America/New_York." },
  { key: "working_days", label: "Working days", kind: "days", group: "operations" },
  { key: "qualified_opportunity_definition", label: "Definition of a qualified opportunity", kind: "textarea", group: "definitions" },
  { key: "success_definition", label: "Definition of a successful campaign outcome", kind: "textarea", group: "definitions" },
];

export const WEEK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export type CampaignSettings = Record<string, string | string[] | number | null | Record<string, unknown>>;

export function displaySetting(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

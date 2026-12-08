/** Human labels and visual tones for every coded value. Shared by server and client components. */

export type Tone = "neutral" | "info" | "positive" | "negative" | "caution" | "accent" | "muted";

type LabelMap = Record<string, { label: string; tone: Tone; hint?: string }>;

export const RESEARCH_STATUS: LabelMap = {
  draft: { label: "Draft", tone: "muted" },
  in_progress: { label: "Research in progress", tone: "neutral" },
  ready_for_review: { label: "Ready for internal review", tone: "info" },
  internally_reviewed: { label: "Internally reviewed", tone: "info" },
  published: { label: "Published", tone: "positive" },
  revision_required: { label: "Revision required", tone: "caution" },
  archived: { label: "Archived", tone: "muted" },
};

export const APPROVAL_STATUS: LabelMap = {
  not_submitted: { label: "Not submitted", tone: "muted" },
  pending_approval: { label: "Pending approval", tone: "info" },
  approved: { label: "Approved", tone: "positive" },
  rejected: { label: "Rejected", tone: "negative" },
  changes_requested: { label: "Changes requested", tone: "caution" },
  on_hold: { label: "On hold", tone: "caution" },
  withdrawn: { label: "Approval withdrawn", tone: "negative" },
  not_required: { label: "Approval not required", tone: "muted" },
};

export const OUTREACH_STATUS: LabelMap = {
  not_contacted: { label: "Not contacted", tone: "muted" },
  message_prepared: { label: "Message prepared", tone: "neutral" },
  ready: { label: "Ready for outreach", tone: "info" },
  scheduled: { label: "Scheduled externally", tone: "info" },
  initial_sent: { label: "Initial email sent", tone: "accent" },
  follow_up_pending: { label: "Follow-up pending", tone: "caution" },
  awaiting_response: { label: "Awaiting response", tone: "neutral" },
  response_received: { label: "Response received", tone: "positive" },
  completed: { label: "Outreach completed", tone: "muted" },
  paused: { label: "Outreach paused", tone: "caution" },
  delivery_failed: { label: "Delivery failed", tone: "negative" },
};

export const OUTCOME: LabelMap = {
  not_established: { label: "Not established", tone: "muted" },
  interested: { label: "Interested", tone: "positive" },
  more_info_requested: { label: "More information requested", tone: "positive" },
  referred: { label: "Referred to another contact", tone: "info" },
  meeting_proposed: { label: "Meeting proposed", tone: "info" },
  meeting_booked: { label: "Meeting booked", tone: "positive" },
  meeting_completed: { label: "Meeting completed", tone: "positive" },
  qualified_opportunity: { label: "Qualified opportunity", tone: "positive" },
  future_opportunity: { label: "Future opportunity", tone: "neutral" },
  not_interested: { label: "Not interested", tone: "negative" },
  no_response: { label: "No response", tone: "muted" },
  closed_won: { label: "Closed won", tone: "positive" },
  closed_lost: { label: "Closed lost", tone: "negative" },
  do_not_contact: { label: "Do not contact", tone: "negative" },
};

export const BATCH_STATUS: LabelMap = {
  draft: { label: "Draft", tone: "muted" },
  ready: { label: "Ready to publish", tone: "info" },
  published: { label: "Published", tone: "accent" },
  under_review: { label: "Under review", tone: "info" },
  partially_reviewed: { label: "Partially reviewed", tone: "caution" },
  review_completed: { label: "Review completed", tone: "positive" },
  archived: { label: "Archived", tone: "muted" },
};

export const VERIFICATION_STATUS: LabelMap = {
  verified_externally: { label: "Verified externally", tone: "positive" },
  unverified: { label: "Unverified", tone: "caution" },
  role_based: { label: "Role-based email", tone: "neutral" },
  email_unavailable: { label: "Contact identified, email unavailable", tone: "muted" },
  invalid: { label: "Invalid", tone: "negative" },
  requires_verification: { label: "Requires verification", tone: "caution" },
};

export const EVIDENCE_RELIABILITY: LabelMap = {
  primary_source: { label: "Primary source", tone: "positive", hint: "Published by the organisation itself" },
  reputable_media: { label: "Reputable media", tone: "info", hint: "Established publication or news agency" },
  secondary: { label: "Secondary source", tone: "neutral", hint: "Aggregator, directory or trade listing" },
  unverified: { label: "Unverified", tone: "caution", hint: "Not yet corroborated" },
  not_assessed: { label: "Reliability not assessed", tone: "muted", hint: "No reliability rating has been recorded" },
};

export const FINDING_BASIS: LabelMap = {
  confirmed: { label: "Confirmed fact", tone: "positive", hint: "Established from a primary or corroborated source" },
  reported: { label: "Reported", tone: "info", hint: "Stated in published coverage, not independently confirmed" },
  hypothesis: { label: "Researcher hypothesis", tone: "caution", hint: "ProdDock's inference; needs confirmation" },
};

export const REJECTION_REASONS: LabelMap = {
  existing_customer: { label: "Existing customer", tone: "neutral" },
  already_in_discussion: { label: "Already in discussion", tone: "neutral" },
  not_relevant: { label: "Not relevant", tone: "neutral" },
  wrong_contact: { label: "Wrong contact", tone: "neutral" },
  wrong_geography: { label: "Wrong geography", tone: "neutral" },
  wrong_organisation_type: { label: "Wrong organisation type", tone: "neutral" },
  competitor_relationship: { label: "Competitor relationship", tone: "neutral" },
  insufficient_evidence: { label: "Insufficient evidence", tone: "neutral" },
  timing_unsuitable: { label: "Timing unsuitable", tone: "neutral" },
  other: { label: "Other", tone: "neutral" },
};

export const DECISION: LabelMap = {
  submitted: { label: "Submitted for review", tone: "info" },
  resubmitted: { label: "Revised and resubmitted", tone: "info" },
  approved: { label: "Approved", tone: "positive" },
  rejected: { label: "Rejected", tone: "negative" },
  changes_requested: { label: "Changes requested", tone: "caution" },
  on_hold: { label: "Put on hold", tone: "caution" },
  withdrawn: { label: "Approval withdrawn", tone: "negative" },
  not_required: { label: "Published (approval not required)", tone: "muted" },
  override: { label: "Administrator override", tone: "negative" },
};

export const OUTREACH_KIND: LabelMap = {
  initial: { label: "Initial email", tone: "accent" },
  follow_up: { label: "Follow-up", tone: "neutral" },
  scheduled: { label: "Scheduled externally", tone: "info" },
  status_update: { label: "Status update", tone: "muted" },
  delivery_failed: { label: "Delivery failed", tone: "negative" },
  note: { label: "Internal note", tone: "muted" },
};

export const RESPONSE_CATEGORY: LabelMap = {
  positive_interest: { label: "Positive interest", tone: "positive" },
  request_for_information: { label: "Request for information", tone: "positive" },
  referral: { label: "Referral", tone: "info" },
  not_currently_relevant: { label: "Not currently relevant", tone: "neutral" },
  negative: { label: "Negative response", tone: "negative" },
  out_of_office: { label: "Out of office", tone: "muted" },
  unsubscribe: { label: "Unsubscribe / do not contact", tone: "negative" },
  other: { label: "Other", tone: "neutral" },
};

export const OPPORTUNITY_STAGE: LabelMap = {
  identified: { label: "Identified", tone: "neutral" },
  qualified: { label: "Qualified", tone: "positive" },
  meeting_scheduled: { label: "Meeting scheduled", tone: "info" },
  proposal: { label: "Proposal", tone: "info" },
  negotiation: { label: "Negotiation", tone: "info" },
  won: { label: "Won", tone: "positive" },
  lost: { label: "Lost", tone: "negative" },
  on_hold: { label: "On hold", tone: "caution" },
};

export const MEETING_STATUS: LabelMap = {
  proposed: { label: "Proposed", tone: "neutral" },
  awaiting_confirmation: { label: "Awaiting confirmation", tone: "caution" },
  confirmed: { label: "Confirmed", tone: "positive" },
  rescheduled: { label: "Rescheduled", tone: "info" },
  completed: { label: "Completed", tone: "muted" },
  cancelled: { label: "Cancelled", tone: "negative" },
  no_show: { label: "No-show", tone: "negative" },
};

export const EXCLUSION_REASON: LabelMap = {
  existing_client: { label: "Existing client", tone: "neutral" },
  existing_opportunity: { label: "Existing active opportunity", tone: "neutral" },
  competitor: { label: "Competitor", tone: "neutral" },
  previous_rejection: { label: "Previous rejection", tone: "neutral" },
  opt_out: { label: "Opt-out", tone: "negative" },
  not_relevant: { label: "Not relevant", tone: "neutral" },
  client_requested: { label: "Client-requested exclusion", tone: "neutral" },
  hard_bounce: { label: "Hard bounce", tone: "negative" },
  complaint: { label: "Complaint", tone: "negative" },
};
/** Reasons that create a suppression (a hard restriction that no import can clear). */
export const SUPPRESSION_REASONS = ["opt_out", "hard_bounce", "complaint"];

export const CAMPAIGN_STATUS: LabelMap = {
  draft: { label: "Draft", tone: "muted" },
  active: { label: "Active", tone: "positive" },
  paused: { label: "Paused", tone: "caution" },
  completed: { label: "Completed", tone: "muted" },
  archived: { label: "Archived", tone: "muted" },
};

export const PRIORITY: LabelMap = {
  high: { label: "High", tone: "accent" },
  medium: { label: "Medium", tone: "neutral" },
  low: { label: "Low", tone: "muted" },
};

export const CONFIDENCE: LabelMap = {
  high: { label: "High confidence", tone: "positive" },
  medium: { label: "Medium confidence", tone: "neutral" },
  low: { label: "Low confidence", tone: "caution" },
};

export const QA_STATUS: LabelMap = {
  not_reviewed: { label: "Not reviewed", tone: "muted" },
  in_review: { label: "In review", tone: "info" },
  passed: { label: "Passed", tone: "positive" },
  needs_work: { label: "Needs work", tone: "caution" },
};

export const MEMBER_ROLE: LabelMap = {
  super_admin: { label: "Super admin", tone: "accent" },
  operations: { label: "Operations", tone: "info" },
  client_reviewer: { label: "Client reviewer", tone: "positive" },
  client_viewer: { label: "Client viewer", tone: "neutral" },
  client: { label: "Client", tone: "neutral" },
};

export function labelOf(map: LabelMap, key: string | null | undefined): string {
  if (!key) return "—";
  return map[key]?.label ?? key.replace(/_/g, " ");
}

export function toneOf(map: LabelMap, key: string | null | undefined): Tone {
  if (!key) return "muted";
  return map[key]?.tone ?? "neutral";
}

export function options(map: LabelMap): { value: string; label: string }[] {
  return Object.entries(map).map(([value, v]) => ({ value, label: v.label }));
}

export const DOCUMENT_TYPE_LABEL: Record<string, string> = {
  client_research_document: "Client-facing research document",
  internal_research_document: "Internal research document",
  structured_import_file: "Structured import file",
  internal_qc_file: "Internal quality-control file",
  other: "Other",
};

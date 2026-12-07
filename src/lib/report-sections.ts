export const REPORT_SECTIONS = [
  { key: "worked_on", label: "What we worked on" },
  { key: "observations", label: "Important research observations" },
  { key: "outreach", label: "Outreach activity" },
  { key: "responses", label: "Responses and opportunities" },
  { key: "blockers", label: "Challenges or blockers" },
  { key: "decisions_needed", label: "Decisions needed from the client" },
  { key: "next_plan", label: "Plan for the next working day" },
] as const;

/** Metrics shown in reports, in order. Values come from the stored snapshot. */
export const REPORT_METRICS: { key: string; label: string }[] = [
  { key: "researched", label: "Research completed" },
  { key: "published", label: "Published for review" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "changes_requested", label: "Changes requested" },
  { key: "initial_sent", label: "Initial emails recorded" },
  { key: "follow_ups_sent", label: "Follow-ups recorded" },
  { key: "responses_total", label: "Responses recorded" },
  { key: "positive", label: "Positive responses (prospects)" },
  { key: "meetings_booked", label: "Meetings booked" },
];

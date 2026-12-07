/** Pre-publication checks. "draft" blocks publishing; the rest are warnings worth a look. */
export const ISSUE_LABEL: Record<string, { label: string; tone: "caution" | "negative" | "muted" }> = {
  draft: { label: "Still a draft", tone: "negative" },
  excluded: { label: "On the exclusion list", tone: "negative" },
  duplicate: { label: "Possible duplicate", tone: "caution" },
  no_contact: { label: "No contact", tone: "caution" },
  no_reason: { label: "No opportunity or reason", tone: "caution" },
  no_sources: { label: "No sources", tone: "caution" },
  unverified_email: { label: "Unverified email", tone: "muted" },
  below_threshold: { label: "Below threshold", tone: "muted" },
  concerns: { label: "Open research concern", tone: "caution" },
};

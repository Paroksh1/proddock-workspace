"use client";
import { useState } from "react";
import { InfoTip } from "@/components/client/info-tip";
import { FOOTER_TYPES, POLICY_DEFAULTS, type QualificationPolicy } from "@/lib/research/policy";

/**
 * Compact Qualification & Outreach Policy section of the campaign form. Campaigns created before the
 * policy existed show it as "not adopted" until an administrator adopts it here (saved as a new
 * settings version, so the change is in the history).
 */
export function PolicyFields({ policy, isNew }: { policy: QualificationPolicy | null; isNew: boolean }) {
  const [adopted, setAdopted] = useState(isNew || !!policy);
  const p = policy ?? POLICY_DEFAULTS;
  const box = (k: keyof QualificationPolicy, label: string, hint?: string) => (
    <label className="flex items-start gap-2 text-[13px]">
      <input type="checkbox" name={`qp.${k}`} defaultChecked={Boolean(p[k])} className="mt-0.5" />
      <span>{label}{hint && <span className="block text-[12px] text-mute">{hint}</span>}</span>
    </label>
  );
  return (
    <section className="panel px-5 py-5">
      <h2 className="flex items-center gap-1.5 text-[14px] font-semibold">Qualification &amp; Outreach Policy
        <InfoTip text="These rules are checked on the server before a batch is published (client review) and again before outreach is recorded. The CRM checks recorded evidence; it does not verify email addresses or decide legal eligibility itself." /></h2>
      {!isNew && !policy && (
        <div className="mb-3 mt-2 rounded-[6px] border border-[#ead8ae] bg-caution-soft px-3 py-2 text-[13px] text-caution">
          This campaign was created before the policy existed, so its earlier rules still apply: publication and outreach are not checked for
          external verification or eligibility. Adopting the policy restricts future outreach for prospects without that evidence. Published
          research and client decisions are kept.
          <label className="mt-2 flex items-center gap-2 font-medium text-ink"><input type="checkbox" checked={adopted} onChange={(e) => setAdopted(e.target.checked)} /> Adopt the ProdDock standard policy for this campaign</label>
        </div>
      )}
      {adopted ? (
        <>
          <input type="hidden" name="qp.present" value="1" />
          <p className="mb-3 text-[12.5px] text-mute">Starts from the ProdDock standard: successful external email verification and a documented outreach eligibility assessment, for the same address. Change only what this client needs.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-[12.5px] font-semibold uppercase tracking-wide text-mute">Commercial</legend>
              <p className="text-[12.5px] text-mute">Scorecard and threshold: the campaign&apos;s scorecard (or the minimum qualification score below).</p>
              {box("require_selection_evidence", "Evidence-backed reason for selection required")}
              {box("require_relevant_contact", "Relevant business contact required")}
            </fieldset>
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-[12.5px] font-semibold uppercase tracking-wide text-mute">Email</legend>
              {box("require_verification", "Successful external mailbox verification required", "Only a Valid / deliverable result counts. Catch-all, unknown, risky and unavailable never do.")}
              {box("allow_role_based", "Role-based business addresses permitted", "e.g. projects@ or procurement@, when relevant and verified.")}
              {box("require_published_email", "Publicly published business email required")}
              {box("allow_inferred_email", "Provider-inferred business email permitted")}
              <div className="grid gap-2 pt-1 sm:grid-cols-2">
                <div><label className="label" htmlFor="qp-age">Verification freshness (days)</label>
                  <input id="qp-age" name="qp.verification_max_age_days" type="number" min={1} max={3650} defaultValue={p.verification_max_age_days ?? ""} className="field" placeholder="Not set" />
                  <p className="hint">The standard policy uses 30 days. ProdDock&apos;s choice, not a legal rule; left blank, age is not checked and the gap is shown.</p></div>
                <div><label className="label" htmlFor="qp-prov">Approved providers</label>
                  <textarea id="qp-prov" name="qp.approved_providers" rows={2} defaultValue={p.approved_providers.join("\n")} className="field" placeholder="Any provider" />
                  <p className="hint">One per line, written as the research records it, e.g. ZeroBounce, Hunter or Apollo.io. Blank accepts any.</p></div>
              </div>
            </fieldset>
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-[12.5px] font-semibold uppercase tracking-wide text-mute">Outreach eligibility</legend>
              {box("require_eligibility", "Documented outreach eligibility assessment required")}
              {box("require_eligibility_evidence", "Supporting evidence required for the assessment")}
              <div className="grid gap-2 sm:grid-cols-2">
                <div><label className="label" htmlFor="qp-sender">Sender jurisdiction</label><input id="qp-sender" name="qp.sender_jurisdiction" defaultValue={p.sender_jurisdiction ?? ""} className="field" placeholder="e.g. United Kingdom" /></div>
                <div><label className="label" htmlFor="qp-erev">Eligibility review period (days)</label><input id="qp-erev" name="qp.eligibility_max_age_days" type="number" min={1} max={3650} defaultValue={p.eligibility_max_age_days ?? ""} className="field" placeholder="Not set" /></div>
              </div>
              <div><label className="label" htmlFor="qp-rec">Target recipient jurisdictions</label><textarea id="qp-rec" name="qp.recipient_jurisdictions" rows={2} defaultValue={p.recipient_jurisdictions.join("\n")} className="field" placeholder="One per line, e.g. India, United Arab Emirates" /></div>
              <p className="hint">When recipient jurisdictions are listed, an assessment for any other jurisdiction does not qualify. When a sender jurisdiction is set, the assessment must record the same one.</p>
              <div><label className="label" htmlFor="qp-res">Campaign-specific restrictions</label><textarea id="qp-res" name="qp.campaign_restrictions" rows={2} defaultValue={p.campaign_restrictions ?? ""} className="field" placeholder="e.g. no outreach to public-sector bodies" /></div>
            </fieldset>
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-[12.5px] font-semibold uppercase tracking-wide text-mute">Contact source and privacy notice</legend>
              {box("official_website_source_only", "Only addresses published on the organisation's official website",
                "Each address needs the exact official-website source URL, its original collection date and a privacy footer type. Inferred, pattern-generated and third-party-only addresses are blocked.")}
              <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6 text-[12.5px]">
                {FOOTER_TYPES.map((f) => (
                  <label key={f.type} className="flex items-start gap-1.5">
                    <input type="checkbox" name={`qp.footer_${f.type}`} defaultChecked={p.allowed_footer_types.length === 0 || p.allowed_footer_types.includes(f.type)} className="mt-0.5" />
                    <span>{f.label}</span>
                  </label>
                ))}
              </div>
              {box("require_privacy_footer_config", "Privacy notice configuration required before an address is ready to send",
                "Privacy notice URL, sender identity, postal address, opt-out wording and footer text (Outreach approach settings).")}
              {box("require_launch_approval", "Written client launch approval required before anything is ready to send",
                "Recorded by a super administrator on the Compliance page.")}
            </fieldset>
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-[12.5px] font-semibold uppercase tracking-wide text-mute">Research geography</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <div><label className="label" htmlFor="qp-geo">Countries for new research</label><textarea id="qp-geo" name="qp.permitted_countries" rows={2} defaultValue={p.permitted_countries.join("\n")} className="field" placeholder="Any country" /></div>
                <div><label className="label" htmlFor="qp-paused">Paused countries</label><textarea id="qp-paused" name="qp.paused_countries" rows={2} defaultValue={p.paused_countries.join("\n")} className="field" placeholder="None" /></div>
              </div>
              <p className="hint">One per line. Applies to new research at import and publication; records already published are kept as they are.</p>
            </fieldset>
            <fieldset className="space-y-1.5 text-[13px]">
              <legend className="mb-1 text-[12.5px] font-semibold uppercase tracking-wide text-mute">Approvals and exclusions</legend>
              <p className="text-mute">Prospect and email-draft approval are set above and under Advanced settings. Material changes to the organisation, opportunity, primary recipient or rationale need renewed approval; routine reverification of the same address does not.</p>
              <p className="text-mute">Existing clients, active opportunities, competitors, earlier contacts and opt-outs are checked against the client&apos;s exclusion list and the private research history.</p>
            </fieldset>
          </div>
        </>
      ) : <p className="mt-2 text-[12.5px] text-mute">Not adopted.</p>}
    </section>
  );
}

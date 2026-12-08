import type { ReactNode } from "react";
import { ExternalLink as LinkIcon, FileText, Mail, Phone } from "lucide-react";
import type { Snapshot } from "@/lib/snapshot";
import { location } from "@/lib/snapshot";
import { Pill, StatusPill, ExternalLink, cx } from "@/components/ui";
import { VERIFICATION_STATUS, EVIDENCE_RELIABILITY, FINDING_BASIS, PRIORITY, CONFIDENCE, toneOf, labelOf } from "@/lib/labels";
import { formatDate, formatScore, safeUrl } from "@/lib/format";
import { InfoTip } from "@/components/client/info-tip";
import { VERIFICATION_LABEL, ELIGIBILITY_LABEL, type VerificationStatus, type EligibilityStatus } from "@/lib/research/verification";

const PUBLICATION_LABEL: Record<string, string> = {
  published: "Publicly published business address",
  inferred: "Address inferred by the verification provider",
  other_approved: "Address found by another approved method",
};

/** Verification and eligibility lines for one contact, in the agreed client wording. */
function ContactAssurance({ c }: { c: Snapshot["contacts"][number] }) {
  if (!c.email) return null;
  const legacy = c.verification === undefined;
  const v = c.verification;
  const e = c.eligibility;
  return (
    <div className="mt-1.5 space-y-0.5 text-[12.5px] text-ink-2">
      {v ? (
        <p>
          External verification recorded: <span className="font-medium">{VERIFICATION_LABEL[v.status as VerificationStatus] ?? v.status}</span>
          {v.provider ? ` · ${v.provider}` : ""}{v.verified_at ? ` · ${formatDate(v.verified_at.slice(0, 10))}` : ""}
          {v.origin === "delivery_failure" ? " · recorded from a delivery failure" : ""}
          {v.illustrative && <Pill tone="muted" className="ml-1">Illustrative</Pill>}
        </p>
      ) : (
        <p className="text-mute">External verification not documented{legacy ? " (researched before verification records were kept)" : ""}.</p>
      )}
      {(c.email_type || c.email_publication) && (
        <p className="text-mute">
          {c.email_type === "role_based" ? "Role-based business address" : c.email_type === "named" ? "Named business address" : null}
          {c.email_type && c.email_publication ? " · " : ""}
          {c.email_publication ? PUBLICATION_LABEL[c.email_publication] : null}
          {safeUrl(c.email_source_url ?? null) && <> · <ExternalLink href={safeUrl(c.email_source_url ?? null)}>Where it is published</ExternalLink></>}
        </p>
      )}
      {e ? (
        <p>
          Documented outreach eligibility assessment: <span className="font-medium">{ELIGIBILITY_LABEL[e.status as EligibilityStatus] ?? e.status}</span>
          {[e.framework, e.recipient_jurisdiction].filter(Boolean).length ? ` (${[e.framework, e.recipient_jurisdiction].filter(Boolean).join(", ")})` : ""}
          {e.assessed_on ? ` · assessed ${formatDate(e.assessed_on)}` : ""}
          {e.illustrative && <Pill tone="muted" className="ml-1">Illustrative</Pill>}
          {e.summary && <span className="block text-mute">{e.summary}</span>}
        </p>
      ) : !legacy ? <p className="text-mute">Outreach eligibility assessment not recorded.</p> : null}
    </div>
  );
}

function Block({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="border-t border-line pt-4 first:border-t-0 first:pt-0">
      <h3 className="eyebrow mb-2">{title}</h3>
      {children}
    </section>
  );
}

function Prose({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return <p className="whitespace-pre-line text-[14px] leading-relaxed text-ink">{text}</p>;
}

function Labeled({ label, text }: { label: string; text: string | null | undefined }) {
  if (!text) return null;
  return (
    <div>
      <p className="text-[12px] text-mute">{label}</p>
      <p className="mt-0.5 whitespace-pre-line text-[14px] leading-relaxed text-ink">{text}</p>
    </div>
  );
}

export function ScoreBadge({ total, max, threshold }: { total: number | null | undefined; max: number | null | undefined; threshold?: number | null }) {
  if (total === null || total === undefined) return <Pill tone="muted">Not scored</Pill>;
  const below = threshold !== null && threshold !== undefined && total < threshold;
  return (
    <Pill tone={below ? "caution" : "neutral"} title={below ? `Below the qualification threshold of ${threshold}` : undefined}>
      <span className="tabular">{formatScore(total, max)}</span>
      {below && <span className="font-normal">below threshold</span>}
    </Pill>
  );
}

export function ScoreBreakdown({ score }: { score: Snapshot["score"] }) {
  if (!score) return <p className="text-[13px] text-faint">This prospect has not been scored.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="tabular text-[26px] font-semibold leading-none">{formatScore(score.total, score.max)}</span>
        {score.threshold !== null && (
          <span className={cx("text-[13px]", score.total !== null && score.total < score.threshold ? "text-caution" : "text-mute")}>
            Qualification threshold {score.threshold}
            {score.total !== null && score.total < score.threshold ? " — below threshold" : ""}
          </span>
        )}
      </div>
      {score.breakdown_established && score.criteria.length > 0 ? (
        <table className="w-full text-[13px]">
          <tbody>
            {score.criteria.map((c, i) => (
              <tr key={i} className="border-t border-line align-top">
                <td className="py-2 pr-3">
                  <span className="text-ink">{c.label}</span>
                  {c.justification && <span className="mt-0.5 block text-[12.5px] text-mute">{c.justification}</span>}
                </td>
                <td className="w-[1%] whitespace-nowrap py-2 pr-3">
                  {c.status === "awarded" && <Pill tone={c.points < 0 ? "negative" : "positive"}>{c.points < 0 ? "Applies" : "Met"}</Pill>}
                  {c.status === "not_awarded" && <Pill tone="muted">{c.points < 0 ? "Does not apply" : "Not met"}</Pill>}
                  {c.status === "unverified" && <Pill tone="caution">Unverified</Pill>}
                </td>
                <td className="tabular w-[1%] whitespace-nowrap py-2 text-right text-mute">
                  {c.status === "awarded" ? (c.points > 0 ? `+${c.points}` : c.points) : <span className="text-faint">0 / {c.points > 0 ? `+${c.points}` : c.points}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="rounded-[6px] border border-dashed border-line-2 px-3 py-2 text-[13px] text-mute">
          Overall score only. The per-criterion breakdown has not been established, so no individual points are shown.
        </p>
      )}
      {score.note && <p className="text-[12.5px] text-mute">{score.note}</p>}
      {score.template_name && (
        <p className="text-[12px] text-faint">
          Scored manually by ProdDock using “{score.template_name}” (version {score.template_version}).
        </p>
      )}
    </div>
  );
}

export function ContactsList({ contacts, compact }: { contacts: Snapshot["contacts"]; compact?: boolean }) {
  if (contacts.length === 0) return <p className="text-[13px] text-faint">No contacts identified yet.</p>;
  return (
    <ul className="space-y-3">
      {contacts.map((c) => (
        <li key={c.id} className={cx("rounded-[6px] border border-line px-3 py-2.5", c.is_primary && "border-line-2 bg-surface-2")}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[14px] font-medium">{c.full_name ?? <span className="text-mute">Name not yet identified</span>}</span>
            {c.is_primary ? <Pill tone="accent">Primary</Pill> : <Pill tone="muted">Alternative</Pill>}
          </div>
          <p className="text-[13px] text-ink-2">{[c.job_title, c.department].filter(Boolean).join(" · ")}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
            {c.email ? (
              <span className="inline-flex items-center gap-1 break-all"><Mail aria-hidden className="h-3.5 w-3.5 text-faint" />{c.email}</span>
            ) : (
              <span className="text-faint">No email recorded</span>
            )}
            {c.verification === undefined && c.email && c.verification_status === "role_based" && <StatusPill map={VERIFICATION_STATUS} value={c.verification_status} />}
            {c.phone && <span className="inline-flex items-center gap-1"><Phone aria-hidden className="h-3.5 w-3.5 text-faint" />{c.phone}</span>}
            {safeUrl(c.profile_url) && <ExternalLink href={safeUrl(c.profile_url)}>Professional profile</ExternalLink>}
          </div>
          {!compact && <ContactAssurance c={c} />}
          {compact && c.email && (c.verification
            ? <p className="mt-1 text-[12px] text-mute">External verification recorded: {VERIFICATION_LABEL[c.verification.status as VerificationStatus] ?? c.verification.status}{c.verification.verified_at ? `, ${formatDate(c.verification.verified_at.slice(0, 10))}` : ""}</p>
            : <p className="mt-1 text-[12px] text-faint">External verification not documented</p>)}
          {!compact && c.relevance && <p className="mt-1.5 text-[13px] text-mute">{c.relevance}</p>}
          {!compact && (c.source || (c.last_verified_on && c.verification === undefined)) && (
            <p className="mt-1 text-[12px] text-faint">
              {c.source && <>Source: {c.source}</>}
              {c.source && c.last_verified_on && c.verification === undefined && " · "}
              {c.last_verified_on && c.verification === undefined && <>Last checked {formatDate(c.last_verified_on)}</>}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

export function EvidenceList({ evidence }: { evidence: Snapshot["evidence"] }) {
  if (evidence.length === 0) return <p className="text-[13px] text-faint">No sources recorded.</p>;
  return (
    <ol className="space-y-3">
      {evidence.map((e, i) => {
        const url = safeUrl(e.url);
        return (
          <li key={e.id} className="flex gap-3">
            <span className="tabular mt-0.5 w-5 shrink-0 text-right text-[12px] text-faint">{i + 1}.</span>
            <div className="min-w-0">
              <p className="text-[14px]">
                {url ? (
                  <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="link inline-flex items-center gap-1">
                    {e.title}
                    <LinkIcon aria-hidden className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="font-medium">{e.title}</span>
                )}
              </p>
              <p className="text-[12.5px] text-mute">
                {[e.publication, e.published_on ? `published ${formatDate(e.published_on)}` : null, e.accessed_on ? `accessed ${formatDate(e.accessed_on)}` : null]
                  .filter(Boolean)
                  .join(" · ")}
                {!url && <span className="text-faint"> · no link recorded</span>}
              </p>
              {e.finding && <p className="mt-1 text-[13.5px] text-ink-2">{e.finding}</p>}
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <Pill tone={toneOf(EVIDENCE_RELIABILITY, e.reliability)} title={EVIDENCE_RELIABILITY[e.reliability]?.hint}>
                  {labelOf(EVIDENCE_RELIABILITY, e.reliability)}
                </Pill>
                {e.note && <span className="text-[12.5px] text-mute">{e.note}</span>}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Findings({ findings }: { findings: Snapshot["findings"] }) {
  if (!findings || findings.length === 0) return null;
  const order = { confirmed: 0, reported: 1, hypothesis: 2 } as const;
  return (
    <ul className="space-y-2">
      {[...findings].sort((a, b) => order[a.basis] - order[b.basis]).map((f, i) => (
        <li key={i} className="flex flex-col gap-1 sm:flex-row sm:gap-3">
          <span className="sm:w-[168px] sm:shrink-0">
            <Pill tone={toneOf(FINDING_BASIS, f.basis)} title={FINDING_BASIS[f.basis]?.hint}>{labelOf(FINDING_BASIS, f.basis)}</Pill>
          </span>
          <span className="text-[14px] leading-relaxed">
            {f.statement}
            {f.source && <span className="text-[12.5px] text-mute"> — {f.source}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The research dossier: main column content. The side panel is supplied by the page. */
export function DossierBody({ s, attachmentHref }: { s: Snapshot; attachmentHref?: (id: string) => string }) {
  const r = s.research;
  const ra = s.rationale;
  const hasRationale = Object.values(ra).some(Boolean);
  // Empty sections are left out rather than shown as placeholders.
  const hasOpportunity = [r.opportunity_summary, r.project_identified, r.project_stage, r.timeframe, r.relevant_service, r.business_requirement, r.commercial_opportunity].some(Boolean);
  return (
    <div className="space-y-5">
      <Block title="Organisation overview" id="overview">
        <div className="space-y-2">
          <Prose text={s.organisation.description} />
          <dl className="grid gap-x-6 gap-y-2 text-[13.5px] sm:grid-cols-2">
            {s.organisation.industry && <div><dt className="text-[12px] text-mute">Industry</dt><dd>{s.organisation.industry}</dd></div>}
            {s.organisation.category && <div><dt className="text-[12px] text-mute">Category</dt><dd>{s.organisation.category}</dd></div>}
            <div><dt className="text-[12px] text-mute">Location</dt><dd>{location(s.organisation)}</dd></div>
            {s.organisation.parent_company && <div><dt className="text-[12px] text-mute">Parent company</dt><dd>{s.organisation.parent_company}</dd></div>}
            {safeUrl(s.organisation.website) && (
              <div><dt className="text-[12px] text-mute">Website</dt><dd><ExternalLink href={safeUrl(s.organisation.website)}>{s.organisation.website!.replace(/^https?:\/\//, "")}</ExternalLink></dd></div>
            )}
          </dl>
        </div>
      </Block>

      {hasOpportunity && <Block title="Opportunity identified" id="opportunity">
        <div className="space-y-3">
          <Prose text={r.opportunity_summary} />
          <Labeled label="Specific project or development" text={r.project_identified} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Labeled label="Project status or stage" text={r.project_stage} />
            <Labeled label="Expected timeframe" text={r.timeframe} />
            <Labeled label="Relevant service" text={r.relevant_service} />
            <Labeled label="Potential business requirement" text={r.business_requirement} />
          </div>
          <Labeled label="Commercial opportunity" text={r.commercial_opportunity} />
        </div>
      </Block>}

      {s.findings.length > 0 && (
        <Block title="Key findings">
          <p className="mb-2 flex items-center gap-1 text-[12.5px] text-mute">
            Each finding is labelled as a confirmed fact, reported information or a researcher hypothesis.
            <InfoTip text="Confirmed: established from a primary or corroborated source. Reported: stated in published coverage, not independently confirmed. Hypothesis: ProdDock's inference, still to be confirmed." />
          </p>
          <Findings findings={s.findings} />
        </Block>
      )}

      {r.relevance && (
        <Block title="Why ProdDock selected this prospect">
          <Prose text={r.relevance} />
        </Block>
      )}

      {r.qualification_reasoning && (
        <Block title="How it meets your target profile">
          <Prose text={r.qualification_reasoning} />
        </Block>
      )}

      {r.why_now && (
        <Block title="Why now">
          <Prose text={r.why_now} />
        </Block>
      )}

      {s.contacts.length > 0 && (
        <Block title="Relevant contacts" id="contacts">
          <ContactsList contacts={s.contacts} />
        </Block>
      )}

      {s.score && (
        <Block title="Score breakdown" id="score">
          <ScoreBreakdown score={s.score} />
        </Block>
      )}

      {hasRationale && (
        <Block title="Recommended outreach approach" id="approach">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><Labeled label="Primary reason for contacting" text={ra.primary_reason} /></div>
            <div className="sm:col-span-2"><Labeled label="Recommended opening approach" text={ra.opening_approach} /></div>
            <Labeled label="Suggested positioning" text={ra.positioning} />
            <Labeled label="Personalisation angle" text={ra.personalisation_angle} />
            <Labeled label="Proposed value proposition" text={ra.value_proposition} />
            <Labeled label="Relevant client service" text={ra.client_service} />
            <Labeled label="Suggested next action" text={ra.suggested_next_action} />
            <Labeled label="Potential objections" text={ra.objections} />
          </div>
        </Block>
      )}

      {(s.evidence.length > 0 || s.attachments.length > 0) && <Block title="Sources and supporting evidence" id="sources">
        <EvidenceList evidence={s.evidence} />
        {s.attachments.length > 0 && (
          <ul className="mt-3 space-y-1">
            {s.attachments.map((a) => (
              <li key={a.id}>
                {attachmentHref ? (
                  <a href={attachmentHref(a.id)} className="link inline-flex items-center gap-1.5 text-[13.5px]">
                    <FileText aria-hidden className="h-3.5 w-3.5" /> {a.filename}
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[13.5px]"><FileText aria-hidden className="h-3.5 w-3.5" /> {a.filename}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Block>}

      {(r.risks || r.competitor_relationship || r.needs_verification) && (
        <Block title="Risks and uncertainties" id="risks">
          <div className="space-y-3">
            <Labeled label="Risks or uncertainties" text={r.risks} />
            <Labeled label="Existing supplier or competitor relationship" text={r.competitor_relationship} />
            <Labeled label="Information requiring further verification" text={r.needs_verification} />
          </div>
        </Block>
      )}
    </div>
  );
}

export function PriorityConfidence({ s }: { s: Pick<Snapshot, "priority" | "confidence"> }) {
  return (
    <>
      <Pill tone={toneOf(PRIORITY, s.priority)}>{labelOf(PRIORITY, s.priority)} priority</Pill>
      <Pill tone={toneOf(CONFIDENCE, s.confidence)}>{labelOf(CONFIDENCE, s.confidence)}</Pill>
    </>
  );
}

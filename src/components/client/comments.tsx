"use client";
import { useState } from "react";
import { Lock, MessageSquare, RotateCcw, Check } from "lucide-react";
import { ActionForm, SubmitButton, FieldError } from "@/components/client/forms";
import { addComment, setResolved } from "@/server/actions/comments";
import { Avatar, Pill, buttonClass, cx } from "@/components/ui";
import { formatDateTime } from "@/lib/format";

interface Row {
  id: string;
  parent_id: string | null;
  body: string;
  visibility: "shared" | "internal";
  author_name: string;
  author_is_staff: boolean;
  created_at: string;
  resolved_at: string | null;
  resolved_by_name: string | null;
}

export interface Thread {
  id: string;
  root: Row;
  replies: Row[];
}

function Message({ r, tz, viewerIsStaff }: { r: Row; tz: string; viewerIsStaff: boolean }) {
  return (
    <div className="flex gap-2.5">
      <Avatar name={r.author_name} staff={r.author_is_staff} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px]">
          <span className="font-medium text-ink">{r.author_name}</span>
          <span className="text-faint">{r.author_is_staff ? "ProdDock" : "Client"}</span>
          <time className="text-faint" dateTime={r.created_at}>{formatDateTime(r.created_at, tz)}</time>
          {viewerIsStaff && r.visibility === "internal" && (
            <Pill tone="caution"><Lock aria-hidden className="h-3 w-3" />Internal only</Pill>
          )}
        </p>
        <p className="mt-0.5 whitespace-pre-line break-words text-[13.5px] text-ink">{r.body}</p>
      </div>
    </div>
  );
}

export function CommentThreads({
  threads,
  workspaceId,
  targetType,
  targetId,
  tz,
  viewerIsStaff,
  canComment,
  emptyText = "No comments yet.",
  anchorId = "discussion",
}: {
  threads: Thread[];
  workspaceId: string;
  targetType: "prospect" | "batch" | "campaign" | "report" | "meeting";
  targetId: string;
  tz: string;
  viewerIsStaff: boolean;
  canComment: boolean;
  emptyText?: string;
  anchorId?: string;
}) {
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const open = threads.filter((t) => !t.root.resolved_at);
  const resolved = threads.filter((t) => t.root.resolved_at);
  const [showResolved, setShowResolved] = useState(false);

  const renderThread = (t: Thread) => (
    <li key={t.id} className={cx("rounded-[8px] border px-3 py-3", t.root.visibility === "internal" ? "border-[#ead8ae] bg-caution-soft/40" : "border-line bg-surface")}>
      <Message r={t.root} tz={tz} viewerIsStaff={viewerIsStaff} />
      {t.replies.length > 0 && (
        <ul className="ml-[34px] mt-3 space-y-3 border-l border-line pl-3">
          {t.replies.map((r) => (
            <li key={r.id}><Message r={r} tz={tz} viewerIsStaff={viewerIsStaff} /></li>
          ))}
        </ul>
      )}
      <div className="ml-[34px] mt-2 flex flex-wrap items-center gap-2">
        {t.root.resolved_at ? (
          <span className="text-[12px] text-mute">
            Resolved{t.root.resolved_by_name ? ` by ${t.root.resolved_by_name}` : ""} · {formatDateTime(t.root.resolved_at, tz)}
          </span>
        ) : null}
        {canComment && replyTo !== t.id && (
          <button type="button" onClick={() => setReplyTo(t.id)} className={buttonClass("ghost", "sm")}>
            <MessageSquare aria-hidden className="h-3.5 w-3.5" /> Reply
          </button>
        )}
        {canComment && (
          <ActionForm action={setResolved} showMessage={false}>
            <input type="hidden" name="id" value={t.id} />
            <input type="hidden" name="resolved" value={t.root.resolved_at ? "false" : "true"} />
            <SubmitButton variant="ghost" size="sm">
              {t.root.resolved_at ? <><RotateCcw aria-hidden className="h-3.5 w-3.5" /> Reopen</> : <><Check aria-hidden className="h-3.5 w-3.5" /> Mark resolved</>}
            </SubmitButton>
          </ActionForm>
        )}
      </div>
      {canComment && replyTo === t.id && (
        <div className="ml-[34px] mt-2">
          <ActionForm action={addComment} resetOnSuccess onSuccess={() => setReplyTo(null)}>
            <input type="hidden" name="workspaceId" value={workspaceId} />
            <input type="hidden" name="targetType" value={targetType} />
            <input type="hidden" name="targetId" value={targetId} />
            <input type="hidden" name="parentId" value={t.id} />
            <input type="hidden" name="visibility" value={t.root.visibility} />
            <label className="sr-only" htmlFor={`reply-${t.id}`}>Reply</label>
            <textarea id={`reply-${t.id}`} name="body" rows={2} required className="field" placeholder="Write a reply…" autoFocus />
            <div className="mt-2 flex gap-2">
              <SubmitButton size="sm">Reply</SubmitButton>
              <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setReplyTo(null)}>Cancel</button>
            </div>
          </ActionForm>
        </div>
      )}
    </li>
  );

  return (
    <div id={anchorId} className="scroll-mt-16 space-y-3">
      {open.length === 0 && resolved.length === 0 && <p className="text-[13px] text-faint">{emptyText}</p>}
      {open.length > 0 && <ul className="space-y-2.5">{open.map(renderThread)}</ul>}
      {resolved.length > 0 && (
        <div>
          <button type="button" className="link text-[12.5px]" onClick={() => setShowResolved((v) => !v)} aria-expanded={showResolved}>
            {showResolved ? "Hide" : "Show"} {resolved.length} resolved discussion{resolved.length === 1 ? "" : "s"}
          </button>
          {showResolved && <ul className="mt-2 space-y-2.5 opacity-80">{resolved.map(renderThread)}</ul>}
        </div>
      )}
      {canComment && (
        <ActionForm action={addComment} resetOnSuccess className="pt-1">
          {(state) => (
            <>
              <input type="hidden" name="workspaceId" value={workspaceId} />
              <input type="hidden" name="targetType" value={targetType} />
              <input type="hidden" name="targetId" value={targetId} />
              <label className="label" htmlFor={`new-comment-${targetId}`}>{viewerIsStaff ? "Add a comment" : "Comment or ask ProdDock a question"}</label>
              <textarea id={`new-comment-${targetId}`} name="body" rows={3} required className="field" placeholder="Write a comment…" />
              <FieldError result={state} name="body" />
              <div className="mt-2 flex flex-wrap items-center gap-3">
                {viewerIsStaff && (
                  <fieldset className="flex items-center gap-3 text-[13px]">
                    <legend className="sr-only">Visibility</legend>
                    <label className="inline-flex items-center gap-1.5"><input type="radio" name="visibility" value="shared" defaultChecked /> Shared with client</label>
                    <label className="inline-flex items-center gap-1.5"><input type="radio" name="visibility" value="internal" /> Internal (ProdDock only)</label>
                  </fieldset>
                )}
                <SubmitButton size="sm" className="ml-auto">Post comment</SubmitButton>
              </div>
            </>
          )}
        </ActionForm>
      )}
    </div>
  );
}

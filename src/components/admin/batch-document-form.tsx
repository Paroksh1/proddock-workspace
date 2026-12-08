"use client";
import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/client/forms";
import { uploadBatchDocument } from "@/server/actions/attachments";
import { DOCUMENT_TYPE_LABEL } from "@/lib/labels";


/**
 * Attach a document to a batch. When `file` is given (the file just imported), it can be
 * attached in one step without choosing it again.
 */
export function BatchDocumentForm({ batchId, runId, file }: { batchId: string; runId?: string | null; file?: File | null }) {
  const guess = file ? (/\.json$/i.test(file.name) ? "structured_import_file" : /\.pdf$/i.test(file.name) ? "client_research_document" : "internal_research_document") : "client_research_document";
  const [type, setType] = useState(guess);
  const [useImported, setUseImported] = useState(!!file);
  return (
    <ActionForm
      resetOnSuccess
      action={async (p, fd) => {
        if (useImported && file) fd.set("file", file);
        return uploadBatchDocument(p, fd);
      }}
    >
      <input type="hidden" name="batchId" value={batchId} />
      {runId && <input type="hidden" name="runId" value={runId} />}
      <div className="flex flex-wrap items-end gap-3 text-[13px]">
        {file && (
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={useImported} onChange={(e) => setUseImported(e.target.checked)} /> Use the imported file ({file.name})
          </label>
        )}
        {!(useImported && file) && (
          <div><label className="label" htmlFor={`bd-file-${batchId}`}>File</label><input id={`bd-file-${batchId}`} name="file" type="file" className="field" required /></div>
        )}
        <div>
          <label className="label" htmlFor={`bd-type-${batchId}`}>Document type</label>
          <select id={`bd-type-${batchId}`} name="documentType" className="field" value={type} onChange={(e) => setType(e.target.value)}>
            {Object.entries(DOCUMENT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        {type === "client_research_document" && (
          <label className="inline-flex items-center gap-1.5"><input type="checkbox" name="clientVisible" /> Share with the client once published</label>
        )}
        <SubmitButton size="sm" variant="secondary" pendingLabel="Attaching…">Attach</SubmitButton>
      </div>
    </ActionForm>
  );
}

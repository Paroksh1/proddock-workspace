import "server-only";
import Papa from "papaparse";

/**
 * Reads an uploaded research file locally on the server. Nothing is sent to an outside service.
 * File content is treated as untrusted data: it is only read as text or table cells.
 */

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TABLE_ROWS = 500;
const MAX_TEXT_CHARS = 400_000;

export type Extracted =
  | { kind: "json"; text: string }
  | { kind: "table"; headers: string[]; rows: string[][]; truncated: boolean }
  | { kind: "text"; pages: string[]; format: "pdf" | "docx" | "text" | "markdown" };

const EXT = /\.(pdf|docx|txt|md|markdown|csv|xlsx|json)$/i;

function startsWith(buf: Uint8Array, sig: number[]) {
  return sig.every((b, i) => buf[i] === b);
}

function decodeUtf8(buf: Uint8Array): string | null {
  if (buf.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, "");
  } catch {
    return null;
  }
}

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  return String(v).slice(0, 8000);
}

function toTable(matrix: unknown[][]): Extracted {
  const rows = matrix.map((r) => r.map(cell)).filter((r) => r.some((c) => c.trim() !== ""));
  if (rows.length === 0) throw new Error("The spreadsheet is empty.");
  const headers = rows[0]!.slice(0, 80).map((h, i) => h.trim() || `Column ${i + 1}`);
  const body = rows.slice(1).map((r) => headers.map((_, i) => r[i] ?? ""));
  return { kind: "table", headers, rows: body.slice(0, MAX_TABLE_ROWS), truncated: body.length > MAX_TABLE_ROWS };
}

type PdfDoc = Awaited<ReturnType<typeof import("unpdf").getDocumentProxy>>;

/**
 * Hyperlinked text keeps its address: "Research source 1" becomes "Research source 1 <https://…>".
 * Only http(s) links are kept (mailto and internal links are ignored). Links are matched to the text
 * under them by position and inserted in reading order; anything that cannot be placed is left out.
 */
async function withLinks(pdf: PdfDoc, pageNo: number, text: string): Promise<string> {
  try {
    const page = await pdf.getPage(pageNo);
    const annots = (await page.getAnnotations()) as { subtype?: string; url?: string; rect?: number[] }[];
    const links = annots.filter((a) => a.subtype === "Link" && typeof a.url === "string" && /^https?:\/\/[^\s<>]+$/i.test(a.url) && a.rect?.length === 4).slice(0, 300);
    if (links.length === 0) return text;
    const items = (await page.getTextContent()).items.filter((it): it is { str: string; transform: number[]; width: number } & typeof it => "str" in it && !!it.str.trim());
    const placed = links
      .map((a) => {
        const [x1, y1, x2, y2] = a.rect!.map(Number) as [number, number, number, number];
        const words = items
          .filter((it) => { const x = it.transform[4]!, y = it.transform[5]!; return x + it.width > x1 + 0.5 && x < x2 - 0.5 && y >= Math.min(y1, y2) - 3 && y <= Math.max(y1, y2) + 1; })
          .map((it) => it.str.trim()).join(" ").trim();
        return { words, url: a.url!.slice(0, 2000), x: x1, y: Math.max(y1, y2) };
      })
      .filter((l) => l.words)
      .sort((a, b) => (Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x));
    let out = text;
    let cursor = 0;
    for (const l of placed) {
      const at = out.indexOf(l.words, cursor);
      if (at < 0) continue;
      const ins = `${l.words} <${l.url}>`;
      out = out.slice(0, at) + ins + out.slice(at + l.words.length);
      cursor = at + ins.length;
    }
    return out;
  } catch {
    return text;
  }
}

export async function extractResearchFile(file: File): Promise<Extracted> {
  const name = file.name || "upload";
  const ext = name.match(EXT)?.[1]?.toLowerCase();
  if (!ext) throw new Error("Upload a PDF, DOCX, TXT, Markdown, CSV, XLSX or JSON file.");
  if (file.size === 0) throw new Error("The file is empty.");
  if (file.size > MAX_FILE_BYTES) throw new Error("Files must be 10 MB or smaller.");
  const buf = new Uint8Array(await file.arrayBuffer());
  const zip = startsWith(buf, [0x50, 0x4b, 0x03, 0x04]);

  if (ext === "pdf") {
    if (!startsWith(buf, [0x25, 0x50, 0x44, 0x46])) throw new Error("This file is not a valid PDF.");
    const { extractText, getDocumentProxy } = await import("unpdf");
    let pages: string[];
    try {
      const pdf = await getDocumentProxy(buf);
      if (pdf.numPages > 200) throw new Error("PDFs over 200 pages are not supported.");
      const { text } = await extractText(pdf, { mergePages: false });
      pages = await Promise.all((text as string[]).map((t, i) => withLinks(pdf, i + 1, t.slice(0, MAX_TEXT_CHARS))));
    } catch (e) {
      throw new Error(`The PDF could not be read${e instanceof Error && /password/i.test(e.message) ? " (it is password-protected)" : ""}. Export the research as JSON or text instead.`);
    }
    if (pages.join("").trim().length < 20) throw new Error("No text could be extracted from this PDF (it may be scanned images). Paste the research as JSON or text instead.");
    return { kind: "text", pages, format: "pdf" };
  }
  if (ext === "docx") {
    if (!zip) throw new Error("This file is not a valid DOCX document.");
    const mammoth = (await import("mammoth")).default;
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(buf) });
    return { kind: "text", pages: [value.slice(0, MAX_TEXT_CHARS)], format: "docx" };
  }
  if (ext === "xlsx") {
    if (!zip) throw new Error("This file is not a valid XLSX spreadsheet.");
    const { readSheet } = await import("read-excel-file/node");
    const matrix = (await readSheet(Buffer.from(buf))) as unknown[][];
    return toTable(matrix);
  }
  const text = decodeUtf8(buf);
  if (text === null) throw new Error("This file is not readable UTF-8 text.");
  if (ext === "json") return { kind: "json", text };
  if (ext === "csv") {
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: "greedy" });
    if (parsed.errors.length && parsed.data.length === 0) throw new Error(`The CSV could not be read: ${parsed.errors[0]!.message}`);
    return toTable(parsed.data);
  }
  return { kind: "text", pages: text.slice(0, MAX_TEXT_CHARS).split("\f"), format: ext === "txt" ? "text" : "markdown" };
}

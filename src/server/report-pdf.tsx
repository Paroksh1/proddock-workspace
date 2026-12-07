import "server-only";
import { Document, Page, Text, View, StyleSheet, renderToBuffer } from "@react-pdf/renderer";
import { REPORT_SECTIONS, REPORT_METRICS } from "@/lib/report-sections";
import { formatDateTime, formatLongDate, pct } from "@/lib/format";
import type { RevisionData } from "@/components/report-view";

const s = StyleSheet.create({
  page: { paddingTop: 48, paddingBottom: 56, paddingHorizontal: 52, fontSize: 10.5, fontFamily: "Helvetica", color: "#1d1c1a", lineHeight: 1.45 },
  brand: { fontSize: 9, letterSpacing: 1.2, color: "#b4441f", textTransform: "uppercase", marginBottom: 14 },
  eyebrow: { fontSize: 8.5, color: "#6f6a60", textTransform: "uppercase", letterSpacing: 0.8 },
  title: { fontSize: 18, fontFamily: "Helvetica-Bold", marginTop: 4 },
  meta: { fontSize: 9, color: "#6f6a60", marginTop: 4 },
  note: { fontSize: 9.5, backgroundColor: "#f7eedb", color: "#7a5a12", padding: 8, marginTop: 10 },
  grid: { flexDirection: "row", flexWrap: "wrap", marginTop: 16, borderTopWidth: 0.5, borderLeftWidth: 0.5, borderColor: "#d9d4c9" },
  cell: { width: "20%", padding: 7, borderRightWidth: 0.5, borderBottomWidth: 0.5, borderColor: "#d9d4c9" },
  cellLabel: { fontSize: 7.5, color: "#6f6a60" },
  cellValue: { fontSize: 14, fontFamily: "Helvetica-Bold", marginTop: 2 },
  rates: { marginTop: 8, fontSize: 9, color: "#3b3934" },
  h: { fontSize: 11.5, fontFamily: "Helvetica-Bold", marginTop: 16, marginBottom: 4 },
  foot: { position: "absolute", bottom: 28, left: 52, right: 52, fontSize: 8, color: "#8f897c", flexDirection: "row", justifyContent: "space-between" },
});

export async function renderReportPdf(r: RevisionData, ctx: { tz: string; client: string; campaign: string; sample: boolean }): Promise<Buffer> {
  const rate = (k: string) => {
    const v = r.metrics[k] as { num: number; den: number } | undefined;
    const p = v ? pct(v.num, v.den) : null;
    return p ? `${p} (${v!.num}/${v!.den})` : "not enough data";
  };
  const end = new Date(new Date(r.period_end).getTime() - 1);
  const doc = (
    <Document title={r.title} author="ProdDock" creator="ProdDock Workspace">
      <Page size="A4" style={s.page}>
        <Text style={s.brand}>ProdDock · {ctx.client}{ctx.sample ? " · SAMPLE DATA" : ""}</Text>
        <Text style={s.eyebrow}>{r.kind === "weekly" ? "Weekly report" : "Daily report"} · {ctx.campaign}{r.revision > 1 ? ` · revision ${r.revision}` : ""}</Text>
        <Text style={s.title}>{r.title}</Text>
        <Text style={s.meta}>
          Period {formatLongDate(r.period_start, ctx.tz)}{r.kind === "weekly" ? ` – ${formatLongDate(end, ctx.tz)}` : ""} · figures as of {formatDateTime(r.cutoff_at, ctx.tz)} ({ctx.tz}) · published {formatDateTime(r.published_at, ctx.tz)}
        </Text>
        {r.revision_note ? <Text style={s.note}>Revision note: {r.revision_note}</Text> : null}
        <View style={s.grid}>
          {REPORT_METRICS.map((m) => (
            <View key={m.key} style={s.cell}>
              <Text style={s.cellLabel}>{m.label}</Text>
              <Text style={s.cellValue}>{typeof r.metrics[m.key] === "number" ? String(r.metrics[m.key]) : "0"}</Text>
            </View>
          ))}
        </View>
        <Text style={s.rates}>Approval rate: {rate("approval_rate")} · Response rate: {rate("response_rate")} · Positive response rate: {rate("positive_rate")}</Text>
        <Text style={[s.rates, { color: "#8f897c", fontSize: 8 }]}>Figures were captured when this version was published. Rates exclude out-of-office replies; no open or click tracking is used.</Text>
        {REPORT_SECTIONS.map((sec) => {
          const t = r.sections?.[sec.key];
          if (!t) return null;
          return (
            <View key={sec.key} wrap>
              <Text style={s.h}>{sec.label}</Text>
              <Text>{t}</Text>
            </View>
          );
        })}
        <View style={s.foot} fixed>
          <Text>{r.title}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}

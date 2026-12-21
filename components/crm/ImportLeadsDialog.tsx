"use client";

import { useState, useRef, useTransition, useMemo } from "react";
import { useRouter } from "next/navigation";
import { UploadCloud, FileSpreadsheet, CheckCircle2, AlertTriangle, Download, X } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { importLeads, type ImportSummary } from "@/app/actions/leads";
import { cn } from "@/lib/utils";

type Stage = { id: string; name: string };
type Person = { id: string; name: string | null; email: string };

const FIELDS: { key: string; label: string }[] = [
  { key: "", label: "— Ignore —" },
  { key: "institutionName", label: "Institution / School name *" },
  { key: "name", label: "Name (opportunity title)" },
  { key: "institutionType", label: "Institution type" },
  { key: "contactName", label: "Contact name" },
  { key: "designation", label: "Designation" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "mobile", label: "Mobile" },
  { key: "website", label: "Website" },
  { key: "city", label: "City" },
  { key: "area", label: "Area" },
  { key: "state", label: "State" },
  { key: "pincode", label: "Pincode" },
  { key: "country", label: "Country" },
  { key: "source", label: "Source" },
  { key: "expectedRevenue", label: "Expected revenue" },
  { key: "probability", label: "Probability %" },
  { key: "priority", label: "Priority" },
  { key: "stageName", label: "Stage (pipeline)" },
];

const FIELD_LABEL = new Map(FIELDS.map((f) => [f.key, f.label]));

// ordered substring matchers — longer / more specific first
const MATCHERS: [RegExp, string][] = [
  [/contact\s*(name|person)|^contact$|person\s*name|owner\s*name|point\s*of\s*contact|\bpoc\b|spoc/, "contactName"],
  [/opportunity|deal\s*name|opp\b|^title$|subject/, "name"],
  [/institution\s*type|institute\s*type|org\s*type|category|\btype\b|segment|sector/, "institutionType"],
  [/institut|school|college|univer|vidyalaya|academy|company|organi[sz]ation|\baccount\b|firm|client\s*name|customer\s*name|business\s*name|entity|\bparty\b|lead\s*name|school\s*name|\bname\b/, "institutionName"],
  [/designation|\brole\b|position|job\s*title/, "designation"],
  [/e-?mail|mail\s*id|email\s*address/, "email"],
  [/mobile|cell|whats\s*app|contact\s*number|contact\s*no|phone\s*2|alt(ernate)?\s*(phone|number)/, "mobile"],
  [/phone|tel|landline|^no\.?$|^number$/, "phone"],
  [/website|url|web\s*site|\bweb\b|domain/, "website"],
  [/pin\s*code|^pin$|zip|postal/, "pincode"],
  [/city|town|district/, "city"],
  [/area|locality|region|street|address/, "area"],
  [/state|province/, "state"],
  [/country|nation/, "country"],
  [/source|channel|lead\s*source|origin|referr/, "source"],
  [/expected\s*revenue|revenue|deal\s*value|\bamount\b|budget|\bvalue\b|price|contract\s*value|order\s*value/, "expectedRevenue"],
  [/probab|win\s*%|win\s*probab|likelihood/, "probability"],
  [/priority|importance|urgency/, "priority"],
  [/pipeline|\bstage\b|\bstatus\b|funnel/, "stageName"],
];

function normHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ");
}

function autoMap(header: string): string {
  const h = normHeader(header);
  if (!h) return "";
  for (const [re, field] of MATCHERS) if (re.test(h)) return field;
  return "";
}

// ---- content-based inference (so columns are detected even with vague/missing headers) ----
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WEBSITE_RE = /^(https?:\/\/|www\.)|\.(com|org|net|edu|io|co|in|ac|gov)\b/i;
const INSTITUTION_VALUE_RE =
  /school|college|univ|institut|academy|vidyalaya|\bvidya\b|public\s*school|convent|international|gurukul|polytechnic|kendriya|\bdav\b|\bdps\b|\bkv\b|higher\s*sec|sr\.?\s*sec|education|campus|classes|coaching|tuition|pre[\s-]?school/i;

type ColType = "email" | "phone" | "website" | "number" | "text" | "empty";

function sampleCol(rows: string[][], idx: number, n = 30): string[] {
  const out: string[] = [];
  for (const r of rows) {
    const v = (r[idx] ?? "").trim();
    if (v) out.push(v);
    if (out.length >= n) break;
  }
  return out;
}

// A phone-ish cell: no letters, >=7 digits, and either punctuation (+ ( ) ; -),
// several number groups, or a 10+ digit run. Handles "+91 9235569848; 05862 223107".
function looksPhone(v: string): boolean {
  if (/[a-z]/i.test(v)) return false;
  const digits = v.replace(/\D/g, "");
  if (digits.length < 7) return false;
  if (/[;+()]/.test(v)) return true;
  const groups = v.trim().match(/\d[\d\s\-]*\d/g) || [];
  if (groups.length > 1) return true;
  return digits.length >= 10;
}
// A revenue-ish cell: a plain number (optional currency / commas / decimals), not a phone.
function looksRevenue(v: string): boolean {
  if (/[a-z;+()]/i.test(v)) return false;
  if (!/^[₹$€]?\s?[\d,]+(\.\d+)?$/.test(v)) return false;
  return v.replace(/\D/g, "").length < 10;
}
function alphaRatio(v: string): number {
  const letters = (v.match(/[a-z]/gi) || []).length;
  return v.length ? letters / v.length : 0;
}

function inferType(vals: string[]): ColType {
  if (vals.length === 0) return "empty";
  const frac = (pred: (s: string) => boolean) => vals.filter(pred).length / vals.length;
  if (frac((v) => EMAIL_RE.test(v)) >= 0.6) return "email";
  if (frac((v) => !v.includes("@") && WEBSITE_RE.test(v)) >= 0.6) return "website";
  if (frac(looksPhone) >= 0.6) return "phone";
  if (frac(looksRevenue) >= 0.7) return "number";
  return "text";
}

// Build a full column→field mapping using headers first, then values to fill the gaps.
function autoMapAll(headers: string[], rows: string[][]): string[] {
  const mapping = headers.map(autoMap);
  const used = new Set(mapping.filter(Boolean));
  const types = headers.map((_, i) => inferType(sampleCol(rows, i)));
  const assign = (idx: number, field: string) => { mapping[idx] = field; used.add(field); };
  const firstFree = (type: ColType) => headers.findIndex((_, i) => !mapping[i] && types[i] === type);

  if (!used.has("email")) { const i = firstFree("email"); if (i >= 0) assign(i, "email"); }
  if (!used.has("website")) { const i = firstFree("website"); if (i >= 0) assign(i, "website"); }

  const phoneCols = headers.map((_, i) => i).filter((i) => !mapping[i] && types[i] === "phone");
  if (!used.has("phone") && phoneCols.length) assign(phoneCols.shift()!, "phone");
  if (!used.has("mobile") && phoneCols.length) assign(phoneCols.shift()!, "mobile");

  if (!used.has("expectedRevenue")) { const i = firstFree("number"); if (i >= 0) assign(i, "expectedRevenue"); }

  // The key ask: detect the school / institute name on its own.
  if (!used.has("institutionName")) {
    // Only columns whose values are actually word-like (mostly letters) can be a name.
    const candidates = headers
      .map((_, i) => i)
      .filter((i) => !mapping[i] && types[i] === "text")
      .filter((i) => {
        const vals = sampleCol(rows, i);
        const avgAlpha = vals.reduce((a, v) => a + alphaRatio(v), 0) / (vals.length || 1);
        return avgAlpha >= 0.4; // reject phone/number-dominated columns
      });
    let best = -1;
    let bestScore = -1;
    for (const i of candidates) {
      const vals = sampleCol(rows, i);
      if (!vals.length) continue;
      const instHits = vals.filter((v) => INSTITUTION_VALUE_RE.test(v)).length / vals.length;
      const multiWord = vals.filter((v) => v.includes(" ")).length / vals.length;
      const avgAlpha = vals.reduce((a, v) => a + alphaRatio(v), 0) / vals.length;
      const avgLen = vals.reduce((a, v) => a + v.length, 0) / vals.length;
      const posBonus = i === candidates[0] ? 0.2 : 0; // first word-like column likely the name
      const score = instHits * 2.5 + multiWord * 0.5 + avgAlpha * 0.8 + Math.min(avgLen / 28, 1) * 0.4 + posBonus;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best >= 0) assign(best, "institutionName");
  }

  return mapping;
}

function parseCSV(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === ",") { row.push(field); field = ""; i++; continue; }
    if (c === "\r") { i++; continue; }
    if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
    field += c; i++;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

const SAMPLE_CSV =
  "Opportunity,Institution,Type,Contact,Email,Phone,City,Stage,Expected Revenue,Priority,Source\n" +
  "LMS rollout,St. Xavier's School,School,Ritu Shah,ritu@xaviers.edu,9812345670,Mumbai,New,250000,High,Referral\n" +
  "Smart board deal,Fergusson College,College,A. Patil,patil@fergusson.ac.in,9800011122,Pune,Qualified,480000,Medium,Website\n";

export function ImportLeadsDialog({
  open,
  onOpenChange,
  stages,
  salespeople,
  canAssign = true,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  stages: Stage[];
  salespeople: Person[];
  canAssign?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [dataRows, setDataRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<string[]>([]); // index-aligned to headers
  const [dragOver, setDragOver] = useState(false);

  const [defaultStageId, setDefaultStageId] = useState("");
  const [defaultSalespersonId, setDefaultSalespersonId] = useState("");
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  const [result, setResult] = useState<ImportSummary | null>(null);

  const hasInstitution = mapping.includes("institutionName");
  const mappedCount = mapping.filter(Boolean).length;
  const stageMapped = mapping.includes("stageName");

  function reset() {
    setFileName(""); setHeaders([]); setDataRows([]); setMapping([]); setResult(null);
    setDragOver(false);
  }

  function handleClose(o: boolean) {
    if (!o) reset();
    onOpenChange(o);
  }

  function loadFile(file: File) {
    if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") {
      toast({ kind: "danger", title: "Please choose a .csv file" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "");
      const grid = parseCSV(text);
      if (grid.length < 2) {
        toast({ kind: "danger", title: "CSV looks empty", message: "Need a header row and at least one data row." });
        return;
      }
      const hdr = grid[0].map((h) => h.trim());
      const body = grid.slice(1);
      setFileName(file.name);
      setHeaders(hdr);
      setDataRows(body);
      setMapping(autoMapAll(hdr, body));
      setResult(null);
    };
    reader.readAsText(file);
  }

  function setColMap(idx: number, field: string) {
    setMapping((m) => {
      const next = [...m];
      // a field (except ignore) maps to only one column
      if (field) next.forEach((f, i) => { if (f === field && i !== idx) next[i] = ""; });
      next[idx] = field;
      return next;
    });
  }

  const preview = useMemo(() => dataRows.slice(0, 4), [dataRows]);

  function buildRows(): Record<string, string>[] {
    return dataRows
      .map((cells) => {
        const o: Record<string, string> = {};
        headers.forEach((_, idx) => {
          const f = mapping[idx];
          if (f) o[f] = (cells[idx] ?? "").trim();
        });
        return o;
      })
      .filter((o) => (o.institutionName || "").trim() !== "");
  }

  function doImport() {
    const rows = buildRows();
    if (rows.length === 0) {
      toast({ kind: "danger", title: "Nothing to import", message: "No rows have an institution name." });
      return;
    }
    start(async () => {
      const res = await importLeads({
        rows,
        defaultStageId: defaultStageId || undefined,
        defaultSalespersonId: defaultSalespersonId || undefined,
        skipDuplicates,
      });
      if (!res.ok) {
        toast({ kind: "danger", title: "Import failed", message: res.error });
        return;
      }
      setResult(res.data!);
      toast({ title: `Imported ${res.data!.created} lead(s)` });
      router.refresh();
    });
  }

  function downloadSample() {
    const blob = new Blob([SAMPLE_CSV], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "leads-sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const importableCount = useMemo(
    () => (headers.length ? buildRows().length : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dataRows, mapping, headers]
  );

  return (
    <Dialog
      open={open}
      onOpenChange={handleClose}
      title="Import leads from CSV"
      size="xl"
      footer={
        result ? (
          <button className="o-btn o-btn-primary" onClick={() => handleClose(false)}>Done</button>
        ) : headers.length > 0 ? (
          <>
            <button
              className="o-btn o-btn-primary"
              disabled={pending || !hasInstitution || importableCount === 0}
              onClick={doImport}
            >
              {pending ? "Importing…" : `Import ${importableCount} lead${importableCount === 1 ? "" : "s"}`}
            </button>
            <button className="o-btn o-btn-ghost" onClick={reset}>Choose another file</button>
          </>
        ) : (
          <button className="o-btn o-btn-ghost" onClick={() => handleClose(false)}>Cancel</button>
        )
      }
    >
      {/* RESULT */}
      {result ? (
        <div className="flex flex-col gap-4">
          <div className="o-card o-card-green flex items-center gap-3 p-4">
            <CheckCircle2 className="text-o-success" size={28} />
            <div>
              <div className="font-display text-lg font-extrabold text-gray-800">
                {result.created} lead{result.created === 1 ? "" : "s"} created
              </div>
              <div className="text-sm font-medium text-gray-600">
                {result.total} row{result.total === 1 ? "" : "s"} read · {result.skipped} skipped (duplicates) ·{" "}
                {result.errors.length} error{result.errors.length === 1 ? "" : "s"}
              </div>
            </div>
          </div>
          {result.errors.length > 0 && (
            <div className="o-card o-card-pink p-3">
              <div className="mb-1 flex items-center gap-1.5 text-md font-bold text-gray-800">
                <AlertTriangle size={15} className="text-o-danger" /> Rows that could not be imported
              </div>
              <ul className="max-h-40 overflow-auto text-sm text-gray-600">
                {result.errors.slice(0, 40).map((e, i) => (
                  <li key={i}>Row {e.row} ({e.institution}): {e.message}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-sm font-medium text-gray-500">
            New leads landed in their matched pipeline stages. Open the Pipeline or Leads list to see them.
          </p>
        </div>
      ) : headers.length === 0 ? (
        /* DROPZONE */
        <div className="flex flex-col gap-3">
          <div
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault(); setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) loadFile(f);
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-o-lg border-2 border-dashed px-6 py-12 text-center transition-colors",
              dragOver ? "border-brand bg-brand/5" : "border-gray-300 bg-gray-100 hover:border-brand hover:bg-brand/5"
            )}
          >
            <UploadCloud size={38} className="text-brand" />
            <div className="font-display text-lg font-extrabold text-gray-800">Drop your CSV here</div>
            <div className="text-sm font-medium text-gray-500">or click to browse — up to 2,000 rows</div>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) loadFile(f); e.target.value = ""; }}
            />
          </div>
          <button className="o-btn o-btn-ghost self-start" onClick={downloadSample}>
            <Download size={14} /> Download sample CSV
          </button>
          <p className="text-sm font-medium text-gray-500">
            The first row must be column headers. We auto-match columns like <b>Institution</b>, <b>Email</b>,
            <b> Phone</b>, <b>City</b> and <b>Stage</b> — you can adjust the mapping on the next step.
          </p>
        </div>
      ) : (
        /* MAPPING */
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-md font-semibold text-gray-700">
              <FileSpreadsheet size={18} className="text-brand" />
              {fileName}
              <span className="o-pill bg-brand/15 text-brand">{dataRows.length} rows</span>
            </div>
            <button className="o-btn o-btn-ghost py-1" onClick={reset}><X size={14} /> Remove</button>
          </div>

          {/* options */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="o-label">Default stage {stageMapped && <span className="text-gray-400">(when no match)</span>}</span>
              <select className="o-select" value={defaultStageId} onChange={(e) => setDefaultStageId(e.target.value)}>
                <option value="">First stage</option>
                {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            {canAssign && (
              <label className="flex flex-col gap-1">
                <span className="o-label">Assign to</span>
                <select className="o-select" value={defaultSalespersonId} onChange={(e) => setDefaultSalespersonId(e.target.value)}>
                  <option value="">Me</option>
                  {salespeople.map((u) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}
                </select>
              </label>
            )}
            <label className="flex cursor-pointer select-none flex-col gap-1">
              <span className="o-label">Duplicates</span>
              <span className="flex items-center gap-2 rounded-o border border-gray-300 bg-white px-3 py-2 text-base font-medium text-gray-700">
                <input type="checkbox" checked={skipDuplicates} onChange={(e) => setSkipDuplicates(e.target.checked)} />
                Skip existing (email / phone / name)
              </span>
            </label>
          </div>

          {/* mapping table */}
          <div className="o-card overflow-hidden p-0">
            <table className="w-full text-base">
              <thead>
                <tr className="bg-[#e9eefb] text-left text-xs uppercase tracking-wide text-gray-500">
                  <th className="px-3 py-2 font-display font-extrabold">CSV column</th>
                  <th className="px-3 py-2 font-display font-extrabold">Sample value</th>
                  <th className="px-3 py-2 font-display font-extrabold">Maps to field</th>
                </tr>
              </thead>
              <tbody>
                {headers.map((h, idx) => (
                  <tr key={idx} className="border-b border-[#e3eaf6] last:border-0">
                    <td className="px-3 py-2 font-semibold text-gray-800">{h || <span className="text-gray-400">(blank)</span>}</td>
                    <td className="px-3 py-2 text-gray-500">{(dataRows[0]?.[idx] ?? "").trim() || "—"}</td>
                    <td className="px-3 py-2">
                      <select
                        className={cn("o-select max-w-xs py-1.5", mapping[idx] ? "font-semibold text-gray-800" : "text-gray-400")}
                        value={mapping[idx]}
                        onChange={(e) => setColMap(idx, e.target.value)}
                      >
                        {FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!hasInstitution && (
            <div className="o-card o-card-yellow flex items-center gap-2 p-3 text-md font-semibold text-gray-800">
              <AlertTriangle size={16} className="text-o-warning" />
              Map one column to <b>Institution name</b> — it is required to create a lead.
            </div>
          )}

          <div className="text-sm font-medium text-gray-500">
            {importableCount} of {dataRows.length} rows ready · {mappedCount} column{mappedCount === 1 ? "" : "s"} mapped
            {stageMapped && " · leads will auto-sort into their Stage column"}
          </div>

          {/* preview */}
          {hasInstitution && preview.length > 0 && (
            <div>
              <div className="mb-1 text-sm font-bold text-gray-600">Preview</div>
              <div className="o-card overflow-auto p-0">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-100 text-left text-gray-500">
                      {mapping.map((f, i) => f ? <th key={i} className="px-2 py-1.5 font-semibold">{FIELD_LABEL.get(f)}</th> : null)}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.map((cells, ri) => (
                      <tr key={ri} className="border-t border-gray-100">
                        {mapping.map((f, ci) => f ? <td key={ci} className="px-2 py-1.5 text-gray-700">{(cells[ci] ?? "").trim() || "—"}</td> : null)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

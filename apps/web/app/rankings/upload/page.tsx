"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Papa from "papaparse";
import * as XLSX from "xlsx";
import {
  applyMapping,
  detectMapping,
  EMPTY_MAPPING,
  parsePastedTable,
  parsePlainList,
  type DetectedSource,
  type Mapping,
  type ParsedRanking,
  type RawRow,
} from "@/lib/rankingImport";

const SOURCE_NOTE: Record<DetectedSource, string> = {
  FantasyPros: "Looks like a FantasyPros export. Columns are filled in for you.",
  Footballguys: "Looks like a Footballguys export. Columns are filled in for you.",
  list: "Read as a list in rank order, one player per line.",
  other: "Columns are filled in from the headers. Check them below.",
};

export default function RankingsUploadPage() {
  const router = useRouter();

  const [sourceName, setSourceName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<RawRow[]>([]);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState("");
  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [mapping, setMapping] = useState<Mapping>(EMPTY_MAPPING);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<{ total: number; matched: number; unmatched: number } | null>(null);
  const [mode, setMode] = useState<"file" | "paste">("file");
  const [pasted, setPasted] = useState("");
  const [listRows, setListRows] = useState<ParsedRanking[] | null>(null);
  const [detected, setDetected] = useState<DetectedSource | null>(null);
  const [showColumns, setShowColumns] = useState(false);

  function loadTable(h: string[], r: RawRow[]) {
    setHeaders(h);
    setRows(r);
    setListRows(null);
    const d = detectMapping(h, r);
    setMapping(d.mapping);
    setDetected(d.source);
    setShowColumns(!d.mapping.nameCol);
    if (!sourceName && d.source !== "other") setSourceName(`${d.source} rankings`);
  }

  function handlePaste(text: string) {
    setPasted(text);
    setResult(null);
    setError(null);
    if (!text.trim()) {
      setHeaders([]);
      setRows([]);
      setListRows(null);
      setDetected(null);
      return;
    }
    const table = parsePastedTable(text);
    if (table) {
      setSheetNames([]);
      setWorkbook(null);
      loadTable(table.headers, table.rows);
      return;
    }
    const list = parsePlainList(text);
    setHeaders([]);
    setRows([]);
    setListRows(list);
    setDetected("list");
    if (!list.length) setError("Couldn't find any players in that text.");
  }

  function loadRowsFromSheet(wb: XLSX.WorkBook, sheetName: string) {
    const sheet = wb.Sheets[sheetName];
    const json = XLSX.utils.sheet_to_json<RawRow>(sheet, { defval: "" });
    if (json.length === 0) {
      setError("That sheet doesn't look like it has any rows.");
      return;
    }
    loadTable(
      Object.keys(json[0]),
      json.map((r) => {
        const stringified: RawRow = {};
        for (const key of Object.keys(r)) stringified[key] = String(r[key] ?? "");
        return stringified;
      })
    );
    setError(null);
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setError(null);
    setResult(null);
    setMapping(EMPTY_MAPPING);

    if (!sourceName) {
      setSourceName(file.name.replace(/\.(csv|xlsx|xls)$/i, ""));
    }

    if (file.name.toLowerCase().endsWith(".csv")) {
      const text = await file.text();
      const parsed = Papa.parse<RawRow>(text, { header: true, skipEmptyLines: true });
      if (!parsed.data || parsed.data.length === 0) {
        setError("Couldn't find any rows in that CSV.");
        return;
      }
      setSheetNames([]);
      setWorkbook(null);
      loadTable(parsed.meta.fields ?? [], parsed.data);
    } else {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: "array" });
      setWorkbook(wb);
      setSheetNames(wb.SheetNames);
      const firstSheet = wb.SheetNames[0];
      setSelectedSheet(firstSheet);
      loadRowsFromSheet(wb, firstSheet);
    }
  }

  function handleSheetChange(sheetName: string) {
    setSelectedSheet(sheetName);
    if (workbook) loadRowsFromSheet(workbook, sheetName);
  }

  function buildParsedRows(): ParsedRanking[] {
    if (listRows) return listRows;
    return applyMapping(rows, mapping);
  }

  const allParsed = listRows ?? (mapping.nameCol ? buildParsedRows() : []);
  const preview = allParsed.slice(0, 8);

  async function handleSubmit() {
    if (!sourceName.trim()) {
      setError("Give this ranking source a name first.");
      return;
    }
    if (!listRows && !mapping.nameCol) {
      setError("You need to map at least the player name column.");
      return;
    }

    setUploading(true);
    setError(null);
    setResult(null);

    try {
      const parsedRows = buildParsedRows();
      const res = await fetch("/api/rankings/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: sourceName.trim(), rows: parsedRows }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed.");

      setResult({ total: data.total, matched: data.matched, unmatched: data.unmatched });
      router.refresh();
    } catch (err: any) {
      setError(err.message ?? "Something went wrong.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <button
        onClick={() => router.push("/rankings")}
        className="text-sm text-fg-subtle hover:underline"
      >
        &larr; Back to rankings
      </button>

      <h1 className="mb-1 mt-3 text-xl font-semibold">Import rankings</h1>
      <p className="mb-4 text-sm text-fg-muted">
        Bring your own board from FantasyPros, Footballguys or anywhere else: upload the file you exported, or copy the rankings table and
        paste it. FantasyPros and Footballguys layouts are recognized automatically. Then pick it as the ranking source on Draft plan, Mock
        draft or Draft day.
      </p>
      <details className="mb-6 rounded-lg border border-white/10 bg-white/5 p-3 text-sm text-fg-muted">
        <summary className="cursor-pointer font-medium text-fg">How to get your rankings out of FantasyPros or Footballguys</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            <b>FantasyPros:</b> open your cheat sheet (or Rankings, or ADP) for your scoring, then use the download / export button to save a
            CSV. Upload it below. No download button on your plan? Select the rankings table on the page, copy it, and paste it below.
          </li>
          <li>
            <b>Footballguys:</b> open your rankings (or Draft Dominator cheat sheet) and export or print to CSV/Excel, or select the rankings
            table and copy it. Upload or paste below.
          </li>
          <li>Anything else works too: a spreadsheet, or a plain list with one player per line in your order.</li>
        </ol>
        <p className="mt-2 text-xs text-fg-subtle">
          Your rankings stay in your account and only you can see them. We don&apos;t copy or share anyone&apos;s paid rankings.
        </p>
      </details>

      <div className="mb-6">
        <label className="mb-1 block text-sm text-fg-muted">
          Name this ranking source
        </label>
        <input
          type="text"
          value={sourceName}
          onChange={(e) => setSourceName(e.target.value)}
          placeholder="e.g. FantasyPros half-PPR, August"
          className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm outline-none focus:border-white/30"
        />
      </div>

      <div className="mb-3 inline-flex rounded-lg border border-white/10 p-0.5 text-sm">
        {(["file", "paste"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`rounded-md px-3 py-1.5 ${mode === m ? "bg-white/10 text-fg" : "text-fg-subtle hover:text-fg"}`}
          >
            {m === "file" ? "Upload a file" : "Paste"}
          </button>
        ))}
      </div>

      {mode === "file" ? (
        <div className="mb-6">
          <label className="mb-1 block text-sm text-fg-muted">File (CSV or Excel)</label>
          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={handleFile}
            className="block w-full text-sm text-fg-muted"
          />
        </div>
      ) : (
        <div className="mb-6">
          <label className="mb-1 block text-sm text-fg-muted">Paste the rankings table, or a list with one player per line</label>
          <textarea
            value={pasted}
            onChange={(e) => handlePaste(e.target.value)}
            rows={8}
            placeholder={"RK\tPLAYER NAME\tTEAM\tPOS\n1\tJa'Marr Chase\tCIN\tWR1\n...\n\nor\n\n1. Ja'Marr Chase, WR, CIN\n2. Bijan Robinson, RB, ATL"}
            className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs outline-none focus:border-white/30"
          />
        </div>
      )}

      {detected && (
        <p className="mb-4 rounded-md bg-accent-500/10 px-3 py-2 text-sm text-accent-300">
          {SOURCE_NOTE[detected]} {allParsed.length > 0 && `${allParsed.length} players found.`}
        </p>
      )}

      {sheetNames.length > 1 && (
        <div className="mb-6">
          <label className="mb-1 block text-sm text-fg-muted">Sheet</label>
          <select
            value={selectedSheet}
            onChange={(e) => handleSheetChange(e.target.value)}
            className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm outline-none"
          >
            {sheetNames.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-fg-subtle">
            Only sheets with one row per player work here — a sheet laid out
            as side-by-side tables per position won't parse correctly.
          </p>
        </div>
      )}

      {headers.length > 0 && !showColumns && (
        <button type="button" onClick={() => setShowColumns(true)} className="mb-6 text-sm text-accent-300 hover:underline">
          Adjust columns
        </button>
      )}

      {headers.length > 0 && showColumns && (
        <div className="mb-6 space-y-4 rounded-lg border border-white/10 bg-white/5 p-4">
          <h2 className="text-sm font-medium uppercase tracking-wide text-fg-subtle">
            Map your columns
          </h2>

          <ColumnSelect label="Player name" headers={headers} value={mapping.nameCol}
            onChange={(v) => setMapping((m) => ({ ...m, nameCol: v }))} />
          <label className="flex items-center gap-2 text-sm text-fg-muted">
            <input type="checkbox" checked={mapping.nameCombined}
              onChange={(e) => setMapping((m) => ({ ...m, nameCombined: e.target.checked }))} />
            This column also has team, position or bye jammed in, like "Jahmyr Gibbs&nbsp;&nbsp;DET (6)" or "Christian McCaffrey (SF - RB)"
          </label>

          <ColumnSelect label="Position" headers={headers} value={mapping.positionCol}
            onChange={(v) => setMapping((m) => ({ ...m, positionCol: v }))} />
          <label className="flex items-center gap-2 text-sm text-fg-muted">
            <input type="checkbox" checked={mapping.positionCombined}
              onChange={(e) => setMapping((m) => ({ ...m, positionCombined: e.target.checked }))} />
            This column has a rank number stuck on the end, like "RB1"
          </label>

          {!mapping.nameCombined && (
            <>
              <ColumnSelect label="Team (optional)" headers={headers} value={mapping.teamCol} allowNone
                onChange={(v) => setMapping((m) => ({ ...m, teamCol: v }))} />
              <ColumnSelect label="Bye week (optional)" headers={headers} value={mapping.byeCol} allowNone
                onChange={(v) => setMapping((m) => ({ ...m, byeCol: v }))} />
            </>
          )}

          <ColumnSelect label="Rank (none = use the row order)" headers={headers} value={mapping.rankCol} allowNone
            onChange={(v) => setMapping((m) => ({ ...m, rankCol: v }))} />
          <ColumnSelect label="ADP (optional, if different from rank)" headers={headers} value={mapping.adpCol} allowNone
            onChange={(v) => setMapping((m) => ({ ...m, adpCol: v }))} />
        </div>
      )}

      {preview.length > 0 && (
        <div className="mb-6">
          <h2 className="mb-2 text-sm font-medium uppercase tracking-wide text-fg-subtle">
            Preview
          </h2>
          <div className="overflow-x-auto rounded-lg border border-white/10">
            <table className="w-full text-left text-sm">
              <thead className="bg-white/5">
                <tr>
                  <th className="px-3 py-2">Rank</th>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Pos</th>
                  <th className="px-3 py-2">Team</th>
                  <th className="px-3 py-2">Bye</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((r, i) => (
                  <tr key={i} className="border-t border-white/10">
                    <td className="px-3 py-2">{r.rank ?? "—"}</td>
                    <td className="px-3 py-2">{r.playerNameClean}</td>
                    <td className="px-3 py-2">{r.position ?? "—"}</td>
                    <td className="px-3 py-2">{r.team ?? "—"}</td>
                    <td className="px-3 py-2">{r.byeWeek ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {error && <p className="mb-4 text-sm text-bad-400">{error}</p>}

      {result && (
        <div className="mb-4 rounded-lg border border-good-500/30 bg-good-500/10 p-4 text-sm">
          <p className="font-medium text-good-400">Imported successfully.</p>
          <p className="text-fg-muted">
            {result.matched} of {result.total} players matched to Sleeper's
            database automatically.
            {result.unmatched > 0 &&
              ` ${result.unmatched} didn't match — usually a spelling difference or a very deep bench player. They're still saved, just without a Sleeper ID linked yet.`}
          </p>
        </div>
      )}

      <button
        onClick={handleSubmit}
        disabled={uploading || allParsed.length === 0}
        className="rounded-md bg-accent-500 px-4 py-2 text-sm font-medium text-black hover:bg-accent-400 disabled:opacity-50"
      >
        {uploading ? "Uploading and matching players..." : "Save ranking source"}
      </button>
    </main>
  );
}

function ColumnSelect({
  label,
  headers,
  value,
  onChange,
  allowNone,
}: {
  label: string;
  headers: string[];
  value: string;
  onChange: (v: string) => void;
  allowNone?: boolean;
}) {
  return (
    <div>
      <label className="mb-1 block text-sm text-fg-muted">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm outline-none"
      >
        {allowNone && <option value="">— none —</option>}
        {!allowNone && <option value="">Select a column...</option>}
        {headers.map((h) => (
          <option key={h} value={h}>{h}</option>
        ))}
      </select>
    </div>
  );
}

import * as fs from "node:fs";
import * as crypto from "node:crypto";
import * as zlib from "node:zlib";
import type { BuiltinLexiconPack } from "../lexiconPlugins/manifest";
import type { LexiconCandidate, LexiconProvider, LexiconQuery } from "../lexiconPlugins/registry";

type TarFile = { data: Buffer };
/** Minimal safe reader for GitHub's tar.gz source archives. No extraction to disk, no symlink following. */
export function readTarGz(gz: Buffer, wanted?: (relativePath: string) => boolean): Map<string, TarFile> {
  const tar = zlib.gunzipSync(gz); const files = new Map<string, TarFile>();
  const text = (start: number, length: number) => tar.subarray(start, start + length).toString("utf8").replace(/\0.*$/, "").trim();
  let at = 0; let paxPath: string | undefined;
  while (at + 512 <= tar.length) {
    const h = tar.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const size = parseInt(text(at + 124, 12) || "0", 8); if (!Number.isSafeInteger(size) || size < 0 || at + 512 + size > tar.length) throw new Error("invalid tar entry size");
    const type = String.fromCharCode(h[156] ?? 48); const dataAt = at + 512; const next = dataAt + Math.ceil(size / 512) * 512;
    if (type === "x") { // PAX extended path for non-ASCII filenames
      const pax = tar.subarray(dataAt, dataAt + size).toString("utf8"); for (const row of pax.split("\n")) { const eq = row.indexOf(" "); if (eq > 0 && row.slice(eq + 1).startsWith("path=")) paxPath = row.slice(eq + 6); }
    } else if (type === "0" || type === "7") {
      const rawName = paxPath ?? `${text(at, 100)}${text(at + 345, 155) ? "/" + text(at + 345, 155) : ""}`; paxPath = undefined;
      const relative = rawName.split("/").slice(1).join("/");
      if (relative && !relative.split("/").includes("..") && !relative.startsWith("/") && (!wanted || wanted(relative))) files.set(relative, { data: Buffer.from(tar.subarray(dataAt, dataAt + size)) });
    } else paxPath = undefined;
    at = next;
  }
  return files;
}

export function verifyPluginArchive(archivePath: string, manifest: Pick<BuiltinLexiconPack, "archiveBytes" | "archiveSha256">): Buffer {
  const bytes = fs.readFileSync(archivePath);
  if (bytes.length !== manifest.archiveBytes) throw new Error(`archive size mismatch: ${bytes.length} != ${manifest.archiveBytes}`);
  const hash = crypto.createHash("sha256").update(bytes).digest("hex");
  if (hash !== manifest.archiveSha256.toLowerCase()) throw new Error("archive SHA256 mismatch");
  return bytes;
}

export type RimeIceEntry = { text: string; code: string; syllables: string[]; weight: number };
/** Read only the plain-text subset of Rime dictionary tables. Never evaluates YAML anchors or Lua. */
export function parseRimeIceTable(source: string): { entries: RimeIceEntry[]; skipped: number } {
  const entries: RimeIceEntry[] = []; let skipped = 0; let body = false;
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line.startsWith("#")) continue;
    if (!body) { if (line === "...") body = true; continue; }
    if (line === "..." || line.includes("\t") === false) { skipped++; continue; }
    const cols = raw.split("\t"); const text = cols[0]?.trim() ?? ""; const code = cols[1]?.trim().toLowerCase() ?? "";
    if (!text || /[\u0000-\u001f]/.test(text) || !code || /[^a-z' ]/.test(code)) { skipped++; continue; }
    const syllables = code.split(/\s+/).filter(Boolean); const weight = cols[2] !== undefined && Number.isFinite(Number(cols[2])) ? Math.max(0, Number(cols[2])) : 0;
    entries.push({ text, code: syllables.join(""), syllables, weight });
  }
  return { entries, skipped };
}

export type RimeIceState = "disabled" | "not-loaded" | "loading" | "ready" | "failed";
/**
 * Optional rime-ice provider. Nothing is read from disk in the constructor.
 * Byte/hash verification and decompression happen on the first query, which
 * the registry only issues after explicit global opt-in.
 */
export class RimeIceLexiconProvider implements LexiconProvider {
  readonly id: string;
  private index: Map<string, LexiconCandidate[]> | null = null;
  private loading: Promise<void> | null = null;
  private state: RimeIceState = "not-loaded";
  private error: string | null = null;
  private loadedTables: string[] = [];
  constructor(private readonly manifest: BuiltinLexiconPack, private readonly archivePath: string, private readonly tables?: readonly string[]) { this.id = manifest.id; }
  status(): { state: RimeIceState; error: string | null; tables: string[] } { return { state: this.state, error: this.error, tables: [...this.loadedTables] }; }
  private ensureIndex(data: Buffer): void {
    if (this.index) return;
    const main = "rime_ice.dict.yaml";
    const wanted = (p: string) => /^(rime_ice\.dict\.yaml|cn_dicts\/[0-9a-z_]+\.dict\.yaml)$/.test(p);
    const files = readTarGz(data, wanted);
    const wantedTables = new Set<string>(this.tables ?? []);
    if (!this.tables) {
      const header = files.get(main)?.data.toString("utf8") ?? "";
      let inImports = false;
      for (const line of header.split(/\r?\n/)) {
        if (/^import_tables:\s*$/.test(line)) { inImports = true; continue; }
        if (!inImports) continue;
        const trimmed = line.trim();
        if (trimmed.startsWith("-")) { const name = /^-\s*([a-z0-9_/]+)/.exec(trimmed)?.[1]; if (name) wantedTables.add(`${name}.dict.yaml`); }
        else if (trimmed === "..." || (trimmed && !trimmed.startsWith("#") && !line.startsWith(" "))) break;
      }
    }
    if (wantedTables.size === 0) throw new Error("rime-ice: no plain dictionary tables selected");
    const index = new Map<string, LexiconCandidate[]>(); let rows = 0;
    for (const table of wantedTables) {
      const file = files.get(table); if (!file) throw new Error(`rime-ice: missing table ${table}`);
      const parsed = parseRimeIceTable(file.data.toString("utf8")); this.loadedTables.push(table);
      for (const e of parsed.entries) {
        const list = index.get(e.code) ?? []; if (list.some((x) => x.text === e.text)) continue;
        list.push({ text: e.text, source: this.id, weight: e.weight, pinyin: e.syllables }); index.set(e.code, list); rows++;
      }
    }
    for (const list of index.values()) list.sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
    this.index = index; this.state = "ready";
    void rows;
  }
  async query(input: LexiconQuery): Promise<readonly LexiconCandidate[]> {
    if (!input.rawLatin.trim()) return [];
    if (!this.index) {
      this.state = "loading";
      if (!this.loading) this.loading = Promise.resolve().then(() => { const bytes = verifyPluginArchive(this.archivePath, this.manifest); this.ensureIndex(bytes); }).catch((e) => { this.state = "failed"; this.error = e instanceof Error ? e.message : String(e); throw e; });
      try { await this.loading; } finally { this.loading = null; }
    }
    const key = input.rawLatin.trim().toLowerCase().replace(/[ü]/g, "v").replace(/['\s]/g, "");
    return (this.index!.get(key) ?? []).slice(0, input.limit ?? 30);
  }
  dispose(): void { this.index = null; this.loading = null; this.loadedTables = []; this.state = "disabled"; }
}

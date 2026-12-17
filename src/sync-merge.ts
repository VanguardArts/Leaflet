// Leaflet — merging one library across devices, without a server.
//
// Every device keeps a document with one record per item. A record holds the
// item's fields (f), each with the time it last changed, and where the item
// sits (p). Merging takes the newest of each, so devices reach the same result
// in whatever order they see each other's documents, and editing a note on one
// device while tagging or moving the bookmark on another keeps every change.
// Each highlight counts as a field of its own. When two devices change the
// same field, the later edit wins.

import { reviveNode } from "./formats";
import type { Library, Node, TrashEntry } from "./model";

type Fields = Record<string, unknown>;

export interface SyncRecord {
  /** [time, fields, times of the fields that changed at another moment?] */
  f: [number, Fields, Record<string, number>?];
  /** [time, parent id ("" = root), order, deletedAt?, parent before deletion?] */
  p: [number, string, number, number?, (string | null)?];
  /** Time it was deleted for good. It is gone if nothing is newer. */
  x?: number;
}

export interface SyncDoc {
  format: "leaflet-sync";
  version: 1;
  records: Record<string, SyncRecord>;
}

const TRASH = "#trash";
const SEARCHES = "#searches";
/** Prefix of fields that hold one highlight. */
const HL = "highlight:";

export const emptyDoc = (): SyncDoc => ({ format: "leaflet-sync", version: 1, records: {} });

export function parseDoc(text: string): SyncDoc | null {
  try {
    const d = JSON.parse(text);
    if (d?.format !== "leaflet-sync" || d.version !== 1 || !d.records || typeof d.records !== "object") return null;
    const records: Record<string, SyncRecord> = Object.create(null);
    for (const [id, r] of Object.entries<any>(d.records)) {
      const times = (v: any) => v === undefined || (v && typeof v === "object" && Object.values(v).every(Number.isFinite));
      const part = (v: any) => Array.isArray(v) && Number.isFinite(v[0]) && v[1] && typeof v[1] === "object" && times(v[2]);
      const place = (v: any) => Array.isArray(v) && Number.isFinite(v[0]) && typeof v[1] === "string" && Number.isFinite(v[2]);
      if (r && part(r.f) && place(r.p) && (r.x === undefined || Number.isFinite(r.x))) records[id] = r;
    }
    return { format: "leaflet-sync", version: 1, records };
  } catch {
    return null;
  }
}

/** JSON with sorted keys, to compare values regardless of key order. */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x,
  );
}

const lastEdit = (r: SyncRecord): number => Math.max(r.f[0], r.p[0], ...Object.values(r.f[2] ?? {}));
const alive = (r: SyncRecord): boolean => r.x === undefined || lastEdit(r) > r.x;

type Register = SyncRecord["f"];

/**
 * Build a field register from the value and time of each field. Fields that
 * are absent everywhere count as last changed at `base`.
 */
function register(base: number, names: Iterable<string>, pick: (name: string) => [number, unknown]): Register {
  const fields: Fields = {};
  const times: Record<string, number> = {};
  for (const name of names) {
    const [time, value] = pick(name);
    if (value !== undefined) fields[name] = value;
    if (time !== base) times[name] = time;
  }
  return Object.keys(times).length ? [base, fields, times] : [base, fields];
}

const read = (r: Register, name: string): [number, unknown] => [r[2]?.[name] ?? r[0], Object.hasOwn(r[1], name) ? r[1][name] : undefined];
const names = (...rs: Register[]): Set<string> => new Set(rs.flatMap((r) => [...Object.keys(r[1]), ...Object.keys(r[2] ?? {})]));

function mergeFields(a: Register, b: Register): Register {
  if (a === b) return a;
  return register(Math.max(a[0], b[0]), names(a, b), (name) => {
    const [x, y] = [read(a, name), read(b, name)];
    if (x[0] !== y[0]) return x[0] > y[0] ? x : y;
    return (stable(x[1]) ?? "") >= (stable(y[1]) ?? "") ? x : y; // same instant: any fixed rule will do
  });
}

/** Record the fields that differ from the old register as changed now. */
function updateFields(old: Register, fields: Fields, now: number): Register {
  let changed = false;
  const next = register(old[0], new Set([...names(old), ...Object.keys(fields)]), (name) => {
    const was = read(old, name);
    if (stable(was[1]) === stable(fields[name])) return was;
    changed = true;
    return [now, fields[name]];
  });
  return changed ? next : old;
}

function newest(doc: SyncDoc): number {
  let t = 0;
  for (const r of Object.values(doc.records)) t = Math.max(t, lastEdit(r), r.x ?? 0);
  return t;
}

/** Indexes of a longest increasing run, so a move re-numbers few siblings. */
function increasing(values: (number | null)[]): Set<number> {
  const tails: number[] = [];
  const prev: number[] = [];
  values.forEach((v, i) => {
    if (v === null) return;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]]! < v) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep.add(i);
  return keep;
}

/** Give siblings ascending numbers, changing as few existing ones as possible. */
function orders(old: (number | null)[]): number[] {
  const keep = increasing(old);
  const out: number[] = new Array(old.length);
  let i = 0;
  let before: number | null = null;
  while (i < old.length) {
    if (keep.has(i)) {
      before = out[i] = old[i]!;
      i++;
      continue;
    }
    let j = i;
    while (j < old.length && !keep.has(j)) j++;
    const after = j < old.length ? old[j]! : null;
    const count = j - i;
    const from: number = before ?? (after === null ? 0 : after - count - 1);
    const step = after === null ? 1 : (after - from) / (count + 1);
    if (step < 1e-7) return old.map((_, k) => k + 1); // out of room: renumber
    for (let k = 0; k < count; k++) out[i + k] = from + step * (k + 1);
    before = out[j - 1];
    i = j;
  }
  return out;
}

interface Placed {
  fields: Fields;
  parent: string;
  index: number;
  deletedAt?: number;
  from?: string | null;
}

function flatten(lib: Library): Map<string, Placed> {
  const out = new Map<string, Placed>();
  const visit = (n: Node, parent: string, index: number, trash?: TrashEntry) => {
    const fields: Fields = {};
    for (const [k, v] of Object.entries(n)) {
      if (k !== "id" && k !== "children" && k !== "highlights" && v !== undefined) fields[k] = v;
    }
    for (const { id, ...rest } of n.highlights ?? []) fields[HL + id] = rest;
    out.set(n.id, { fields, parent, index, ...(trash ? { deletedAt: trash.deletedAt, from: trash.parentId } : {}) });
    n.children.forEach((c, i) => visit(c, n.id, i));
  };
  lib.forest.forEach((n, i) => visit(n, "", i));
  lib.trash.forEach((t, i) => visit(t.node, TRASH, i, t));
  (lib.searches ?? []).forEach((s, index) => out.set(s.id, { fields: { type: "search", title: s.name, url: s.query }, parent: SEARCHES, index }));
  return out;
}

/**
 * Record what changed in the library since `doc`. Returns a new document, or
 * `doc` itself when nothing did.
 */
export function capture(doc: SyncDoc, lib: Library, clock = Date.now()): SyncDoc {
  const now = Math.max(clock, newest(doc) + 1);
  const records = { ...doc.records };
  const items = flatten(lib);
  let changed = false;

  const siblings = new Map<string, string[]>();
  for (const [id, it] of items) {
    const list = siblings.get(it.parent) ?? [];
    list[it.index] = id;
    siblings.set(it.parent, list);
  }
  const order = new Map<string, number>();
  for (const [parent, ids] of siblings) {
    const old = ids.map((id) => {
      const r = doc.records[id];
      return r && alive(r) && r.p[1] === parent ? r.p[2] : null;
    });
    orders(old).forEach((o, i) => order.set(ids[i], o));
  }

  for (const [id, it] of items) {
    const old = doc.records[id];
    const back = old && !alive(old); // deleted before, restored now
    const place: SyncRecord["p"] = [now, it.parent, order.get(id)!];
    if (it.deletedAt !== undefined) place.push(it.deletedAt, it.from ?? null);
    const next: SyncRecord = {
      f: old && !back ? updateFields(old.f, it.fields, now) : [now, it.fields],
      p: old && !back && stable(old.p.slice(1)) === stable(place.slice(1)) ? old.p : place,
    };
    if (old?.x !== undefined) next.x = old.x;
    if (old && next.f === old.f && next.p === old.p) continue;
    records[id] = next;
    changed = true;
  }
  for (const [id, r] of Object.entries(doc.records)) {
    if (items.has(id) || !alive(r)) continue;
    // Only the fact that it is gone matters now.
    records[id] = { f: [lastEdit(r), {}], p: [r.p[0], "", 0], x: now };
    changed = true;
  }
  return changed ? { ...doc, records } : doc;
}

function later<T extends [number, ...unknown[]]>(a: T, b: T): T {
  if (a[0] !== b[0]) return a[0] > b[0] ? a : b;
  return stable(a) >= stable(b) ? a : b; // same instant: any fixed rule will do
}

export function merge(a: SyncDoc, b: SyncDoc): SyncDoc {
  const records = { ...a.records };
  for (const [id, r] of Object.entries(b.records)) {
    const mine = records[id];
    if (!mine) {
      records[id] = r;
      continue;
    }
    const x = Math.max(mine.x ?? 0, r.x ?? 0);
    records[id] = { f: mergeFields(mine.f, r.f), p: later(mine.p, r.p), ...(x ? { x } : {}) };
  }
  return { ...a, records };
}

/** Build the library a document describes. */
export function materialize(doc: SyncDoc): Library {
  const nodes = new Map<string, Node>();
  const searches: { id: string; name: string; query: string; order: number }[] = [];
  for (const [id, r] of Object.entries(doc.records)) {
    if (!alive(r)) continue;
    const fields: any = {};
    const highlights: any[] = [];
    for (const [name, value] of Object.entries(r.f[1])) {
      if (name.startsWith(HL)) highlights.push({ ...(value as object), id: name.slice(HL.length) });
      else fields[name] = value;
    }
    if (highlights.length) fields.highlights = highlights.sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
    if (fields.type === "search") {
      searches.push({ id, name: String(fields.title ?? ""), query: String(fields.url ?? ""), order: r.p[2] });
      continue;
    }
    const node = reviveNode({ ...fields, id, children: [] });
    if (node) nodes.set(id, node);
  }

  // A parent that is gone, is not a folder, or leads back to the item itself
  // (two devices moved folders into each other) sends the item to the top level.
  const parentOf = new Map<string, string>();
  for (const id of [...nodes.keys()].sort()) {
    const parent = doc.records[id].p[1];
    if (parent === TRASH) {
      parentOf.set(id, TRASH);
      continue;
    }
    let ok = parent !== "" && nodes.get(parent)?.type === "folder";
    for (let up: string | undefined = parent, hops = 0; ok && up && up !== TRASH; up = parentOf.get(up)) {
      if (up === id || ++hops > nodes.size) ok = false;
    }
    parentOf.set(id, ok ? parent : "");
  }

  const sorted = [...nodes.keys()].sort((a, b) => doc.records[a].p[2] - doc.records[b].p[2] || (a < b ? -1 : 1));
  const lib: Library = { forest: [], trash: [] };
  for (const id of sorted) {
    const node = nodes.get(id)!;
    const parent = parentOf.get(id)!;
    if (parent === TRASH) {
      const [, , , deletedAt, from] = doc.records[id].p;
      lib.trash.push({ node, parentId: from ?? null, deletedAt: deletedAt ?? 0 });
    } else if (parent) nodes.get(parent)!.children.push(node);
    else lib.forest.push(node);
  }
  if (searches.length) {
    lib.searches = searches.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1)).map(({ id, name, query }) => ({ id, name, query }));
  }
  return lib;
}

/** True when both libraries hold the same items in the same places. */
export function sameLibrary(a: Library, b: Library): boolean {
  const strip = (l: Library) => stable({ forest: l.forest, trash: l.trash, searches: l.searches ?? [] });
  return strip(a) === strip(b);
}

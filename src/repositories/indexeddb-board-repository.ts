import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { BoardDocument, BoardSummary } from "@/core/board/types";
import type { BoardRepository } from "./board-repository";
import { normalizePersistenceError } from "@/features/persistence/persistence-errors";
import { loadBoardDocument } from "@/features/persistence/load-board-document";
import { NO_STATE_ID } from "@/features/persistence/stored-board-stamp";

interface DraftspaceDb extends DBSchema {
  boards: { key: string; value: unknown; indexes: { "by-updated": string } };
}

const database = () => {
  if (typeof indexedDB === "undefined") throw normalizePersistenceError(new DOMException("IndexedDB is unavailable", "SecurityError"), "read");
  return openDB<DraftspaceDb>("draftspace", 1, {
    upgrade(db) {
      const store = db.createObjectStore("boards", { keyPath: "id" });
      store.createIndex("by-updated", "updatedAt");
    },
  });
};

async function withDatabase<T>(operation: "read" | "write", run: (db: IDBPDatabase<DraftspaceDb>) => Promise<T>): Promise<T> {
  let db: IDBPDatabase<DraftspaceDb> | null = null;
  try { db = await database(); return await run(db); }
  catch (error) { throw normalizePersistenceError(error, operation); }
  finally { db?.close(); }
}

const field = (raw: unknown, key: string): string | null => {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" ? value : null;
};

export class IndexedDbBoardRepository implements BoardRepository {
  /**
   * Summaries of records that already parsed, keyed by board id and held with the stateId they
   * were read at. Every mutation replaces a board's stateId, so a record still carrying the same
   * one is the document already validated, and list() - which runs on every tab focus - only pays
   * the full schema parse for boards that changed. Records from before stateId existed all share
   * NO_STATE_ID, which identifies nothing, so they are parsed every time.
   */
  private readonly summaries = new Map<string, { stateId: string; summary: BoardSummary }>();

  async create(board: BoardDocument) { await withDatabase("write", async (db) => { await db.add("boards", board); }); }
  async update(board: BoardDocument) { await withDatabase("write", async (db) => { await db.put("boards", board); }); }
  async delete(id: string) { await withDatabase("write", async (db) => { await db.delete("boards", id); }); }
  async getRawById(id: string): Promise<unknown | null> { return withDatabase("read", async (db) => await db.get("boards", id) ?? null); }
  async list(): Promise<BoardSummary[]> {
    return withDatabase("read", async (db) => {
      const stored = await db.getAllFromIndex("boards", "by-updated");
      const seen = new Set<string>();
      const summaries = stored.reverse().flatMap((raw) => {
        const id = field(raw, "id") ?? "unknown"; const stateId = field(raw, "stateId");
        const cached = this.summaries.get(id);
        if (cached && stateId !== null && stateId !== NO_STATE_ID && cached.stateId === stateId) { seen.add(id); return [cached.summary]; }
        const result = loadBoardDocument(id, raw);
        if (result.kind !== "ready") return [];
        const board = result.board;
        const summary: BoardSummary = { id: board.id, name: board.name, createdAt: board.createdAt, updatedAt: board.updatedAt, elementCount: board.elementIds.length };
        if (stateId !== null && stateId !== NO_STATE_ID) { this.summaries.set(id, { stateId, summary }); seen.add(id); }
        return [summary];
      });
      for (const id of this.summaries.keys()) if (!seen.has(id)) this.summaries.delete(id);
      return summaries;
    });
  }
}

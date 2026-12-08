import { DurableObject } from "cloudflare:workers";
import { fnv1a, shardIndexForPid, voteShardName } from "./ai-budget";
import type { VoteValue } from "./math/types";

export { fnv1a, shardIndexForPid, voteShardName };

/**
 * Vote shard Durable Object.
 *
 * Each conversation spreads its votes over N shards (VOTE_SHARD_COUNT). A
 * participant's shard is derived from fnv1a(pid), so every vote a participant
 * casts stays in one object. Shards hold no statement text: they keep raw votes
 * and push per-statement totals to the conversation object a few seconds after
 * the last change.
 */

export const SHARD_FLUSH_INTERVAL_MS = 3_000;
export const PARTICIPANT_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export interface ShardStatementTotal {
  sid: number;
  agrees: number;
  disagrees: number;
  passes: number;
}

export interface ShardVoteBatchItem {
  rowId: number;
  pid: string;
  participantSeq: number;
  sid: number;
  value: VoteValue;
  updatedAt: number;
}

export interface ShardVoteBatch {
  votes: ShardVoteBatchItem[];
  nextCursor: number | null;
}

export interface ShardCastVoteInput {
  conversationId: string;
  shardId: number;
  pid: string;
  sid: number;
  value: VoteValue;
  now: number;
  skipNext?: boolean;
}

export interface ShardCastVoteResult {
  ok: true;
  sharded: true;
  votedSids?: number[];
}

/**
 * The part of the Conversation object's RPC that shards call. The binding
 * (`Env.CONVERSATION`) and the method arrive with the sharding rollout, so the
 * lookup below casts to it instead of importing Conversation, which would be a cycle.
 */
interface ShardSummarySink {
  syncShardSummary(
    shardId: number,
    totals: ShardStatementTotal[],
    participantCount: number,
    now: number,
  ): Promise<unknown>;
}

type EnvWithConversation = Env & { CONVERSATION: { getByName(name: string): ShardSummarySink } };

const DUMP_LIMIT_MAX = 10_000;

export class VoteShard extends DurableObject<Env> {
  private migrated = false;
  /** Number of vote writes since this object woke. Used to detect writes that land during a flush. */
  private writeSeq = 0;
  /** True while an alarm is believed to be pending, so a vote needs no storage read. */
  private alarmScheduled = false;
  private touchCache = new Map<string, number>();

  private migrate(): void {
    if (this.migrated) return;
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS votes (
         pid TEXT NOT NULL,
         sid INTEGER NOT NULL,
         value INTEGER NOT NULL,
         created_at INTEGER NOT NULL,
         updated_at INTEGER NOT NULL,
         PRIMARY KEY (pid, sid)
       )`,
    );
    sql.exec(`CREATE INDEX IF NOT EXISTS idx_votes_sid ON votes(sid)`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS participants (
         pid TEXT PRIMARY KEY,
         seq INTEGER NOT NULL,
         created_at INTEGER NOT NULL,
         last_seen INTEGER NOT NULL
       )`,
    );
    this.migrated = true;
  }

  private sql(): SqlStorage {
    this.migrate();
    return this.ctx.storage.sql;
  }

  private getMeta(key: string): string | null {
    const rows = this.sql().exec(`SELECT value FROM meta WHERE key = ?`, key).toArray();
    return rows.length > 0 ? (rows[0]!.value as string) : null;
  }

  private setMeta(key: string, value: string): void {
    this.sql().exec(
      `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  }

  private setMetaIfAbsent(key: string, value: string): void {
    if (this.getMeta(key) === null) this.setMeta(key, value);
  }

  private participantCount(): number {
    return Number(this.getMeta("participantCount") ?? "0");
  }

  private touchParticipant(pid: string, now: number): void {
    const cached = this.touchCache.get(pid);
    if (cached !== undefined && now - cached < PARTICIPANT_TOUCH_INTERVAL_MS) return;
    const rows = this.sql().exec(`SELECT last_seen FROM participants WHERE pid = ?`, pid).toArray();
    if (rows.length === 0) {
      const seq = this.participantCount() + 1;
      this.sql().exec(
        `INSERT INTO participants (pid, seq, created_at, last_seen) VALUES (?, ?, ?, ?)`,
        pid,
        seq,
        now,
        now,
      );
      this.setMeta("participantCount", String(seq));
    } else if (now - Number(rows[0]!.last_seen) > PARTICIPANT_TOUCH_INTERVAL_MS) {
      this.sql().exec(`UPDATE participants SET last_seen = ? WHERE pid = ?`, now, pid);
    }
    this.touchCache.set(pid, now);
  }

  private votedSids(pid: string): number[] {
    return this.sql()
      .exec(`SELECT sid FROM votes WHERE pid = ?`, pid)
      .toArray()
      .map((row) => Number(row.sid));
  }

  async castVote(input: ShardCastVoteInput): Promise<ShardCastVoteResult> {
    const { conversationId, shardId, pid, sid, value, now } = input;

    // No await from here to the end of the SQLite section: every write of one
    // vote lands in the same storage turn, so no interleaved read sees half of it.
    this.setMetaIfAbsent("conversationId", conversationId);
    this.setMetaIfAbsent("shardId", String(shardId));
    this.touchParticipant(pid, now);

    const prevRows = this.sql()
      .exec(`SELECT value FROM votes WHERE pid = ? AND sid = ?`, pid, sid)
      .toArray();
    const prev = prevRows.length > 0 ? (Number(prevRows[0]!.value) as VoteValue) : null;
    const changed = prev !== value;
    if (changed) {
      this.sql().exec(
        `INSERT INTO votes (pid, sid, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(pid, sid) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        pid,
        sid,
        value,
        now,
        now,
      );
      this.writeSeq += 1;
      this.setMeta("dirty", "1");
    }
    const votedSids = input.skipNext ? undefined : this.votedSids(pid);

    if (this.needsFlush(changed) && !this.alarmScheduled && typeof this.ctx.storage?.setAlarm === "function") {
      this.alarmScheduled = true;
      try {
        const existing =
          typeof this.ctx.storage.getAlarm === "function" ? await this.ctx.storage.getAlarm() : null;
        if (existing === null) {
          await this.ctx.storage.setAlarm(now + SHARD_FLUSH_INTERVAL_MS);
        }
      } catch (error) {
        this.alarmScheduled = false;
        throw error;
      }
    }
    return { ok: true, sharded: true, ...(votedSids ? { votedSids } : {}) };
  }

  private needsFlush(changed: boolean): boolean {
    return changed || this.getMeta("dirty") === "1";
  }

  async getParticipantVotes(pid: string): Promise<Array<{ sid: number; value: VoteValue }>> {
    return this.sql()
      .exec(`SELECT sid, value FROM votes WHERE pid = ? ORDER BY sid`, pid)
      .toArray()
      .map((row) => ({ sid: Number(row.sid), value: Number(row.value) as VoteValue }));
  }

  async dumpVotesBatch(lastRowId = 0, limit = 2000): Promise<ShardVoteBatch> {
    const clamped = Math.min(DUMP_LIMIT_MAX, Math.max(1, Math.floor(limit)));
    const rows = this.sql()
      .exec(
        `SELECT v.rowid AS row_id, v.pid, COALESCE(p.seq, 0) AS participant_seq, v.sid, v.value, v.updated_at
         FROM votes v
         LEFT JOIN participants p ON p.pid = v.pid
         WHERE v.rowid > ?
         ORDER BY v.rowid ASC
         LIMIT ?`,
        lastRowId,
        clamped,
      )
      .toArray();
    if (rows.length === 0) return { votes: [], nextCursor: null };
    const votes = rows.map((row) => ({
      rowId: Number(row.row_id),
      pid: String(row.pid),
      participantSeq: Number(row.participant_seq),
      sid: Number(row.sid),
      value: Number(row.value) as VoteValue,
      updatedAt: Number(row.updated_at),
    }));
    const lastRowIdOut = votes[votes.length - 1]!.rowId;
    return { votes, nextCursor: rows.length < clamped ? null : lastRowIdOut };
  }

  collectSummary(): { totals: ShardStatementTotal[]; participantCount: number } {
    const totals = this.sql()
      .exec(
        `SELECT sid,
                SUM(value = 1) AS agrees,
                SUM(value = -1) AS disagrees,
                SUM(value = 0) AS passes
         FROM votes
         GROUP BY sid
         ORDER BY sid`,
      )
      .toArray()
      .map((row) => ({
        sid: Number(row.sid),
        agrees: Number(row.agrees),
        disagrees: Number(row.disagrees),
        passes: Number(row.passes),
      }));
    return { totals, participantCount: this.participantCount() };
  }

  /**
   * Push the full summary to the conversation object if votes changed since the
   * last push. Returns whether a push happened. A vote that lands while the push
   * is in flight keeps the shard dirty and gets its own alarm.
   */
  async flushToCoordinator(): Promise<boolean> {
    const conversationId = this.getMeta("conversationId");
    const shardIdRaw = this.getMeta("shardId");
    if (conversationId === null || shardIdRaw === null) return false;
    if (this.getMeta("dirty") !== "1") return false;
    const shardId = Number(shardIdRaw);

    const seqAtSnapshot = this.writeSeq;
    const summary = this.collectSummary();
    const conversation = (this.env as EnvWithConversation).CONVERSATION.getByName(`conv:${conversationId}`);
    await conversation.syncShardSummary(shardId, summary.totals, summary.participantCount, Date.now());

    if (this.writeSeq === seqAtSnapshot) {
      this.setMeta("dirty", "0");
      return true;
    }
    if (!this.alarmScheduled && typeof this.ctx.storage?.setAlarm === "function") {
      this.alarmScheduled = true;
      try {
        await this.ctx.storage.setAlarm(Date.now() + SHARD_FLUSH_INTERVAL_MS);
      } catch (error) {
        this.alarmScheduled = false;
        throw error;
      }
    }
    return true;
  }

  async alarm(): Promise<void> {
    this.alarmScheduled = false;
    await this.flushToCoordinator();
  }

  async getShardStats(): Promise<{
    conversationId: string | null;
    shardId: number | null;
    participantCount: number;
    voteCount: number;
    dirty: boolean;
  }> {
    const conversationId = this.getMeta("conversationId");
    const shardIdRaw = this.getMeta("shardId");
    const count = this.sql().exec(`SELECT COUNT(*) AS n FROM votes`).one();
    return {
      conversationId,
      shardId: shardIdRaw === null ? null : Number(shardIdRaw),
      participantCount: this.participantCount(),
      voteCount: Number(count.n),
      dirty: this.getMeta("dirty") === "1",
    };
  }
}

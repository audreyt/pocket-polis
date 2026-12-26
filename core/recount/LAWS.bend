import Base
import ./kernel.bend as K

# ============================================================================
# Formal model of sharded & local vote storage, asynchronous summary sync,
# retries, duplicates, out-of-order deliveries, drops, crashes, and restarts.
#
# Explicit assumptions encoded in the transition model:
#   1. Per-shard atomic SQLite turn: Cast atomically updates (store, ver, dirty).
#   2. Durable monotonic version: `ver` persists across crashes/restarts and
#      advances by 1 on every effective ballot change.
#   3. Per-coordinator atomic SQLite transactionSync: Deliver atomically guards
#      on `accept_summary(accepted_ver, incoming_ver)` and replaces the shard's
#      row in `shard_totals` (never incremental deltas).
#   4. Honest RPC ack boundary: Ack(v) only occurs after the coordinator has
#      durably committed a version >= v; dirty clears iff shard.ver == v.
#   5. Disjoint shard ownership: each participant routes to one shard; total
#      published count sums per-shard slots (plus disjoint local store).
#   6. Quiescent synchronization cut: `sync_node` / `sync_cluster` flushes each
#      dirty shard and delivers + acks its latest snapshot; late/duplicate
#      messages remaining in flight may still arrive afterwards in any order.
# ============================================================================

# --- 1. Ballot store (durable SQLite `votes` table for one statement) ---

type Store is Data:
  Empty{}
  Entry{pid: Nat, ballot: K.Ballot, rest: Store}

type OptBallot is Data:
  NoBallot{}
  HasBallot{ballot: K.Ballot}

def to_maybe(ob: OptBallot) -> Maybe<K.Ballot>:
  match ob:
    case NoBallot{}:
      None{}
    case HasBallot{b}:
      Some{b}

def lookup(store: Store, +pid: Nat) -> OptBallot:
  match store:
    case Empty{}:
      NoBallot{}
    case Entry{p, b, rest}:
      Bool.pick(OptBallot, Nat.is_eq(p, pid), HasBallot{b}, lookup(rest, pid))

def upsert(store: Store, +pid: Nat, +now: K.Ballot) -> Store:
  match store:
    case Empty{}:
      Entry{pid, now, Empty{}}
    case Entry{+p, b, +rest}:
      Bool.pick(Store, Nat.is_eq(p, pid),
        Entry{p, now, rest},
        Entry{p, b, upsert(rest, pid, now)})

def recount_store(store: Store) -> K.Tally:
  match store:
    case Empty{}:
      K.zero()
    case Entry{p, b, rest}:
      K.plus(K.one(b), recount_store(rest))

def tally_eq(a: K.Tally, b: K.Tally) -> Bool:
  match a b:
    case K.Count{a1, d1, p1} K.Count{a2, d2, p2}:
      Bool.and(Nat.is_eq(a1, a2), Bool.and(Nat.is_eq(d1, d2), Nat.is_eq(p1, p2)))

# --- 2. Single-shard + unreliable network + coordinator slot ---

type Shard is Data:
  ShardState{store: Store, ver: Nat, dirty: Bool, alarm_set: Bool}

type Msg is Data:
  Summary{ver: Nat, tally: K.Tally}

type OptMsg is Data:
  NoMsg{}
  HasMsg{msg: Msg}

type MsgBag is Data:
  NoMsgs{}
  MoreMsgs{msg: Msg, rest: MsgBag}

type NetState is Data:
  Node{shard: Shard, coord: K.Slot, inflight: MsgBag}

type StepEvent is Data:
  Cast{pid: Nat, ballot: K.Ballot}
  SendSnapshot{}
  Deliver{idx: Nat}
  DuplicateMessage{idx: Nat}
  DropMessage{idx: Nat}
  Ack{acked_ver: Nat}
  CrashShard{}
  CrashCoord{}

type History is Data:
  NoEvents{}
  Step{ev: StepEvent, rest: History}

type DrainEvent is Data:
  DrainDeliver{idx: Nat}
  DrainDuplicate{idx: Nat}
  DrainDrop{idx: Nat}
  DrainCrashShard{}
  DrainCrashCoord{}

type DrainHistory is Data:
  NoDrain{}
  Drain{ev: DrainEvent, rest: DrainHistory}

def init_node() -> NetState:
  Node{ShardState{Empty{}, 0n, False{}, False{}}, K.SlotState{0n, K.zero()}, NoMsgs{}}

def nth_msg(msgs: MsgBag, idx: Nat) -> OptMsg:
  match msgs idx:
    case NoMsgs{} _:
      NoMsg{}
    case MoreMsgs{m, rest} 0n:
      HasMsg{m}
    case MoreMsgs{m, rest} 1n+k:
      nth_msg(rest, k)

def drop_msg(msgs: MsgBag, idx: Nat) -> MsgBag:
  match msgs idx:
    case NoMsgs{} _:
      NoMsgs{}
    case MoreMsgs{m, rest} 0n:
      rest
    case MoreMsgs{m, rest} 1n+k:
      MoreMsgs{m, drop_msg(rest, k)}

def dup_msg_opt(res: OptMsg, msgs: MsgBag) -> MsgBag:
  match res:
    case NoMsg{}:
      msgs
    case HasMsg{m}:
      MoreMsgs{m, msgs}

def dup_msg(+msgs: MsgBag, idx: Nat) -> MsgBag:
  dup_msg_opt(nth_msg(msgs, idx), msgs)

def deliver_opt(sh: Shard, coord: K.Slot, msgs: MsgBag, idx: Nat, res: OptMsg) -> NetState:
  match res:
    case NoMsg{}:
      Node{sh, coord, msgs}
    case HasMsg{Summary{mv, mt}}:
      Node{sh, K.apply_summary(coord, mv, mt), drop_msg(msgs, idx)}

def dirty_after_effect(eff: K.FlushEffect, dirty: Bool) -> Bool:
  match eff:
    case K.ClearDirty{}:
      False{}
    case K.KeepDirty{}:
      dirty

def cast_on_shard(sh: Shard, +pid: Nat, +now: K.Ballot) -> Shard:
  match sh:
    case ShardState{+store, +ver, +dirty, alarm_set}:
      +changed = K.changes(to_maybe(lookup(store, pid)), now)
      store2 = Bool.pick(Store, changed, upsert(store, pid, now), store)
      ver2 = K.next_version(ver, changed)
      +dirty2 = Bool.or(dirty, changed)
      alarm2 = Bool.or(alarm_set, dirty2)
      ShardState{store2, ver2, dirty2, alarm2}

def step(st: NetState, ev: StepEvent) -> NetState:
  match st:
    case Node{ShardState{+store, +ver, +dirty, alarm_set}, K.SlotState{+cver, ctally}, +msgs}:
      match ev:
        case Cast{pid, ballot}:
          Node{cast_on_shard(ShardState{store, ver, dirty, alarm_set}, pid, ballot), K.SlotState{cver, ctally}, msgs}
        case SendSnapshot{}:
          Node{ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, MoreMsgs{Summary{ver, recount_store(store)}, msgs}}
        case Deliver{+idx}:
          deliver_opt(ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs, idx, nth_msg(msgs, idx))
        case DuplicateMessage{idx}:
          Node{ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, dup_msg(msgs, idx)}
        case DropMessage{idx}:
          Node{ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, drop_msg(msgs, idx)}
        case Ack{+acked_ver}:
          can_ack = Nat.is_ge(cver, acked_ver)
          dirty2 = Bool.pick(Bool, can_ack, dirty_after_effect(K.after_flush(ver, acked_ver), dirty), dirty)
          Node{ShardState{store, ver, dirty2, alarm_set}, K.SlotState{cver, ctally}, msgs}
        case CrashShard{}:
          Node{ShardState{store, ver, dirty, False{}}, K.SlotState{cver, ctally}, msgs}
        case CrashCoord{}:
          Node{ShardState{store, ver, dirty, alarm_set}, K.SlotState{cver, ctally}, msgs}

def run(h: History, st: NetState) -> NetState:
  match h:
    case NoEvents{}:
      st
    case Step{ev, rest}:
      run(rest, step(st, ev))

def drain_step(st: NetState, ev: DrainEvent) -> NetState:
  match ev:
    case DrainDeliver{idx}:
      step(st, Deliver{idx})
    case DrainDuplicate{idx}:
      step(st, DuplicateMessage{idx})
    case DrainDrop{idx}:
      step(st, DropMessage{idx})
    case DrainCrashShard{}:
      step(st, CrashShard{})
    case DrainCrashCoord{}:
      step(st, CrashCoord{})

def run_drain(ds: DrainHistory, st: NetState) -> NetState:
  match ds:
    case NoDrain{}:
      st
    case Drain{ev, rest}:
      run_drain(rest, drain_step(st, ev))

def sync_node(st: NetState) -> NetState:
  match st:
    case Node{ShardState{store, ver, False{}, alarm_set}, coord, msgs}:
      Node{ShardState{store, ver, False{}, alarm_set}, coord, msgs}
    case Node{ShardState{store, +ver, True{}, alarm_set}, coord, msgs}:
      st1 = step(Node{ShardState{store, ver, True{}, alarm_set}, coord, msgs}, SendSnapshot{})
      st2 = step(st1, Deliver{0n})
      step(st2, Ack{ver})

def is_dirty(st: NetState) -> Bool:
  match st:
    case Node{ShardState{store, ver, dirty, alarm_set}, coord, msgs}:
      dirty

def published_node(st: NetState) -> K.Tally:
  match st:
    case Node{sh, K.SlotState{cver, ctally}, msgs}:
      ctally

def recount_node(st: NetState) -> K.Tally:
  match st:
    case Node{ShardState{store, ver, dirty, alarm_set}, coord, msgs}:
      recount_store(store)

# --- 3. Soundness invariant ---

def valid_entry(store: Store, +cur_ver: Nat, +v: Nat, t: K.Tally) -> Bool:
  Bool.and(
    Nat.is_le(v, cur_ver),
    Bool.pick(Bool, Nat.is_eq(v, cur_ver), tally_eq(t, recount_store(store)), True{})
  )

def valid_msgs(+store: Store, +cur_ver: Nat, msgs: MsgBag) -> Bool:
  match msgs:
    case NoMsgs{}:
      True{}
    case MoreMsgs{Summary{v, t}, rest}:
      Bool.and(valid_entry(store, cur_ver, v, t), valid_msgs(store, cur_ver, rest))

def sound(st: NetState) -> Bool:
  match st:
    case Node{ShardState{+store, +ver, dirty, alarm_set}, K.SlotState{+cver, ctally}, msgs}:
      Bool.and(
        valid_entry(store, ver, cver, ctally),
        Bool.and(
          valid_msgs(store, ver, msgs),
          Bool.pick(Bool, dirty, True{}, Nat.is_eq(cver, ver))
        )
      )

# --- 4. Multi-shard cluster composition ---

type Cluster is Data:
  NoShards{}
  MoreShards{node: NetState, rest: Cluster}

type ClusterHistory is Data:
  NoClusterEvents{}
  ClusterStep{shard_idx: Nat, ev: StepEvent, rest: ClusterHistory}

type ClusterDrainHistory is Data:
  NoClusterDrain{}
  ClusterDrainStep{shard_idx: Nat, ev: DrainEvent, rest: ClusterDrainHistory}

def init_cluster(n: Nat) -> Cluster:
  match n:
    case 0n:
      NoShards{}
    case 1n+k:
      MoreShards{init_node(), init_cluster(k)}

def update_shard(cs: Cluster, idx: Nat, ev: StepEvent) -> Cluster:
  match cs idx:
    case NoShards{} _:
      NoShards{}
    case MoreShards{s, rest} 0n:
      MoreShards{step(s, ev), rest}
    case MoreShards{s, rest} 1n+k:
      MoreShards{s, update_shard(rest, k, ev)}

def run_cluster(h: ClusterHistory, cs: Cluster) -> Cluster:
  match h:
    case NoClusterEvents{}:
      cs
    case ClusterStep{idx, ev, rest}:
      run_cluster(rest, update_shard(cs, idx, ev))

def sync_cluster(cs: Cluster) -> Cluster:
  match cs:
    case NoShards{}:
      NoShards{}
    case MoreShards{s, rest}:
      MoreShards{sync_node(s), sync_cluster(rest)}

def drain_shard(cs: Cluster, idx: Nat, ev: DrainEvent) -> Cluster:
  match cs idx:
    case NoShards{} _:
      NoShards{}
    case MoreShards{s, rest} 0n:
      MoreShards{drain_step(s, ev), rest}
    case MoreShards{s, rest} 1n+k:
      MoreShards{s, drain_shard(rest, k, ev)}

def run_cluster_drain(ds: ClusterDrainHistory, cs: Cluster) -> Cluster:
  match ds:
    case NoClusterDrain{}:
      cs
    case ClusterDrainStep{idx, ev, rest}:
      run_cluster_drain(rest, drain_shard(cs, idx, ev))

def cluster_published_list(cs: Cluster) -> List<K.Tally>:
  match cs:
    case NoShards{}:
      Nil{}
    case MoreShards{s, rest}:
      Con{published_node(s), cluster_published_list(rest)}

def cluster_recount_list(cs: Cluster) -> List<K.Tally>:
  match cs:
    case NoShards{}:
      Nil{}
    case MoreShards{s, rest}:
      Con{recount_node(s), cluster_recount_list(rest)}

def cluster_sound(cs: Cluster) -> Bool:
  match cs:
    case NoShards{}:
      True{}
    case MoreShards{s, rest}:
      Bool.and(sound(s), cluster_sound(rest))

def cluster_clean(cs: Cluster) -> Bool:
  match cs:
    case NoShards{}:
      True{}
    case MoreShards{s, rest}:
      Bool.and(Bool.not(is_dirty(s)), cluster_clean(rest))

def cluster_published(cs: Cluster) -> K.Tally:
  K.sum_tallies(cluster_published_list(cs))

def cluster_recount(cs: Cluster) -> K.Tally:
  K.sum_tallies(cluster_recount_list(cs))

# --- 5. Non-sharded local delta-maintained store (Conversation.castVote) ---

type LocalState is Data:
  Local{store: Store, published: K.Tally}

type LocalHistory is Data:
  NoLocalVotes{}
  LocalStep{pid: Nat, ballot: K.Ballot, rest: LocalHistory}

def init_local() -> LocalState:
  Local{Empty{}, K.zero()}

def step_local_opt(changed: Bool, store: Store, pub: K.Tally, pid: Nat, +now: K.Ballot, prev: OptBallot) -> LocalState:
  match changed:
    case False{}:
      Local{store, pub}
    case True{}:
      pub2 = K.minus(K.plus(pub, K.gain(now)), K.loss(to_maybe(prev)))
      Local{upsert(store, pid, now), pub2}

def step_local(st: LocalState, +pid: Nat, +now: K.Ballot) -> LocalState:
  match st:
    case Local{+store, pub}:
      +prev = lookup(store, pid)
      step_local_opt(K.changes(to_maybe(prev), now), store, pub, pid, now, prev)

def run_local(ops: LocalHistory, st: LocalState) -> LocalState:
  match ops:
    case NoLocalVotes{}:
      st
    case LocalStep{pid, now, rest}:
      run_local(rest, step_local(st, pid, now))

def local_published(st: LocalState) -> K.Tally:
  match st:
    case Local{store, pub}:
      pub

def local_store(st: LocalState) -> Store:
  match st:
    case Local{store, pub}:
      store

# ============================================================================
# LAWS
# ============================================================================

# --- Kernel guard laws ---

law version_bumps_on_change:
  for +v: Nat
  {K.next_version(v, True{}) == 1n+v : Nat}

law version_holds_on_noop:
  for +v: Nat
  {K.next_version(v, False{}) == v : Nat}

law stale_summary_rejected:
  for +v: Nat
  for gap: Nat
  {K.accept_summary(Nat.add(v, 1n+gap), v) == K.Stale{} : K.SummaryDecision}

law duplicate_summary_ignored:
  for +v: Nat
  {K.accept_summary(v, v) == K.Duplicate{} : K.SummaryDecision}

law newer_summary_applied:
  for +v: Nat
  for gap: Nat
  {K.accept_summary(v, Nat.add(v, 1n+gap)) == K.Apply{} : K.SummaryDecision}

law stale_never_overwrites_slot:
  for +v: Nat
  for +gap: Nat
  for +cur: K.Tally
  for old: K.Tally
  {K.apply_summary(K.SlotState{Nat.add(v, 1n+gap), cur}, v, old) == K.SlotState{Nat.add(v, 1n+gap), cur} : K.Slot}

law duplicate_is_idempotent:
  for +v: Nat
  for +cur: K.Tally
  for incoming: K.Tally
  {K.apply_summary(K.SlotState{v, cur}, v, incoming) == K.SlotState{v, cur} : K.Slot}

law flush_clears_only_matching_version:
  for +v: Nat
  {K.after_flush(v, v) == K.ClearDirty{} : K.FlushEffect}

law flush_keeps_dirty_after_newer_write:
  for +v: Nat
  for gap: Nat
  {K.after_flush(Nat.add(v, 1n+gap), v) == K.KeepDirty{} : K.FlushEffect}

# --- Ballot store recount laws ---

law upsert_new_matches_recount:
  for +store: Store
  for +pid: Nat
  for +now: K.Ballot
  for h: {lookup(store, pid) == NoBallot{} : OptBallot}
  {recount_store(upsert(store, pid, now)) == K.plus(K.one(now), recount_store(store)) : K.Tally}

law upsert_revote_matches_recount:
  for +store: Store
  for +pid: Nat
  for +old: K.Ballot
  for +now: K.Ballot
  for h: {lookup(store, pid) == HasBallot{old} : OptBallot}
  {K.plus(K.one(old), recount_store(upsert(store, pid, now))) == K.plus(K.one(now), recount_store(store)) : K.Tally}

law upsert_same_preserves_recount:
  for +store: Store
  for +pid: Nat
  for +b: K.Ballot
  for h: {lookup(store, pid) == HasBallot{b} : OptBallot}
  {recount_store(upsert(store, pid, b)) == recount_store(store) : K.Tally}

# --- Inductive helper laws (exposed so independent checkers like AnTT/Rattle see each induction step) ---

law valid_entry_bump_ver:
  for +store: Store
  for +store2: Store
  for +ver: Nat
  for +v: Nat
  for +t: K.Tally
  for h: {valid_entry(store, ver, v, t) == True{} : Bool}
  {valid_entry(store2, 1n+ver, v, t) == True{} : Bool}

law valid_msgs_bump_ver:
  for +store: Store
  for +store2: Store
  for +ver: Nat
  for +msgs: MsgBag
  for h: {valid_msgs(store, ver, msgs) == True{} : Bool}
  {valid_msgs(store2, 1n+ver, msgs) == True{} : Bool}

law valid_msgs_drop:
  for +store: Store
  for +ver: Nat
  for +msgs: MsgBag
  for +idx: Nat
  for h: {valid_msgs(store, ver, msgs) == True{} : Bool}
  {valid_msgs(store, ver, drop_msg(msgs, idx)) == True{} : Bool}

law valid_nth_msg:
  for +store: Store
  for +ver: Nat
  for +msgs: MsgBag
  for +idx: Nat
  for +mv: Nat
  for +mt: K.Tally
  for h: {valid_msgs(store, ver, msgs) == True{} : Bool}
  for hn: {nth_msg(msgs, idx) == HasMsg{Summary{mv, mt}} : OptMsg}
  {valid_entry(store, ver, mv, mt) == True{} : Bool}

law valid_msgs_dup:
  for +store: Store
  for +ver: Nat
  for +msgs: MsgBag
  for +idx: Nat
  for h: {valid_msgs(store, ver, msgs) == True{} : Bool}
  {valid_msgs(store, ver, dup_msg(msgs, idx)) == True{} : Bool}

# --- Arbitrary-history single-shard invariants & convergence ---

law step_preserves_soundness:
  for +st: NetState
  for +ev: StepEvent
  for h: {sound(st) == True{} : Bool}
  {sound(step(st, ev)) == True{} : Bool}

law run_preserves_sound:
  for +h: History
  for +st: NetState
  for hs: {sound(st) == True{} : Bool}
  {sound(run(h, st)) == True{} : Bool}

law history_preserves_soundness:
  for +h: History
  {sound(run(h, init_node())) == True{} : Bool}

law sound_clean_exact:
  for +st: NetState
  for hs: {sound(st) == True{} : Bool}
  for clean: {is_dirty(st) == False{} : Bool}
  {published_node(st) == recount_node(st) : K.Tally}

law clean_implies_published_equals_recount:
  for +h: History
  for clean: {is_dirty(run(h, init_node())) == False{} : Bool}
  {published_node(run(h, init_node())) == recount_node(run(h, init_node())) : K.Tally}

law sync_sound_and_clean:
  for +st: NetState
  for hs: {sound(st) == True{} : Bool}
  {sound(sync_node(st)) == True{} : Bool}

law sync_is_clean:
  for +st: NetState
  for hs: {sound(st) == True{} : Bool}
  {is_dirty(sync_node(st)) == False{} : Bool}

law sync_keeps_recount:
  for +st: NetState
  {recount_node(sync_node(st)) == recount_node(st) : K.Tally}

law sound_sync_converges:
  for +st: NetState
  for hs: {sound(st) == True{} : Bool}
  {published_node(sync_node(st)) == recount_node(st) : K.Tally}

law sync_converges_to_recount:
  for +h: History
  {published_node(sync_node(run(h, init_node()))) == recount_node(run(h, init_node())) : K.Tally}

law run_drain_preserves_sound:
  for +ds: DrainHistory
  for +st: NetState
  for hs: {sound(st) == True{} : Bool}
  {sound(run_drain(ds, st)) == True{} : Bool}

law run_drain_keeps_dirty:
  for +ds: DrainHistory
  for +st: NetState
  {is_dirty(run_drain(ds, st)) == is_dirty(st) : Bool}

law run_drain_keeps_recount:
  for +ds: DrainHistory
  for +st: NetState
  {recount_node(run_drain(ds, st)) == recount_node(st) : K.Tally}

law post_sync_drain_preserves_recount:
  for +h: History
  for +ds: DrainHistory
  {published_node(run_drain(ds, sync_node(run(h, init_node())))) == recount_node(run(h, init_node())) : K.Tally}

# --- Multi-shard cluster & local delta convergence ---

law init_cluster_sound:
  for +n: Nat
  {cluster_sound(init_cluster(n)) == True{} : Bool}

law update_shard_preserves_sound:
  for +cs: Cluster
  for +idx: Nat
  for +ev: StepEvent
  for h: {cluster_sound(cs) == True{} : Bool}
  {cluster_sound(update_shard(cs, idx, ev)) == True{} : Bool}

law run_cluster_preserves_sound:
  for +h: ClusterHistory
  for +cs: Cluster
  for hs: {cluster_sound(cs) == True{} : Bool}
  {cluster_sound(run_cluster(h, cs)) == True{} : Bool}

law sync_cluster_sound:
  for +cs: Cluster
  for h: {cluster_sound(cs) == True{} : Bool}
  {cluster_sound(sync_cluster(cs)) == True{} : Bool}

law sync_cluster_clean:
  for +cs: Cluster
  for h: {cluster_sound(cs) == True{} : Bool}
  {cluster_clean(sync_cluster(cs)) == True{} : Bool}

law sync_cluster_keeps_recount:
  for +cs: Cluster
  {cluster_recount(sync_cluster(cs)) == cluster_recount(cs) : K.Tally}

law cluster_sound_clean_exact:
  for +cs: Cluster
  for hs: {cluster_sound(cs) == True{} : Bool}
  for hc: {cluster_clean(cs) == True{} : Bool}
  {cluster_published(cs) == cluster_recount(cs) : K.Tally}

law cluster_history_converges_to_recount:
  for +n: Nat
  for +h: ClusterHistory
  {cluster_published(sync_cluster(run_cluster(h, init_cluster(n)))) == cluster_recount(run_cluster(h, init_cluster(n))) : K.Tally}

law drain_shard_preserves_sound:
  for +cs: Cluster
  for +idx: Nat
  for +ev: DrainEvent
  for h: {cluster_sound(cs) == True{} : Bool}
  {cluster_sound(drain_shard(cs, idx, ev)) == True{} : Bool}

law drain_shard_preserves_clean:
  for +cs: Cluster
  for +idx: Nat
  for +ev: DrainEvent
  for h: {cluster_clean(cs) == True{} : Bool}
  {cluster_clean(drain_shard(cs, idx, ev)) == True{} : Bool}

law drain_shard_keeps_recount:
  for +cs: Cluster
  for +idx: Nat
  for +ev: DrainEvent
  {cluster_recount(drain_shard(cs, idx, ev)) == cluster_recount(cs) : K.Tally}

law run_cluster_drain_preserves_sound:
  for +ds: ClusterDrainHistory
  for +cs: Cluster
  for h: {cluster_sound(cs) == True{} : Bool}
  {cluster_sound(run_cluster_drain(ds, cs)) == True{} : Bool}

law run_cluster_drain_preserves_clean:
  for +ds: ClusterDrainHistory
  for +cs: Cluster
  for h: {cluster_clean(cs) == True{} : Bool}
  {cluster_clean(run_cluster_drain(ds, cs)) == True{} : Bool}

law run_cluster_drain_keeps_recount:
  for +ds: ClusterDrainHistory
  for +cs: Cluster
  {cluster_recount(run_cluster_drain(ds, cs)) == cluster_recount(cs) : K.Tally}

law cluster_post_sync_drain_preserves_recount:
  for +n: Nat
  for +h: ClusterHistory
  for +ds: ClusterDrainHistory
  {cluster_published(run_cluster_drain(ds, sync_cluster(run_cluster(h, init_cluster(n))))) == cluster_recount(run_cluster(h, init_cluster(n))) : K.Tally}

law step_local_preserves:
  for +st: LocalState
  for +pid: Nat
  for +now: K.Ballot
  for h: {local_published(st) == recount_store(local_store(st)) : K.Tally}
  {local_published(step_local(st, pid, now)) == recount_store(local_store(step_local(st, pid, now))) : K.Tally}

law run_local_preserves:
  for +ops: LocalHistory
  for +st: LocalState
  for h: {local_published(st) == recount_store(local_store(st)) : K.Tally}
  {local_published(run_local(ops, st)) == recount_store(local_store(run_local(ops, st))) : K.Tally}

law local_delta_history_matches_recount:
  for +ops: LocalHistory
  {local_published(run_local(ops, init_local())) == recount_store(local_store(run_local(ops, init_local()))) : K.Tally}

/** Runtime interface of core/gate/kernel.bend. */
type Tag<T extends string> = { readonly $: T };
export type Mode = (Tag<"Off"> & { readonly automatic: boolean }) | Tag<"Assist" | "Auto">;
export type Decision = Tag<"Missing" | "Approve" | "Refer" | "Reject">;
export type Status = Tag<"Approved" | "Pending" | "Rejected">;
export type Quota =
  | (Tag<"Burst"> & { readonly width: number; readonly limit: number })
  | (Tag<"Admission"> & { readonly limit: number })
  | Tag<"Author" | "Network" | "Hour" | "Day">;
type Slot = Tag<"Blocked"> | (Tag<"Charge"> & { readonly reset: boolean; readonly count: number });
type Load = Tag<"Load"> & { readonly current: number; readonly previous: number; readonly limit: number };
type Rate = Tag<"RateResult"> & { readonly allowed: boolean; readonly count: number; readonly retry: number };
type Claim = Tag<"Absent" | "Malformed"> | (Tag<"Claimed"> & { readonly age: number; readonly future: boolean });
type Stats = Tag<"Stats"> & { readonly votes: number; readonly participants: number; readonly statements: number };

declare const kernel: {
  readonly vote: (closed: boolean, stored: number, sent: number) => Tag<"Accept" | "Reopen" | "Closed" | "Stale">;
  readonly install: (stored: number, incoming: number) => boolean;
  readonly revoked: (open: boolean, shard: boolean, stored: number, expected: number) => boolean;
  readonly full: (existing: boolean, count: number, cap: number) => boolean;
  readonly overflow: (count: number, cap: number) => boolean;
  readonly scope: (exempt: boolean, identified: boolean) => Tag<"Exempt" | "Local" | "WithNetwork">;
  readonly creation_full: (hour: number, day: number) => boolean;
  readonly admission_cap: (override: number, verified: boolean) => number;
  readonly reserve: (quota: Quota, age: number, used: number) => Slot;
  readonly author_full: (total: number) => boolean;
  readonly rotate: (age: number, width: number) => Tag<"Keep" | "Slide" | "Restart">;
  readonly rate: (allowed: boolean, count: number, left: number) => Rate;
  readonly weighted: (load: Load, left: number, width: number) => Rate;
  readonly expected: (mode: Mode) => Status;
  readonly target: (changed: boolean, decision: Decision, mode: Mode) => Status;
  readonly status_cap: (s: Status) => number;
  readonly status_full: (s: Status, count: number) => boolean;
  readonly prune_rejected: (count: number) => boolean;
  readonly human: (approve: boolean) => Tag<"Approved" | "Rejected">;
  readonly delay: (failures: number) => number;
  readonly trip: (failures: number) => boolean;
  readonly circuit_open: (now: number, until: number) => boolean;
  readonly translation_attempts: (pinned: boolean) => number;
  readonly enough_groups: (clustered: number, groups: number) => boolean;
  readonly can_synthesize: (clustered: number, groups: number, statements: number) => boolean;
  readonly blocks: (claim: Claim, cooldown: number) => boolean;
  readonly math_interval: (votes: number) => number;
  readonly adaptive_delay: (votes: number) => number;
  readonly max_defer: () => number;
  readonly refresh: (before: Stats, after: Stats, age: number) => boolean;
};
export default kernel;

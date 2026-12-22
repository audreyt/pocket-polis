import type { BendList, BendMaybe } from "./host";

type Tag<T extends string> = { readonly $: T };
type Units = BendList<number>;
type Origin = Tag<"Absent" | "Local" | "Embed" | "Other">;
type Site = Tag<"Missing" | "Direct" | "Same" | "Outside">;
type Field = Tag<"ShortText" | "Description" | "Locales" | "Seeds" | "Items" | "Actions" | "Batch" | "Token" | "SeedText">;
type Phase = Tag<"Pending" | "Insufficient" | "Unavailable"> | (Tag<"Published"> & { readonly refresh: boolean });
export type Policy = Tag<"Private"> | Tag<"Stale"> | (Tag<"Public"> & {
  readonly browser: number;
  readonly shared: number;
});
type Size = Tag<"Size"> & { readonly elements: number; readonly depth: number; readonly chars: number };
type Charge = Tag<"Charge"> & {
  readonly reset_votes: boolean;
  readonly reset_pids: boolean;
  readonly votes: number;
  readonly result: Tag<"Allowed" | "PidLimit" | "VoteLimit">;
};
type Access = Tag<"Access"> & {
  readonly allowed: boolean;
  readonly private_polls: boolean;
  readonly delisted: boolean;
  readonly full: boolean;
};
type Hide = Tag<"Hide"> & {
  readonly status: "delisted";
  readonly reason: "delistedReason";
  readonly approval: "autoApprove";
};
type Settings = Tag<"Settings"> & {
  readonly approval: boolean;
  readonly submissions: boolean;
  readonly public_data: boolean;
  readonly status: "open";
  readonly mode: "off" | "assist" | "auto";
};
export type Row = Tag<"Answered"> | (Tag<"Left"> & { readonly index: number; readonly votes: number });
type Ticket = Tag<"Ticket"> & { readonly index: number; readonly width: number };
type Pool = Tag<"Pool"> & {
  readonly total: number;
  readonly voted: number;
  readonly width: number;
  readonly entries: BendList<Ticket>;
};

/** Runtime interface of core/door/kernel.bend. */
declare const door: {
  readonly write: (origin: Origin, site: Site, embed: boolean) => boolean;
  readonly live: (poll: boolean, person: boolean, expires: number, now: number) => boolean;
  readonly admit: (valid: boolean, signed: boolean) => boolean;
  readonly strict: (units: Units) => number;
  readonly env: (units: Units, fallback: number) => number;
  readonly expiry: (units: Units) => number;
  readonly revision: (units: Units) => number;
  readonly lookup: (personal: boolean, get: boolean, auth: boolean) => boolean;
  readonly store: (ok: boolean, restricted: boolean, cookie: boolean, varyAll: boolean) => boolean;
  readonly results: (personal: boolean) => Policy;
  readonly synthesis: (phase: Phase) => Policy;
  readonly translation: (negative: boolean, fallback: boolean) => Policy;
  readonly translated: (pinned: boolean, rev: number, current: number, fallback: boolean) => Policy;
  readonly cap: (field: Field) => number;
  readonly fits: (field: Field, size: number) => boolean;
  readonly nonempty: (field: Field, size: number) => boolean;
  readonly defaults: () => Size & { readonly elements: 2000; readonly depth: 6; readonly chars: 262144 };
  readonly visit: (depth: number, elements: number, bounds: Size) => Tag<"TooDeep" | "TooMany" | "Proceed">;
  readonly exceeds: (count: number, first: number) => boolean;
  readonly over: (used: number, units: number, first: number) => boolean;
  readonly admin: (configured: boolean, supplied: boolean, first: boolean, second: boolean) => boolean;
  readonly listing: {
    (admin: false, all: false): Access & { readonly private_polls: false; readonly delisted: false };
    (admin: boolean, all: boolean): Access;
  };
  readonly redactions: () => Hide;
  readonly personal_point: (admin: boolean, supplied: boolean) => boolean;
  readonly admission: (supplied: boolean, challenge: boolean) => Tag<"Verify" | "RequireWeb" | "Mint">;
  readonly moderation_budget: (parsed: number, global: number) => number;
  readonly rate: (voteAge: number, pidAge: number, votes: number, pids: number, known: boolean) => Charge;
  readonly evict: (buckets: number) => boolean;
  readonly rows: () => 5000;
  readonly bytes: () => number;
  readonly csv: (sent: number, total: number) => boolean;
  readonly batch: (sent: number) => number;
  readonly page_max: () => 50;
  readonly mcp_limit: (n: BendMaybe<number>) => number;
  readonly page: (n: number) => number;
  readonly query_size: (n: number) => number;
  readonly status: (raw: string) => "open" | "closed" | "all";
  readonly cursor: (units: Units) => boolean;
  readonly create: (approval: BendMaybe<boolean>, submissions: BendMaybe<boolean>, publish: BendMaybe<boolean>, mode: string) => Settings;
  readonly seed_length: () => number;
  readonly weight: (votes: number) => number;
  readonly pool: (rows: BendList<Row>) => Pool;
  readonly draw: (entries: BendList<Ticket>, n: number) => BendMaybe<number>;
};
export default door;

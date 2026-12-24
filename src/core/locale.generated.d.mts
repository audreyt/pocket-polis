import type { BendList } from "./host";

// Tuple types preserve the public API. The ordered values come from Bend.
export type Left = readonly [
  "en", "zh-TW", "zh-CN", "ja", "ko", "vi", "th", "id", "ms", "tl", "hi", "bn", "ta",
  "es", "pt-BR", "fr", "de", "it", "nl", "pl", "uk", "ru", "sr", "tr", "sv", "sw", "am",
];
export type Right = readonly ["ar", "fa", "he", "ur"];
type Code = Left[number] | Right[number];
type Tag<T extends string> = { readonly $: T };
type LtrLanguage = Tag<
  "En" | "Ja" | "Ko" | "Vi" | "Th" | "Id" | "Ms" | "Tl" | "Hi" | "Bn" | "Ta" | "Es" |
  "Pt" | "Fr" | "De" | "It" | "Nl" | "Pl" | "Uk" | "Ru" | "Sr" | "Tr" | "Sv" | "Sw" | "Am"
>;
type RtlLanguage = Tag<"Ar" | "Fa" | "He" | "Ur">;
type Ltr = Tag<"Taiwan" | "Mainland"> | (Tag<"Local"> & { readonly lang: LtrLanguage });
type Rtl = Tag<"Local"> & { readonly lang: RtlLanguage };
export type Locale = Ltr | Rtl | Tag<"Unknown">;

export type Cache = "Hot" | "Approved" | "Directory" | "Negative" | "Revisions";
type Policy = Tag<"Limits"> & {
  readonly ttl: number;
  readonly cap: number;
  readonly touch_read: boolean;
  readonly touch_write: boolean;
};

/** Runtime interface of core/locale/kernel.bend. */
declare const kernel: {
  readonly code: (loc: Locale) => Code | "";
  readonly left: () => BendList<Ltr>;
  readonly right: () => BendList<Rtl>;
  readonly choose: (tag: string) => Locale;
  readonly rtl: (loc: Locale) => boolean;
  readonly policy: (cache: Tag<Cache>) => Policy;
  readonly read_hit: (fresh: boolean, policy: Policy) => Tag<"Forget" | "Keep" | "Touch">;
  readonly write_slot: (full: boolean, policy: Policy) => Tag<"Evict" | "Keep" | "Touch">;
  readonly valid_rev: (rev: string) => boolean;
  readonly remember: (rev: string, previous: BendList<string>) => BendList<string>;
  readonly cut: (size: number, limit: number, last: number) => number;
  readonly sanitize: (text: string, lines: boolean) => string;
};
export default kernel;

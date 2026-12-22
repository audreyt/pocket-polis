import type { BendList, BendMaybe } from "./host";

type Tag<T extends string> = { readonly $: T };
type Probability = BendMaybe<number>;
export type Scores = Tag<"Missing"> | {
  readonly $: "Full";
  readonly civil: number;
  readonly private: number;
  readonly topic: number;
  readonly clear: number;
  readonly duplicate: number;
};
export type Span = Tag<"Broken" | "Clean" | "Flag">;
export type Evidence = {
  readonly $: "Spans";
  readonly usable: boolean;
  readonly flagged: boolean;
};
type Reason = Tag<
  "Civility" | "Contact" | "Duplicate" | "OffTopic" | "Unclear" | "Unavailable" | "Borderline" | "Budget"
>;
export type Code = Tag<"Passed"> | { readonly $: "Stopped"; readonly reason: Reason };
type Action = Tag<"Approve" | "Reject" | "Pending">;
type DecisionTier = Tag<"Gemini" | "Clef" | "OpenAI" | "ClefFlash">;
type Extractor = Tag<"Clairic" | "ClairicFlash">;
type Worker = Tag<"Inkling" | "Gemma">;
type Gateway = Tag<"Primary" | "Backup">;
type Size = { readonly $: "SizeOf"; readonly chars: number; readonly bytes: number };
type Length = Tag<"Fits" | "MaxChars" | "MaxBytes" | "MinBytes">;
type Limits = {
  readonly $: "Caps";
  readonly statement: number;
  readonly topic: number;
  readonly description: number;
  readonly recent: number;
  readonly context: number;
  readonly title: number;
  readonly meta: number;
  readonly overview: number;
  readonly detail: number;
  readonly heading: number;
  readonly common: number;
  readonly point: number;
  readonly portrait: number;
  readonly tension: number;
};
type Waits = {
  readonly $: "Waits";
  readonly part: number;
  readonly long: number;
  readonly short: number;
};

/** Runtime interface of core/screen/kernel.bend. */
declare const kernel: {
  readonly collect: (s: Probability, p: Probability, t: Probability, q: Probability, r: Probability) => Scores;
  readonly complete: (scores: Scores) => boolean;
  readonly language: (confidence: Probability) => boolean;
  readonly span: (text: BendMaybe<boolean>, confidence: Probability, absent: Probability) => Span;
  readonly evidence: (a: Span, b: Span) => Evidence;
  readonly rejected: (code: Code) => boolean;
  readonly decision: (auto: boolean, code: Code) => Action;
  readonly metered: (exhausted: boolean, code: Code) => Code;
  readonly screen: (scores: Scores, spans: Evidence) => Code;
  readonly decisions: () => BendList<DecisionTier>;
  readonly extractors: () => BendList<Extractor>;
  readonly workers: (gemma: boolean) => BendList<Worker>;
  readonly gateways: (primary: boolean, backup: boolean, same: boolean, muse: boolean, amharicSynthesis: boolean) => BendList<Gateway>;
  readonly length: (source: Size, output: Size) => Length;
  readonly locale_batch: (count: number) => number;
  readonly chunk_limit: () => 4500;
  readonly section_limit: () => 4000;
  readonly chunk: (bytes: number, portraits: number, tensions: number) => boolean;
  readonly split_core: (bytes: number, summary: boolean, points: number) => boolean;
  readonly split_at: (bytes: number, count: number) => number;
  readonly limits: () => Limits;
  readonly waits: () => Waits;
  readonly wait: (whole: boolean, skipped: boolean, opening: boolean, spent: number) => number;
  readonly again: (whole: boolean, skipped: boolean, silent: boolean, spent: number) => BendMaybe<number>;
};
export default kernel;

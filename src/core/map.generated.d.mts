import type { BendList as List, BendMaybe as Maybe } from "./host";

export interface Vote {
  readonly $: "Vote";
  readonly col: number;
  readonly code: number;
}

export interface Position {
  readonly $: "Point";
  readonly x: number;
  readonly y: number;
}

export interface Loading {
  readonly $: "Loading";
  readonly mean: number;
  readonly axis: Position;
}

export interface Sample {
  readonly $: "Sample";
  readonly p: Position;
  readonly w: number;
}

export interface Score {
  readonly $: "Score";
  readonly k: number;
  readonly sil: number;
}

interface BaseSet {
  readonly $: "BaseSet";
  readonly points: List<Sample>;
  readonly links: List<number>;
}

interface Plan {
  readonly $: "Plan";
  readonly base: BaseSet;
  readonly k: number;
  readonly limit: number;
}

interface Fit {
  readonly $: "Fit";
  readonly ids: List<number>;
  readonly centers: List<Position>;
  readonly sums: List<Sample>;
  readonly moved: boolean;
}

interface Run {
  readonly $: "Run";
  readonly fit: Fit;
  readonly loss: number;
}

interface Split {
  readonly $: "Split";
  readonly k: number;
  readonly sil: number;
  readonly ids: List<number>;
  readonly centers: List<Position>;
}

export type Choice = { readonly $: "United" } | Split;

interface Grouping {
  readonly $: "Grouping";
  readonly k: number;
  readonly ids: List<number>;
  readonly centers: List<Position>;
  readonly sil: Maybe<number>;
}

type Draws = List<List<number>>;

/** JS boundary of core/map/kernel.bend. Arrays are padded to a power of two. */
declare const kernel: {
  readonly participants: (rows: List<List<Vote>>, columns: number, model: Loading[]) => List<Position>;
  readonly eligible: (votes: number, threshold: number) => boolean;
  readonly nearest: (centers: List<Position>, p: Position) => number;
  readonly kmeans: (points: List<Sample>, rounds: Draws) => Run;
  readonly silhouette: (points: List<Sample>, groups: List<number>, k: number) => number;
  readonly buffer_hundredths: () => number;
  readonly select: (scores: List<Score>, previous: Maybe<number>) => number;
  readonly attempts: (base: boolean) => number;
  readonly plan: (points: List<Sample>) => Plan;
  readonly base: (plan: Plan, rounds: Draws) => BaseSet;
  readonly candidates: (limit: number, base: BaseSet) => List<number>;
  readonly candidate: (points: List<Sample>, base: BaseSet, k: number, rounds: Draws) => Choice;
  readonly choose: (points: List<Sample>, choices: List<Choice>, previous: Maybe<number>) => Grouping;
};
export default kernel;

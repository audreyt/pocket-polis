import { type BendMaybe, itemsOf, listOf } from "../core/host";
import { draws, point, position } from "../core/map";
import kernel, { type Choice, type Sample, type Score } from "../core/map.generated.mjs";

export interface Point {
  x: number;
  y: number;
}

export interface KMeansResult {
  assignments: number[];
  centers: Point[];
  inertia: number;
}

export interface GroupingResult {
  k: number;
  assignments: number[];
  centers: Point[];
  silhouette: number | null;
}

function samples(points: readonly Point[], weights?: readonly number[]) {
  return listOf(points.map(({ x, y }, i): Sample => ({
    $: "Sample", p: position(x, y), w: Math.fround(weights?.[i] ?? 1),
  })));
}

function rounds(k: number, count: number, rng: () => number) {
  return listOf(Array.from({ length: Math.ceil(count) }, () => draws(k, rng)));
}

export function kmeans(
  points: Point[],
  weights: number[],
  k: number,
  rng: () => number,
  restarts?: number,
): KMeansResult;
export function kmeans(
  points: Point[],
  weights: number[],
  k: number,
  rng: () => number,
  restarts = 4,
): KMeansResult | null {
  // Preserve the legacy runtime sentinel for an empty restart sequence.
  const runs = rounds(k, restarts, rng);
  if (runs.$ === "Nil") return null;
  const { fit, loss } = kernel.kmeans(samples(points, weights), runs);
  return { assignments: itemsOf(fit.ids), centers: itemsOf(fit.centers).map(point), inertia: loss };
}

export function silhouette(
  points: Point[],
  assignments: number[],
  k: number,
  weights?: number[],
): number {
  // Encode occupied labels densely. Empty labels do not contribute, but
  // the largest occupied label may exceed the number of points.
  const labels = new Map<number, number>();
  const ids = assignments.map((id) => {
    const index = labels.get(id) ?? labels.size;
    labels.set(id, index);
    return index;
  });
  return kernel.silhouette(samples(points, weights), listOf(ids), Math.min(labels.size, Math.max(0, Math.floor(k) || 0)));
}

export const K_SMOOTHING_BUFFER = kernel.buffer_hundredths() / 100;

function previous(k: number | null): BendMaybe<number> {
  return k !== null && Number.isInteger(k) && k >= 0 && k < 2 ** 48
    ? { $: "Some", value: k }
    : { $: "None" };
}

export function selectK(
  scores: { k: number; sil: number }[],
  previousK: number | null,
): number {
  return kernel.select(listOf(scores.map(({ k, sil }): Score => ({
    $: "Score", k, sil: Math.fround(sil),
  }))), previous(previousK));
}

export function chooseGroups(
  points: Point[],
  rng: () => number,
  previousK: number | null = null,
  validateCandidate?: (assignments: number[], k: number) => boolean,
  most = Number.POSITIVE_INFINITY,
): GroupingResult {
  const xs = samples(points);
  const plan = kernel.plan(xs);
  const base = kernel.base(plan, rounds(plan.k, kernel.attempts(true), rng));
  const accepted: Choice[] = [];
  for (const k of itemsOf(kernel.candidates(Math.min(plan.limit, most), base))) {
    const candidate = kernel.candidate(xs, base, k, rounds(k, kernel.attempts(false), rng));
    if (candidate.$ === "Split" && (!validateCandidate || validateCandidate(itemsOf(candidate.ids), k))) {
      accepted.push(candidate);
    }
  }
  const result = kernel.choose(xs, listOf(accepted), previous(previousK));
  return {
    k: result.k,
    assignments: itemsOf(result.ids),
    centers: itemsOf(result.centers).map(point),
    silhouette: result.sil.$ === "Some" ? result.sil.value : null,
  };
}

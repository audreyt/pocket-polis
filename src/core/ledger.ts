import type { BendList, BendMaybe } from "./host";

/** The ledger kernel counts in whole millionths of a neuron. */
export const MICROS_PER_NEURON = 1_000_000;

/** The largest amount the kernel can add up: 2^48 - 1 millionths, about 281 million neurons. */
const MOST_MICROS = 2 ** 48 - 1;

function micros(neurons: number, round: (x: number) => number): number | null {
  if (!Number.isFinite(neurons) || neurons < 0) return null;
  const scaled = neurons * MICROS_PER_NEURON;
  const nearest = Math.round(scaled);
  const whole = nearest / MICROS_PER_NEURON === neurons ? nearest : round(scaled);
  return whole <= MOST_MICROS ? whole : null;
}

/** An amount asked for. A fraction of a millionth rounds up. Null when it is not an amount the kernel can count. */
export function microsUp(neurons: number): number | null {
  return micros(neurons, Math.ceil);
}

/** A ceiling. A fraction of a millionth rounds down. Null when it is not a ceiling the kernel can count. */
export function microsDown(neurons: number): number | null {
  return micros(neurons, Math.floor);
}

/** An amount read from storage. One too large to count reads as the largest, which leaves no room under any ceiling. */
export function heldMicros(neurons: number): number {
  return microsUp(neurons) ?? MOST_MICROS;
}

export const NONE: BendMaybe<number> = { $: "None" };

/** A whole number from zero up, or nothing. */
export function count(value: number): BendMaybe<number> {
  return Number.isSafeInteger(value) && value >= 0 ? { $: "Some", value } : NONE;
}

export function listOf(values: readonly number[]): BendList<number> {
  let list: BendList<number> = { $: "Nil" };
  for (let i = values.length - 1; i >= 0; i--) {
    list = { $: "Con", head: values[i]!, tail: list };
  }
  return list;
}

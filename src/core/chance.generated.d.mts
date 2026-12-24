export type Ballot = { readonly $: "Agree" } | { readonly $: "Disagree" } | { readonly $: "Pass" };

export interface Box {
  readonly $: "Box";
  readonly agrees: number;
  readonly disagrees: number;
  readonly passes: number;
}

export interface Luck {
  readonly $: "Luck";
  readonly deals: number;
  readonly first: number;
  readonly second: number;
}

/** Runtime interface of core/chance/kernel.bend. */
declare const kernel: {
  readonly deal: (box: Box, number: number) => { readonly $: "Dealt"; readonly vote: Ballot; readonly rest: Box };
  readonly none: () => Luck;
  readonly matches: (dealt: number, real: number) => boolean;
  readonly count: (luck: Luck, first: boolean, second: boolean) => Luck;
  readonly undecided: (luck: Luck, groups: number) => boolean;
  readonly most: (luck: Luck, groups: number) => number;
};
export default kernel;

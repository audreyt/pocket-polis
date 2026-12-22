/** Values in the shape that Bend's JavaScript output takes and returns. */
export type BendList<T> =
  | { readonly $: "Nil" }
  | { readonly $: "Con"; readonly head: T; readonly tail: BendList<T> };

export type BendMaybe<T> = { readonly $: "None" } | { readonly $: "Some"; readonly value: T };

/** The UTF-16 code units of a text. A Bend String holds code points, which would hash differently. */
export function codeUnits(text: string): BendList<number> {
  let list: BendList<number> = { $: "Nil" };
  for (let i = text.length - 1; i >= 0; i--) {
    list = { $: "Con", head: text.charCodeAt(i), tail: list };
  }
  return list;
}

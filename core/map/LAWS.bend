import Base
import ./kernel.bend as K

# These laws concern who gets a point, how people are put into bins and groups,
# and which number of groups is published. They say nothing about the accuracy of
# a coordinate, about how good a grouping is, or about the principal axes, which
# the host computes.

# Even a zero admission threshold cannot project someone who answered nothing.
law no_votes_no_point:
  for threshold: Nat
  {K.eligible(0n, threshold) == False{} : Bool}

# Answering exactly the positive threshold is enough, including passes.
law the_threshold_counts:
  for +n: Nat
  {K.eligible(1n+n, 1n+n) == True{} : Bool}

def population(bins: K.Sides) -> Nat:
  K.Sides{lo, hi} = bins
  Nat.add(List.length(&2, K.Sample, lo), List.length(&2, K.Sample, hi))

def mass(t: K.Tree) -> Nat:
  match t:
    case K.Cell{p, n}:
      n
    case K.Branch{cut, lo, hi, offset}:
      Nat.add(mass(lo), mass(hi))

# A point goes to exactly one side, unchanged, even on a pivot tie.
law a_cut_cannot_drop_or_duplicate_a_point:
  for +x: K.Sample
  for +lo: List<&2, K.Sample>
  for +hi: List<&2, K.Sample>
  for +left: Bool
  {K.put(left, x, K.Sides{lo, hi}) == Bool.pick(K.Sides, left, K.Sides{x <> lo, hi}, K.Sides{lo, x <> hi}) : K.Sides}

# Points are added to the bins they are given.
law cutting_adds_every_point:
  for +xs: List<&2, K.Sample>
  for +cut: K.Cut
  for +bins: K.Sides
  {population(K.split(xs, cut, bins)) == Nat.add(List.length(&2, K.Sample, xs), population(bins)) : Nat}

# No cut changes the population, even if one of the halves is empty.
law partition_preserves_population:
  for +xs: List<&2, K.Sample>
  for cut: K.Cut
  {population(K.split(xs, cut, K.Sides{[], []})) == List.length(&2, K.Sample, xs) : Nat}

def head_count(box: K.Bounds) -> Nat:
  match box:
    case K.Box{low, high, sum, n}:
      n

law measuring_counts_every_point:
  for +xs: List<&2, K.Sample>
  for +box: K.Bounds
  {head_count(K.measure(xs, box)) == Nat.add(List.length(&2, K.Sample, xs), head_count(box)) : Nat}

law a_box_counts_its_points:
  for +xs: List<&2, K.Sample>
  {head_count(K.bounds(xs)) == List.length(&2, K.Sample, xs) : Nat}

law a_leaf_weighs_what_its_box_counts:
  for +box: K.Bounds
  {mass(K.cell(box)) == head_count(box) : Nat}

law both_sides_together_are_everybody:
  for +b: K.Sides
  {Nat.add(List.length(&2, K.Sample, K.side(b, True{})), List.length(&2, K.Sample, K.side(b, False{}))) == population(b) : Nat}

law bins_lose_no_weight_at_any_depth:
  for +d: Nat
  for stop: Bool
  for +limit: Nat
  for +xs: List<&2, K.Sample>
  {mass(K.tree(d, stop, limit, xs, K.bounds(xs))) == List.length(&2, K.Sample, xs) : Nat}

# Across the entire recursive tree, leaf weights add to the original head count.
law bins_lose_no_weight:
  for +depth: Nat
  for +limit: Nat
  for +xs: List<&2, K.Sample>
  {mass(K.tree(depth, K.leaf(K.bounds(xs), limit), limit, xs, K.bounds(xs))) == List.length(&2, K.Sample, xs) : Nat}

law turning_a_list_round_keeps_its_length:
  for +xs: List<&2, Nat>
  for +acc: List<&2, Nat>
  {List.length(&2, Nat, List.reverse.go(&2, Nat, xs, acc)) ==
    Nat.add(List.length(&2, Nat, xs), List.length(&2, Nat, acc)) : Nat}

law looking_up_adds_one_cell_per_person:
  for +xs: List<&2, K.Sample>
  for +t: K.Tree
  for +acc: List<&2, Nat>
  {List.length(&2, Nat, K.lookups(xs, t, acc)) ==
    Nat.add(List.length(&2, K.Sample, xs), List.length(&2, Nat, acc)) : Nat}

# The reverse lookup sent to clustering names exactly one cell per voter.
law one_cell_per_person:
  for +xs: List<&2, K.Sample>
  for +bins: K.Tree
  {List.length(&2, Nat, K.lookups(xs, bins, [])) == List.length(&2, K.Sample, xs) : Nat}

def below_limit(ids: List<&2, Nat>, +k: Nat) -> Bool:
  match ids:
    case Nil{}:
      True{}
    case Con{g, rest}:
      Nat.is_lt(g, k) && below_limit(rest, k)

# The votes may support one group only. Then no split is even considered.
law one_group_leaves_nothing_to_choose:
  for +b: K.BaseSet
  {K.candidates(1n, b) == [] : List<&2, Nat>}

# They may support two. Then no split into three is considered.
law two_groups_are_the_only_choice:
  for +b: K.BaseSet
  {below_limit(K.candidates(2n, b), 3n) == True{} : Bool}

# Smoothing cannot revive a rejected candidate or split an empty shortlist.
law no_qualifying_split_means_united:
  for +xs: List<&2, K.Sample>
  for previous: Nat
  {K.choose(xs, [], Some{previous}) == K.united(xs) : K.Grouping}

# The floor includes exactly one quarter; no claim about rounding the score.
law a_quarter_is_the_floor:
  for +s: F32
  {K.floor_met(s) == F32.is_ge(s, 0.25) : Bool}

# A split below the silhouette floor is never published, even with strong history.
law a_weak_split_falls_back:
  for +xs: List<&2, K.Sample>
  for +k: Nat
  for +s: F32
  for +ids: List<&2, Nat>
  for +cs: List<&2, K.Point>
  for h: {K.floor_met(s) == False{} : Bool}
  {K.publish(xs, K.Split{k, s, ids, cs}) == K.united(xs) : K.Grouping}

def members(ids: List<&2, Nat>, g: Nat) -> Nat:
  K.size(ids, g, 0n)

# The head count of the groups notices a small one, whichever it is.
law a_small_group_is_noticed:
  for +k: Nat
  for +g: Nat
  for +ids: List<&2, Nat>
  for inside: {Nat.is_lt(g, k) == True{} : Bool}
  for small: {Nat.is_lt(members(ids, g), 2n) == True{} : Bool}
  {K.sufficient(k, ids) == False{} : Bool}

# If a group has zero or one actual member the entire split is discarded.
law no_singleton_group:
  for +xs: List<&2, K.Sample>
  for +k: Nat
  for +g: Nat
  for +s: F32
  for +ids: List<&2, Nat>
  for +cs: List<&2, K.Point>
  for inside: {Nat.is_lt(g, k) == True{} : Bool}
  for small: {Nat.is_lt(members(ids, g), 2n) == True{} : Bool}
  {K.publish(xs, K.Split{k, s, ids, cs}) == K.united(xs) : K.Grouping}

def groups(out: K.Grouping) -> Nat:
  K.Grouping{k, ids, cs, sil} = out
  k

def labels(out: K.Grouping) -> List<&2, Nat>:
  K.Grouping{k, ids, cs, sil} = out
  ids

def label_count(out: K.Grouping) -> Nat:
  List.length(&2, Nat, labels(out))

def accounted(xs: List<&2, K.Sample>, out: K.Grouping) -> Bool:
  K.Grouping{+k, ids, cs, sil} = out
  K.covered(xs, ids, k, True{}) && Nat.is_le(k, 5n)

# The one group of a united map is group zero, for everybody.
law a_zero_can_be_put_in_front:
  for +xs: List<&2, K.Sample>
  for +acc: List<&2, Nat>
  {K.zeros(xs, 0n <> acc) == 0n <> K.zeros(xs, acc) : List<&2, Nat>}

law one_group_covers_everybody:
  for +xs: List<&2, K.Sample>
  {K.covered(xs, K.zeros(xs, []), 1n, True{}) == True{} : Bool}

law a_united_map_accounts_for_everybody:
  for +xs: List<&2, K.Sample>
  {accounted(xs, K.united(xs)) == True{} : Bool}

law an_approved_split_accounts_for_everybody:
  for +xs: List<&2, K.Sample>
  for +k: Nat
  for +s: F32
  for +ids: List<&2, Nat>
  for +cs: List<&2, K.Point>
  for h: {K.valid(xs, k, s, ids, cs) == True{} : Bool}
  {accounted(xs, K.Grouping{k, ids, cs, Some{s}}) == True{} : Bool}

law what_is_published_accounts_for_everybody:
  for +xs: List<&2, K.Sample>
  for +choice: K.Choice
  {accounted(xs, K.publish(xs, choice)) == True{} : Bool}

law a_cover_has_one_label_for_each_person:
  for +xs: List<&2, K.Sample>
  for +ids: List<&2, Nat>
  for +k: Nat
  for +ok: Bool
  for h: {K.covered(xs, ids, k, ok) == True{} : Bool}
  {List.length(&2, Nat, ids) == List.length(&2, K.Sample, xs) : Nat}

law a_cover_has_no_label_too_high:
  for +xs: List<&2, K.Sample>
  for +ids: List<&2, Nat>
  for +k: Nat
  for h: {K.covered(xs, ids, k, True{}) == True{} : Bool}
  {below_limit(ids, k) == True{} : Bool}

law an_accounted_map_has_no_label_too_high:
  for +xs: List<&2, K.Sample>
  for +out: K.Grouping
  for h: {accounted(xs, out) == True{} : Bool}
  {below_limit(labels(out), groups(out)) == True{} : Bool}

law an_accounted_map_has_one_label_for_each_person:
  for +xs: List<&2, K.Sample>
  for +out: K.Grouping
  for h: {accounted(xs, out) == True{} : Bool}
  {List.length(&2, Nat, labels(out)) == List.length(&2, K.Sample, xs) : Nat}

law a_settled_map_accounts_for_everybody:
  for +xs: List<&2, K.Sample>
  for +field: K.Listed
  for +prior: Maybe<&2, Nat>
  {accounted(xs, K.settle(xs, field, prior)) == True{} : Bool}

# Every point has one in-range group and no map has more than five groups.
# This includes an arbitrary external shortlist, not just well-formed fits.
law everybody_has_a_group:
  for +xs: List<&2, K.Sample>
  for +choices: List<&2, K.Choice>
  for prior: Maybe<&2, Nat>
  {accounted(xs, K.choose(xs, choices, prior)) == True{} : Bool}

# No extra or missing ids, even when every candidate fails.
law one_assignment_per_person:
  for +xs: List<&2, K.Sample>
  for +choice: K.Choice
  {label_count(K.publish(xs, choice)) == List.length(&2, K.Sample, xs) : Nat}

law an_approved_split_has_no_label_too_high:
  for +xs: List<&2, K.Sample>
  for +k: Nat
  for +s: F32
  for +ids: List<&2, Nat>
  for +cs: List<&2, K.Point>
  for h: {K.valid(xs, k, s, ids, cs) == True{} : Bool}
  {below_limit(ids, k) == True{} : Bool}

law group_zero_is_below_one_group:
  for +xs: List<&2, K.Sample>
  {below_limit(K.zeros(xs, []), 1n) == True{} : Bool}

# Group numbers start at zero; the group count itself is never a valid label.
law labels_are_strictly_below_the_count:
  for +xs: List<&2, K.Sample>
  for +choice: K.Choice
  {below_limit(labels(K.publish(xs, choice)), groups(K.publish(xs, choice))) == True{} : Bool}

# The publisher must not discard a passing proposal after validation.
law a_validated_split_is_published:
  for +xs: List<&2, K.Sample>
  for +k: Nat
  for +s: F32
  for +ids: List<&2, Nat>
  for +cs: List<&2, K.Point>
  for h: {K.valid(xs, k, s, ids, cs) == True{} : Bool}
  {K.publish(xs, K.Split{k, s, ids, cs}) == K.Grouping{k, ids, cs, Some{s}} : K.Grouping}

# Five is a cap on the published answer, not only the search range.
law never_six_groups:
  for +xs: List<&2, K.Sample>
  for +choice: K.Choice
  {Nat.is_le(groups(K.publish(xs, choice)), 5n) == True{} : Bool}

# A rejected split really does assign every person to the same group.
law fallback_is_one_group:
  for +x: K.Sample
  for +xs: List<&2, K.Sample>
  {groups(K.united(x <> xs)) == 1n : Nat}

# Labels below one are all zero, so group zero counts every one of them.
law labels_below_one_all_count_for_group_zero:
  for +ids: List<&2, Nat>
  for +n: Nat
  for h: {below_limit(ids, 1n) == True{} : Bool}
  {K.size(ids, 0n, n) == Nat.add(List.length(&2, Nat, ids), n) : Nat}

# When one group is published, its size is everybody who has a point. The opinion
# map prints that size on its badge and says that all of them are shown together.
law a_single_group_holds_everybody:
  for +xs: List<&2, K.Sample>
  for +choices: List<&2, K.Choice>
  for +prior: Maybe<&2, Nat>
  for h: {groups(K.choose(xs, choices, prior)) == 1n : Nat}
  {members(labels(K.choose(xs, choices, prior)), 0n) == List.length(&2, K.Sample, xs) : Nat}

# Use an absolute, strictly positive excess over two hundredths.
law gain_is_strict_and_absolute:
  for +s: F32
  for +old: F32
  {K.improves(s, old) == F32.is_gt(F32.sub(s, old), F32.div(F32.from_nat(2n), 100.0)) : Bool}

# Keep the previous eligible group count even at equality with the buffer.
law the_buffer_protects_the_previous_count:
  for +k: Nat
  for +s: F32
  for +p: Nat
  for +old: F32
  for h: {K.improves(s, old) == False{} : Bool}
  {K.smooth(K.Score{k, s}, Some{K.Score{p, old}}) == p : Nat}

# The previous count has no veto once the improvement exceeds the buffer.
law a_clear_improvement_wins:
  for +k: Nat
  for +s: F32
  for +p: Nat
  for +old: F32
  for h: {K.improves(s, old) == True{} : Bool}
  {K.smooth(K.Score{k, s}, Some{K.Score{p, old}}) == k : Nat}

# This holds for the full election, wherever the old count appears on the shortlist.
law the_shortlist_respects_history:
  for +first: K.Score
  for +rest: List<&2, K.Score>
  for +k: Nat
  for +s: F32
  for +p: Nat
  for +old: F32
  for top: {K.leader(rest, first) == K.Score{k, s} : K.Score}
  for found: {K.previous(first <> rest, p, None{}) == Some{K.Score{p, old}} : Maybe<&2, K.Score>}
  for close: {K.improves(s, old) == False{} : Bool}
  {K.select(first <> rest, Some{p}) == p : Nat}

# Two hundredths, not two tenths or a percentage of the previous score.
law buffer_is_two_hundredths:
  {K.buffer_hundredths() == 2n : Nat}

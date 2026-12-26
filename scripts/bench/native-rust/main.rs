#![allow(warnings)]
//! Backend 4: Native Rust benchmark harness linking the EXACT `b2r 0.3.0`-emitted
//! `kernel.rs` modules (`axes`, `map`, `chance`, `diverse`, `privacy`, `random`).
//!
//! Reads a compact binary fixture written by `scripts/bench/run-bench.ts`, runs
//! warmup + N repeated iterations, separates ADT construction/boundary time from
//! pure kernel compute time, and emits JSON timings + exact computed outputs for
//! bit/tolerance equivalence auditing against Plain TS, Bend-JS, and b2r Wasm.

#[path = "k_axes.rs"]
mod k_axes;
#[path = "k_map.rs"]
mod k_map;
#[path = "k_chance.rs"]
mod k_chance;
#[path = "k_diverse.rs"]
mod k_diverse;
#[path = "k_privacy.rs"]
mod k_privacy;
#[path = "k_random.rs"]
mod k_random;

use std::env;
use std::fs::File;
use std::io::{BufReader, Read};
use std::time::Instant;

struct BinReader {
    buf: Vec<u8>,
    pos: usize,
}
impl BinReader {
    fn from_file(path: &str) -> Self {
        let mut f = BufReader::new(File::open(path).expect("open fixture"));
        let mut buf = Vec::new();
        f.read_to_end(&mut buf).expect("read fixture");
        Self { buf, pos: 0 }
    }
    fn u32(&mut self) -> u32 {
        let v = u32::from_le_bytes(self.buf[self.pos..self.pos + 4].try_into().unwrap());
        self.pos += 4;
        v
    }
    fn i8(&mut self) -> i8 {
        let v = self.buf[self.pos] as i8;
        self.pos += 1;
        v
    }
    fn f64(&mut self) -> f64 {
        let v = f64::from_le_bytes(self.buf[self.pos..self.pos + 8].try_into().unwrap());
        self.pos += 8;
        v
    }
    fn string(&mut self) -> String {
        let n = self.u32() as usize;
        let s = String::from_utf8(self.buf[self.pos..self.pos + n].to_vec()).unwrap();
        self.pos += n;
        s
    }
}

struct Fixture {
    conv_id: String,
    n_votes_total: u32,
    n_cols: usize,
    n_rows: usize,
    sids: Vec<u32>,
    raw_vote_col: Vec<u32>,
    raw_vote_val: Vec<i8>,
    row_ptr: Vec<u32>,
    col_idx: Vec<u32>,
    vals: Vec<i8>,
    col_means: Vec<f64>,
    allowed_diverse: Vec<u8>,
}

fn load_fixture(path: &str) -> Fixture {
    let mut r = BinReader::from_file(path);
    let conv_id = r.string();
    let n_votes_total = r.u32();
    let n_cols = r.u32() as usize;
    let n_rows = r.u32() as usize;
    let mut sids = Vec::with_capacity(n_cols);
    for _ in 0..n_cols { sids.push(r.u32()); }
    let raw_len = r.u32() as usize;
    let mut raw_vote_col = Vec::with_capacity(raw_len);
    let mut raw_vote_val = Vec::with_capacity(raw_len);
    for _ in 0..raw_len { raw_vote_col.push(r.u32()); }
    for _ in 0..raw_len { raw_vote_val.push(r.i8()); }
    let mut row_ptr = Vec::with_capacity(n_rows + 1);
    for _ in 0..=n_rows { row_ptr.push(r.u32()); }
    let nnz = r.u32() as usize;
    let mut col_idx = Vec::with_capacity(nnz);
    let mut vals = Vec::with_capacity(nnz);
    for _ in 0..nnz { col_idx.push(r.u32()); }
    for _ in 0..nnz { vals.push(r.i8()); }
    let mut col_means = Vec::with_capacity(n_cols);
    for _ in 0..n_cols { col_means.push(r.f64()); }
    let mut allowed_diverse = Vec::with_capacity(n_cols);
    for _ in 0..n_cols { allowed_diverse.push(r.i8() as u8); }
    Fixture {
        conv_id, n_votes_total, n_cols, n_rows, sids, raw_vote_col, raw_vote_val,
        row_ptr, col_idx, vals, col_means, allowed_diverse,
    }
}

struct Rng { state: u32 }
impl Rng {
    fn from_str(text: &str) -> Self {
        let mut units = k_random::ListU32::NilU32;
        let utf16: Vec<u16> = text.encode_utf16().collect();
        for &u in utf16.iter().rev() {
            units = k_random::ListU32::ConU32(u as u32, Box::new(units));
        }
        Self { state: k_random::hash(units) }
    }
    fn next_f64(&mut self) -> f64 {
        let d = k_random::step(self.state);
        self.state = d.state;
        (d.value as f64) / 4294967296.0
    }
}

fn term(x: f64) -> k_axes::Term {
    let v = x as f32;
    let e = (x - (v as f64)) as f32;
    k_axes::Term { value: v, error: e }
}

fn list_terms(xs: &[k_axes::Term]) -> k_axes::ListTerm {
    let mut l = k_axes::ListTerm::NilTerm;
    for &t in xs.iter().rev() {
        l = k_axes::ListTerm::ConTerm(t, Box::new(l));
    }
    l
}

fn axes_rows(fx: &Fixture) -> k_axes::ListListVote {
    let mut res = k_axes::ListListVote::NilListVote;
    for i in (0..fx.n_rows).rev() {
        let mut row = k_axes::ListVote::NilVote;
        let start = fx.row_ptr[i] as usize;
        let end = fx.row_ptr[i + 1] as usize;
        for j in (start..end).rev() {
            let v = k_axes::Vote {
                col: fx.col_idx[j],
                code: (fx.vals[j] as i64 + 1) as u64,
            };
            row = k_axes::ListVote::ConVote(v, Box::new(row));
        }
        res = k_axes::ListListVote::ConListVote(row, Box::new(res));
    }
    res
}

fn map_rows(fx: &Fixture, from: usize, to: usize) -> k_map::ListListVote {
    let mut res = k_map::ListListVote::NilListVote;
    for i in (from..to).rev() {
        let mut row = k_map::ListVote::NilVote;
        let start = fx.row_ptr[i] as usize;
        let end = fx.row_ptr[i + 1] as usize;
        for j in (start..end).rev() {
            let v = k_map::Vote {
                col: fx.col_idx[j],
                code: (fx.vals[j] as i64 + 1) as u64,
            };
            row = k_map::ListVote::ConVote(v, Box::new(row));
        }
        res = k_map::ListListVote::ConListVote(row, Box::new(res));
    }
    res
}

fn map_rounds(k: u64, count: u64, rng: &mut Rng) -> k_map::ListListF32 {
    let mut outer = Vec::with_capacity(count as usize);
    for _ in 0..count {
        let mut inner = Vec::with_capacity(k as usize);
        for _ in 0..k { inner.push(rng.next_f64() as f32); }
        outer.push(inner);
    }
    let mut res = k_map::ListListF32::NilListF32;
    for row in outer.into_iter().rev() {
        let mut l = k_map::ListF32::NilF32;
        for d in row.into_iter().rev() {
            l = k_map::ListF32::ConF32(d, Box::new(l));
        }
        res = k_map::ListListF32::ConListF32(l, Box::new(res));
    }
    res
}

fn least_share<F: Fn(u64, u64) -> bool>(holds: F, limit: u64) -> k_diverse::Share {
    if holds(0, 1) { return k_diverse::Share { top: 0, bottom: 1 }; }
    if !holds(1, 1) { return k_diverse::Share { top: 1, bottom: 0 }; }
    let (mut lo_t, mut lo_b, mut hi_t, mut hi_b) = (0u64, 1u64, 1u64, 1u64);
    while lo_b + hi_b <= limit {
        let mt = lo_t + hi_t;
        let mb = lo_b + hi_b;
        if holds(mt, mb) { hi_t = mt; hi_b = mb; } else { lo_t = mt; lo_b = mb; }
    }
    k_diverse::Share { top: hi_t, bottom: hi_b }
}

fn dot64(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}
fn norm64(v: &mut [f64]) -> f64 {
    let l = dot64(v, v).sqrt();
    if l > 0.0 { for x in v.iter_mut() { *x /= l; } }
    l
}

fn chance_strengths(row_ptr: &[u32], col_idx: &[u32], vals: &[i8], means: &[f64], rng: &mut Rng) -> (f64, f64) {
    let n_cols = means.len();
    let centered: Vec<f64> = vals.iter().enumerate().map(|(at, &v)| (v as f64) - means[col_idx[at] as usize]).collect();
    let mut x: Vec<f64> = (0..n_cols).map(|_| rng.next_f64() - 0.5).collect();
    let mut y: Vec<f64> = (0..n_cols).map(|_| rng.next_f64() - 0.5).collect();
    let mut first = 0.0;
    let mut second = 0.0;
    for _ in 0..25 {
        let mut nx = vec![0.0f64; n_cols];
        let mut ny = vec![0.0f64; n_cols];
        for i in 0..row_ptr.len() - 1 {
            let s = row_ptr[i] as usize;
            let e = row_ptr[i + 1] as usize;
            let mut ox = 0.0;
            let mut oy = 0.0;
            for at in s..e {
                let c = col_idx[at] as usize;
                ox += centered[at] * x[c];
                oy += centered[at] * y[c];
            }
            for at in s..e {
                let c = col_idx[at] as usize;
                nx[c] += ox * centered[at];
                ny[c] += oy * centered[at];
            }
        }
        first = norm64(&mut nx);
        let ov = dot64(&ny, &nx);
        for j in 0..n_cols { ny[j] -= ov * nx[j]; }
        second = norm64(&mut ny);
        x = nx;
        y = ny;
    }
    (first, second)
}

struct RunOut {
    tally_ms: f64,
    axes_adt_ms: f64,
    axes_kernel_ms: f64,
    project_adt_ms: f64,
    project_kernel_ms: f64,
    chance_deal_kernel_ms: f64,
    chance_total_ms: f64,
    kmeans_adt_ms: f64,
    kmeans_kernel_ms: f64,
    group_tally_ms: f64,
    diverse_adt_ms: f64,
    diverse_kernel_ms: f64,
    total_ms: f64,
    comp1: Vec<f64>,
    comp2: Vec<f64>,
    k: u64,
    silhouette: Option<f32>,
    assignments: Vec<u64>,
    chance_most: u64,
    diverse_covered: u64,
    diverse_sids: Vec<u64>,
    stmt_totals: Vec<(u64, u64, u64, u64)>,
}

fn run_once(fx: &Fixture) -> RunOut {
    let t_all = Instant::now();
    let mut rng = Rng::from_str(&format!("{}:{}:{}", fx.conv_id, fx.n_votes_total, fx.n_cols));

    // 1. Statement tallies via k_privacy::count (4096-vote batches)
    let t0 = Instant::now();
    let mut counted = vec![k_privacy::Tally { agrees: 0, disagrees: 0, passes: 0 }; fx.n_cols];
    let mut waiting: Vec<k_privacy::ListBallot> = (0..fx.n_cols).map(|_| k_privacy::ListBallot::NilBallot).collect();
    let mut pending = 0usize;
    for i in 0..fx.raw_vote_col.len() {
        let box_i = fx.raw_vote_col[i] as usize;
        let b = match fx.raw_vote_val[i] {
            1 => k_privacy::Ballot::Agree,
            -1 => k_privacy::Ballot::Disagree,
            _ => k_privacy::Ballot::Pass,
        };
        let prev = std::mem::replace(&mut waiting[box_i], k_privacy::ListBallot::NilBallot);
        waiting[box_i] = k_privacy::ListBallot::ConBallot(b, Box::new(prev));
        pending += 1;
        if pending == 4096 {
            for b_idx in 0..fx.n_cols {
                let batch = std::mem::replace(&mut waiting[b_idx], k_privacy::ListBallot::NilBallot);
                if !matches!(batch, k_privacy::ListBallot::NilBallot) {
                    counted[b_idx] = k_privacy::count(batch, counted[b_idx]);
                }
            }
            pending = 0;
        }
    }
    for b_idx in 0..fx.n_cols {
        let batch = std::mem::replace(&mut waiting[b_idx], k_privacy::ListBallot::NilBallot);
        if !matches!(batch, k_privacy::ListBallot::NilBallot) {
            counted[b_idx] = k_privacy::count(batch, counted[b_idx]);
        }
    }
    let stmt_totals: Vec<(u64, u64, u64, u64)> = counted
        .iter()
        .map(|&t| (t.agrees, t.disagrees, t.passes, k_privacy::seen(t)))
        .collect();
    let tally_ms = t0.elapsed().as_secs_f64() * 1000.0;

    // 2. Principal axes via k_axes::axes
    let t_a_adt = Instant::now();
    let n_cols = fx.n_cols;
    let n_rows = fx.n_rows;
    let avg: Vec<k_axes::Term> = fx.col_means.iter().map(|&m| term(m)).collect();
    let avg_rev: Vec<k_axes::Term> = avg.iter().rev().copied().collect();
    let largest = 1.0f64.max(6.0 * (n_cols as f64)).max((n_rows as f64) * (n_cols as f64).sqrt());
    let depth = ((n_cols.max(1) as f64).log2().ceil()) as u64;
    let fine_exp = 47i32 - (largest.log2().ceil() as i32);
    let fine = 1u64 << (fine_exp.max(0) as u32);
    let dx: Vec<k_axes::Term> = (0..n_cols).map(|_| term(rng.next_f64())).collect();
    let dy: Vec<k_axes::Term> = (0..n_cols).map(|_| term(rng.next_f64())).collect();
    let votes_adt = k_axes::Votes {
        people: axes_rows(fx),
        means: list_terms(&avg),
        back: list_terms(&avg_rev),
        depth,
        last: n_cols.saturating_sub(1) as u32,
        fine,
    };
    let lx = list_terms(&dx);
    let ly = list_terms(&dy);
    let axes_adt_ms = t_a_adt.elapsed().as_secs_f64() * 1000.0;

    let t_a_k = Instant::now();
    let axes_out = k_axes::axes(votes_adt, (n_cols.min(120)) as u64, lx, ly);
    let axes_kernel_ms = t_a_k.elapsed().as_secs_f64() * 1000.0;

    let mut comp1 = Vec::with_capacity(n_cols);
    let mut cur = &axes_out.x;
    while let k_axes::ListTerm::ConTerm(t, next) = cur {
        comp1.push((t.value as f64) + (t.error as f64));
        cur = next;
    }
    let mut comp2 = Vec::with_capacity(n_cols);
    let mut cur = &axes_out.y;
    while let k_axes::ListTerm::ConTerm(t, next) = cur {
        comp2.push((t.value as f64) + (t.error as f64));
        cur = next;
    }

    // 3. Projection via k_map::participants
    let mut project_adt_ms = 0.0;
    let mut project_kernel_ms = 0.0;
    let load_len = 1usize << ((n_cols.max(1) as f64).log2().ceil() as usize);
    let mut loadings = Vec::with_capacity(load_len);
    for i in 0..load_len {
        loadings.push(k_map::Loading {
            mean: if i < n_cols { fx.col_means[i] as f32 } else { 0.0 },
            axis: k_map::Point {
                x: if i < n_cols { comp1[i] as f32 } else { 0.0 },
                y: if i < n_cols { comp2[i] as f32 } else { 0.0 },
            },
        });
    }
    let mut projected: Vec<k_map::Point> = Vec::with_capacity(n_rows);
    let mut from = 0;
    while from < n_rows {
        let to = (from + 256).min(n_rows);
        let t_pa = Instant::now();
        let blk = map_rows(fx, from, to);
        let model = k_map::ArrayLoading::Flat(loadings.clone());
        project_adt_ms += t_pa.elapsed().as_secs_f64() * 1000.0;

        let t_pk = Instant::now();
        let ps = k_map::participants(blk, n_cols as f32, model);
        project_kernel_ms += t_pk.elapsed().as_secs_f64() * 1000.0;

        let mut pcur = &ps;
        while let k_map::ListPoint::ConPoint(p, next) = pcur {
            projected.push(*p);
            pcur = next;
        }
        from = to;
    }

    // 4. Chance via k_chance
    let t_ch = Instant::now();
    let mut chance_deal_kernel_ms = 0.0;
    let mut crng = Rng::from_str(&format!("{}:chance:{}", fx.conv_id, fx.n_votes_total));
    let share = 20000.0 / (fx.vals.len().max(1) as f64);
    let (c_rp, c_ci, c_vs): (Vec<u32>, Vec<u32>, Vec<i8>) = if share >= 1.0 {
        (fx.row_ptr.clone(), fx.col_idx.clone(), fx.vals.clone())
    } else {
        let mut rp = vec![0u32];
        let mut ci = Vec::new();
        let mut vs = Vec::new();
        for i in 0..n_rows {
            if crng.next_f64() >= share { continue; }
            for at in (fx.row_ptr[i] as usize)..(fx.row_ptr[i + 1] as usize) {
                ci.push(fx.col_idx[at]);
                vs.push(fx.vals[at]);
            }
            rp.push(ci.len() as u32);
        }
        (rp, ci, vs)
    };
    let mut full_boxes = vec![k_chance::Box2 { agrees: 0, disagrees: 0, passes: 0 }; n_cols];
    for at in 0..c_vs.len() {
        let j = c_ci[at] as usize;
        if c_vs[at] > 0 { full_boxes[j].agrees += 1; }
        else if c_vs[at] < 0 { full_boxes[j].disagrees += 1; }
        else { full_boxes[j].passes += 1; }
    }
    let c_means: Vec<f64> = full_boxes.iter().map(|b| {
        let tot = (b.agrees + b.disagrees + b.passes).max(1) as f64;
        ((b.agrees as f64) - (b.disagrees as f64)) / tot
    }).collect();
    let real_str = chance_strengths(&c_rp, &c_ci, &c_vs, &c_means, &mut crng);
    let mut luck = k_chance::none();
    let mut dealt = vec![0i8; c_ci.len()];
    while k_chance::undecided(luck, 0) {
        let mut boxes = full_boxes.clone();
        let td = Instant::now();
        for i in 0..dealt.len() {
            let j = c_ci[i] as usize;
            let pick = (crng.next_f64() * 4294967296.0) as u64;
            let d = k_chance::deal(boxes[j], pick);
            boxes[j] = d.rest;
            dealt[i] = match d.vote {
                k_chance::Ballot::Agree => 1,
                k_chance::Ballot::Disagree => -1,
                k_chance::Ballot::Pass => 0,
            };
        }
        chance_deal_kernel_ms += td.elapsed().as_secs_f64() * 1000.0;
        let (d1, d2) = chance_strengths(&c_rp, &c_ci, &dealt, &c_means, &mut crng);
        luck = k_chance::count(
            luck,
            k_chance::matches(d1 as f32, real_str.0 as f32),
            k_chance::matches(d2 as f32, real_str.1 as f32),
        );
    }
    let chance_most = k_chance::most(luck, 0);
    let chance_total_ms = t_ch.elapsed().as_secs_f64() * 1000.0;

    // 5. K-means + chooseGroups via k_map
    let mut total_var = 0.0f64;
    for at in 0..fx.vals.len() {
        let diff = (fx.vals[at] as f64) - fx.col_means[fx.col_idx[at] as usize];
        total_var += diff * diff;
    }
    let differs_enough = |assign: &[u64], kg: usize| -> bool {
        if total_var / (fx.vals.len().max(1) as f64) >= 0.15 { return true; }
        let mut sums = vec![0.0f64; kg * n_cols];
        let mut sizes = vec![0u32; kg];
        for i in 0..n_rows {
            let g = assign[i] as usize;
            sizes[g] += 1;
            for at in (fx.row_ptr[i] as usize)..(fx.row_ptr[i + 1] as usize) {
                let j = fx.col_idx[at] as usize;
                sums[g * n_cols + j] += (fx.vals[at] as f64) - fx.col_means[j];
            }
        }
        let mut between = 0.0;
        for (cell, &s) in sums.iter().enumerate() {
            between += (s * s) / (sizes[cell / n_cols].max(1) as f64);
        }
        between / (fx.vals.len().max(1) as f64) >= 0.08
    };

    let t_ka = Instant::now();
    let mut xs_samples = k_map::ListSample::NilSample;
    for &p in projected.iter().rev() {
        xs_samples = k_map::ListSample::ConSample(k_map::Sample { p, w: 1.0f32 }, Box::new(xs_samples));
    }
    let mut kmeans_adt_ms = t_ka.elapsed().as_secs_f64() * 1000.0;

    let t_kk = Instant::now();
    let plan = k_map::plan(xs_samples.clone());
    let plan_k = plan.k;
    let plan_limit = plan.limit;
    let base_rounds = map_rounds(plan_k, k_map::attempts(true), &mut rng);
    let base = k_map::base(plan, base_rounds);
    let cand_ks_list = k_map::candidates(plan_limit.min(chance_most), base.clone());
    let mut cand_ks = Vec::new();
    let mut ck = &cand_ks_list;
    while let k_map::ListNat::ConNat(v, next) = ck { cand_ks.push(*v); ck = next; }

    let mut accepted_vec = Vec::new();
    for kg in cand_ks {
        let rds = map_rounds(kg, k_map::attempts(false), &mut rng);
        let cand = k_map::candidate(xs_samples.clone(), base.clone(), kg, rds);
        if let k_map::Choice::Split(_, _, ref ids_list, _) = cand {
            let mut ids = Vec::with_capacity(n_rows);
            let mut ic = ids_list;
            while let k_map::ListNat::ConNat(v, next) = ic { ids.push(*v); ic = next; }
            if differs_enough(&ids, kg as usize) {
                accepted_vec.push(cand);
            }
        }
    }
    let mut accepted_list = k_map::ListChoice::NilChoice;
    for c in accepted_vec.into_iter().rev() {
        accepted_list = k_map::ListChoice::ConChoice(c, Box::new(accepted_list));
    }
    let chosen = k_map::choose(xs_samples, accepted_list, k_map::MaybeNat::NoneNat);
    let kmeans_kernel_ms = t_kk.elapsed().as_secs_f64() * 1000.0;

    let k = chosen.k;
    let mut raw_assign = Vec::with_capacity(n_rows);
    let mut ic = &chosen.ids;
    while let k_map::ListNat::ConNat(v, next) = ic { raw_assign.push(*v); ic = next; }
    // Renumber groups largest-first (matching pipeline.ts)
    let mut gsizes = vec![0usize; k as usize];
    for &g in &raw_assign { gsizes[g as usize] += 1; }
    let mut order: Vec<usize> = (0..k as usize).collect();
    order.sort_by(|&a, &b| gsizes[b].cmp(&gsizes[a]).then(a.cmp(&b)));
    let mut renum = vec![0u64; k as usize];
    for (nid, &oid) in order.iter().enumerate() { renum[oid] = nid as u64; }
    let assignments: Vec<u64> = raw_assign.iter().map(|&g| renum[g as usize]).collect();
    let silhouette = match chosen.sil {
        k_map::MaybeF32::NoneF32 => None,
        k_map::MaybeF32::SomeF32(v) => Some(v),
    };

    // 6. Group tallies via k_privacy::count
    let t_gt = Instant::now();
    let total_cells = (k as usize) * n_cols;
    let mut g_counted = vec![k_privacy::Tally { agrees: 0, disagrees: 0, passes: 0 }; total_cells];
    let mut g_waiting: Vec<k_privacy::ListBallot> = (0..total_cells).map(|_| k_privacy::ListBallot::NilBallot).collect();
    let mut g_pending = 0usize;
    for i in 0..n_rows {
        let base_c = (assignments[i] as usize) * n_cols;
        for at in (fx.row_ptr[i] as usize)..(fx.row_ptr[i + 1] as usize) {
            let ci = base_c + (fx.col_idx[at] as usize);
            let b = match fx.vals[at] {
                1 => k_privacy::Ballot::Agree,
                -1 => k_privacy::Ballot::Disagree,
                _ => k_privacy::Ballot::Pass,
            };
            let prev = std::mem::replace(&mut g_waiting[ci], k_privacy::ListBallot::NilBallot);
            g_waiting[ci] = k_privacy::ListBallot::ConBallot(b, Box::new(prev));
            g_pending += 1;
            if g_pending == 4096 {
                for b_idx in 0..total_cells {
                    let batch = std::mem::replace(&mut g_waiting[b_idx], k_privacy::ListBallot::NilBallot);
                    if !matches!(batch, k_privacy::ListBallot::NilBallot) {
                        g_counted[b_idx] = k_privacy::count(batch, g_counted[b_idx]);
                    }
                }
                g_pending = 0;
            }
        }
    }
    for b_idx in 0..total_cells {
        let batch = std::mem::replace(&mut g_waiting[b_idx], k_privacy::ListBallot::NilBallot);
        if !matches!(batch, k_privacy::ListBallot::NilBallot) {
            g_counted[b_idx] = k_privacy::count(batch, g_counted[b_idx]);
        }
    }
    let group_tally_ms = t_gt.elapsed().as_secs_f64() * 1000.0;

    // 7. DiverseBJR via k_diverse::shortlist + k_diverse::select
    let t_da = Instant::now();
    let mut d_seen = vec![0u64; n_cols];
    let mut d_agree = vec![0u64; n_cols];
    let mut d_disagree = vec![0u64; n_cols];
    for at in 0..fx.vals.len() {
        let j = fx.col_idx[at] as usize;
        d_seen[j] += 1;
        if fx.vals[at] == 1 { d_agree[j] += 1; } else if fx.vals[at] == -1 { d_disagree[j] += 1; }
    }
    let largest_seen = d_seen.iter().copied().max().unwrap_or(1).max(1);
    let mut col_list = k_diverse::ListColumn::NilColumn;
    for j in (0..n_cols).rev() {
        col_list = k_diverse::ListColumn::ConColumn(
            k_diverse::Column {
                col: j as u64,
                sid: fx.sids[j] as u64,
                allowed: fx.allowed_diverse[j] != 0,
                agrees: d_agree[j],
                disagrees: d_disagree[j],
                seen: d_seen[j],
            },
            Box::new(col_list),
        );
    }
    let rule = k_diverse::Rule {
        crowd: n_rows as u64,
        share: least_share(|t, b| !((t as f64) / (b as f64) < 0.15), largest_seen),
        most: 32,
        least: 3,
    };
    let mut diverse_adt_ms = t_da.elapsed().as_secs_f64() * 1000.0;

    let t_dk1 = Instant::now();
    let stances_list = k_diverse::shortlist(rule, col_list);
    let mut diverse_kernel_ms = t_dk1.elapsed().as_secs_f64() * 1000.0;

    let t_da2 = Instant::now();
    let mut stances = Vec::new();
    let mut sc = &stances_list;
    while let k_diverse::ListStance::ConStance(st, next) = sc { stances.push(*st); sc = next; }
    let words = (n_rows + 31) >> 5;
    let mut agree_idx: Vec<Option<usize>> = vec![None; n_cols];
    let mut disagree_idx: Vec<Option<usize>> = vec![None; n_cols];
    let mut packed: Vec<Vec<u32>> = Vec::with_capacity(stances.len());
    for (o, st) in stances.iter().enumerate() {
        packed.push(vec![0u32; words]);
        if st.agree { agree_idx[st.of.col as usize] = Some(o); }
        else { disagree_idx[st.of.col as usize] = Some(o); }
    }
    for i in 0..n_rows {
        let wi = i >> 5;
        let mask = 1u32 << (i & 31);
        for at in (fx.row_ptr[i] as usize)..(fx.row_ptr[i + 1] as usize) {
            let c = fx.col_idx[at] as usize;
            let target = if fx.vals[at] == 1 { agree_idx[c] } else if fx.vals[at] == -1 { disagree_idx[c] } else { None };
            if let Some(o) = target { packed[o][wi] |= mask; }
        }
    }
    let mut entry_list = k_diverse::ListEntry::NilEntry;
    for o in (0..stances.len()).rev() {
        let mut bl = k_diverse::ListU32::NilU32;
        for &w in packed[o].iter().rev() {
            bl = k_diverse::ListU32::ConU32(w, Box::new(bl));
        }
        entry_list = k_diverse::ListEntry::ConEntry(k_diverse::Entry { stance: stances[o], bits: bl }, Box::new(entry_list));
    }
    let eps_share = least_share(|t, b| 1.0 - (t as f64) / (b as f64) <= 0.55, 2 * largest_seen);
    diverse_adt_ms += t_da2.elapsed().as_secs_f64() * 1000.0;

    let t_dk2 = Instant::now();
    let mut diverse_covered = 0u64;
    let mut diverse_sids = Vec::new();
    if !stances.is_empty() {
        let out = k_diverse::select(n_rows as u64, 5, eps_share, entry_list);
        diverse_covered = out.covered;
        let mut pc = &out.picks;
        while let k_diverse::ListPick::ConPick(pk, next) = pc {
            diverse_sids.push(pk.cand.stance.of.sid);
            pc = next;
        }
    }
    diverse_kernel_ms += t_dk2.elapsed().as_secs_f64() * 1000.0;

    let total_ms = t_all.elapsed().as_secs_f64() * 1000.0;
    RunOut {
        tally_ms, axes_adt_ms, axes_kernel_ms, project_adt_ms, project_kernel_ms,
        chance_deal_kernel_ms, chance_total_ms, kmeans_adt_ms, kmeans_kernel_ms,
        group_tally_ms, diverse_adt_ms, diverse_kernel_ms, total_ms,
        comp1, comp2, k, silhouette, assignments, chance_most, diverse_covered, diverse_sids, stmt_totals,
    }
}

fn median(mut xs: Vec<f64>) -> f64 {
    xs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    xs[xs.len() / 2]
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let fixture_path = &args[1];
    let warmups: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(1);
    let runs: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(7);

    let fx = load_fixture(fixture_path);
    for _ in 0..warmups {
        let _ = run_once(&fx);
    }
    let mut outs = Vec::with_capacity(runs);
    for _ in 0..runs {
        outs.push(run_once(&fx));
    }
    let last = outs.last().unwrap();
    let med = |f: fn(&RunOut) -> f64| median(outs.iter().map(f).collect());

    print!("{{");
    print!("\"runs\":{},", runs);
    print!("\"totalMs\":{:.4},", med(|o| o.total_ms));
    print!("\"tallyMs\":{:.4},", med(|o| o.tally_ms));
    print!("\"axesAdtMs\":{:.4},\"axesKernelMs\":{:.4},\"axesMs\":{:.4},", med(|o| o.axes_adt_ms), med(|o| o.axes_kernel_ms), med(|o| o.axes_adt_ms + o.axes_kernel_ms));
    print!("\"projectAdtMs\":{:.4},\"projectKernelMs\":{:.4},\"projectMs\":{:.4},", med(|o| o.project_adt_ms), med(|o| o.project_kernel_ms), med(|o| o.project_adt_ms + o.project_kernel_ms));
    print!("\"chanceDealKernelMs\":{:.4},\"chanceMs\":{:.4},", med(|o| o.chance_deal_kernel_ms), med(|o| o.chance_total_ms));
    print!("\"kmeansAdtMs\":{:.4},\"kmeansKernelMs\":{:.4},\"kmeansMs\":{:.4},", med(|o| o.kmeans_adt_ms), med(|o| o.kmeans_kernel_ms), med(|o| o.kmeans_adt_ms + o.kmeans_kernel_ms));
    print!("\"groupTallyMs\":{:.4},", med(|o| o.group_tally_ms));
    print!("\"diverseAdtMs\":{:.4},\"diverseKernelMs\":{:.4},\"diverseMs\":{:.4},", med(|o| o.diverse_adt_ms), med(|o| o.diverse_kernel_ms), med(|o| o.diverse_adt_ms + o.diverse_kernel_ms));
    print!("\"adtTotalMs\":{:.4},", med(|o| o.axes_adt_ms + o.project_adt_ms + o.kmeans_adt_ms + o.diverse_adt_ms));
    print!("\"k\":{},\"chanceMost\":{},", last.k, last.chance_most);
    match last.silhouette {
        Some(s) => print!("\"silhouette\":{:.6},", s),
        None => print!("\"silhouette\":null,"),
    }
    print!("\"diverseCovered\":{},", last.diverse_covered);
    print!("\"diverseSids\":[{}],", last.diverse_sids.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(","));
    print!("\"comp1\":[{}],", last.comp1.iter().map(|v| format!("{:.8}", v)).collect::<Vec<_>>().join(","));
    print!("\"comp2\":[{}],", last.comp2.iter().map(|v| format!("{:.8}", v)).collect::<Vec<_>>().join(","));
    print!("\"assignments\":[{}]", last.assignments.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(","));
    println!("}}");
}

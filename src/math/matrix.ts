import type { VoteRow, VoteValue } from "./types";

export interface VoteMatrix {
  /** 納入分群的參與者（投票數達門檻），順序即列順序 */
  pids: string[];
  /** 欄順序對應的 statement id */
  sids: number[];
  /** CSR 列指標（長度 = pids.length + 1） */
  rowPtr: Uint32Array;
  /** CSR 欄索引（每列依欄索引嚴格遞增） */
  colIdx: Uint32Array;
  /** CSR 投票值（-1 | 0 | 1） */
  vals: Int8Array;
  /** 各欄（陳述）在有投票者上的平均值 */
  colMeans: Float64Array;
  /** 各列的實際投票數 */
  voteCounts: Uint32Array;
}

/**
 * 官方 polis 要求參與者至少投 7 票才納入分群（陳述不足 7 則需全投）。
 */
export function inclusionThreshold(nStatements: number): number {
  return Math.max(1, Math.min(7, nStatements));
}

/**
 * 查詢稀疏 CSR 矩陣中第 row 列、第 col 欄於平均插補置中後的值（未投票則回傳 0）。
 */
export function centeredValue(matrix: VoteMatrix, row: number, col: number): number {
  const start = matrix.rowPtr[row]!;
  const end = matrix.rowPtr[row + 1]!;
  let lo = start;
  let hi = end - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const c = matrix.colIdx[mid]!;
    if (c === col) return matrix.vals[mid]! - matrix.colMeans[col]!;
    if (c < col) lo = mid + 1;
    else hi = mid - 1;
  }
  return 0;
}

/**
 * 以精簡 TypedArray CSR 格式建立投票矩陣（零稠密列配置），語意與稠密平均插補置中完全等價：
 * 同 `(pid, sid)` 以最後一次投票為準；僅保留投票數 >= minVotes 的參與者；
 * 欄位依 `sids` 索引嚴格遞增排序以維持決定性浮點加總順序。
 */
export function buildMatrix(votes: VoteRow[], sids: number[], minVotes: number): VoteMatrix {
  const nCols = sids.length;
  const colIndex = new Map<number, number>();
  for (let j = 0; j < nCols; j++) colIndex.set(sids[j]!, j);

  if (votes.length === 0 || nCols === 0) {
    return {
      pids: [],
      sids,
      rowPtr: new Uint32Array(1),
      colIdx: new Uint32Array(0),
      vals: new Int8Array(0),
      colMeans: new Float64Array(nCols),
      voteCounts: new Uint32Array(0),
    };
  }

  // Pass 1: 映射合法投票到暫存 TypedArray 並統計每位參與者的原始出現次數
  const pidMap = new Map<string, number>();
  const allPids: string[] = [];
  const rawCounts: number[] = [];
  const tmpPid = new Uint32Array(votes.length);
  const tmpCol = new Uint32Array(votes.length);
  const tmpVal = new Int8Array(votes.length);
  let validLen = 0;

  for (let idx = 0; idx < votes.length; idx++) {
    const v = votes[idx]!;
    const col = colIndex.get(v.sid);
    if (col === undefined) continue;
    let pIdx = pidMap.get(v.pid);
    if (pIdx === undefined) {
      pIdx = allPids.length;
      pidMap.set(v.pid, pIdx);
      allPids.push(v.pid);
      rawCounts.push(0);
    }
    tmpPid[validLen] = pIdx;
    tmpCol[validLen] = col;
    tmpVal[validLen] = v.value;
    rawCounts[pIdx]!++;
    validLen++;
  }

  const nUniquePids = allPids.length;
  if (nUniquePids === 0) {
    return {
      pids: [],
      sids,
      rowPtr: new Uint32Array(1),
      colIdx: new Uint32Array(0),
      vals: new Int8Array(0),
      colMeans: new Float64Array(nCols),
      voteCounts: new Uint32Array(0),
    };
  }

  // Pass 2: 依參與者群組桶排序，對同列做 O(deg) 去重後篩選 >= minVotes 者
  const bucketOffsets = new Uint32Array(nUniquePids + 1);
  for (let p = 0; p < nUniquePids; p++) {
    bucketOffsets[p + 1] = bucketOffsets[p]! + rawCounts[p]!;
  }
  const writeCursor = new Uint32Array(bucketOffsets);
  const bucketCol = new Uint32Array(validLen);
  const bucketVal = new Int8Array(validLen);
  for (let idx = 0; idx < validLen; idx++) {
    const p = tmpPid[idx]!;
    const pos = writeCursor[p]!;
    writeCursor[p] = pos + 1;
    bucketCol[pos] = tmpCol[idx]!;
    bucketVal[pos] = tmpVal[idx]!;
  }

  // 先用復用印記陣列在各列內部完成去重，統計實際總 nnz 與納入參與者數
  const seenStamp = new Int32Array(nCols).fill(-1);
  const seenPos = new Int32Array(nCols);
  const dedupCounts = new Uint32Array(nUniquePids);
  let keptRows = 0;
  let totalNnz = 0;

  for (let p = 0; p < nUniquePids; p++) {
    const start = bucketOffsets[p]!;
    const end = bucketOffsets[p + 1]!;
    let write = start;
    for (let k = start; k < end; k++) {
      const c = bucketCol[k]!;
      const v = bucketVal[k]!;
      if (seenStamp[c] === p) {
        bucketVal[seenPos[c]!] = v;
      } else {
        seenStamp[c] = p;
        seenPos[c] = write;
        bucketCol[write] = c;
        bucketVal[write] = v;
        write++;
      }
    }
    const uniqueLen = write - start;
    dedupCounts[p] = uniqueLen;
    if (uniqueLen >= minVotes) {
      keptRows++;
      totalNnz += uniqueLen;
    }
  }

  // Pass 3: 寫入最終緊湊 CSR 並對每列依欄索引升冪排序、累加欄總和
  const pids = new Array<string>(keptRows);
  const rowPtr = new Uint32Array(keptRows + 1);
  const colIdx = new Uint32Array(totalNnz);
  const vals = new Int8Array(totalNnz);
  const voteCounts = new Uint32Array(keptRows);
  const colSums = new Float64Array(nCols);
  const colCounts = new Uint32Array(nCols);

  let rowOut = 0;
  let nnzOut = 0;
  for (let p = 0; p < nUniquePids; p++) {
    const len = dedupCounts[p]!;
    if (len < minVotes) continue;
    pids[rowOut] = allPids[p]!;
    voteCounts[rowOut] = len;
    rowPtr[rowOut] = nnzOut;

    const srcStart = bucketOffsets[p]!;
    for (let k = 0; k < len; k++) {
      const c = bucketCol[srcStart + k]!;
      const v = bucketVal[srcStart + k]!;
      colIdx[nnzOut + k] = c;
      vals[nnzOut + k] = v;
      colSums[c]! += v;
      colCounts[c]!++;
    }

    // 依欄索引升冪排序該列區間
    sortRowByCol(colIdx, vals, nnzOut, nnzOut + len);

    rowOut++;
    nnzOut += len;
  }
  rowPtr[keptRows] = nnzOut;

  const colMeans = new Float64Array(nCols);
  for (let j = 0; j < nCols; j++) {
    const cnt = colCounts[j]!;
    colMeans[j] = cnt > 0 ? colSums[j]! / cnt : 0;
  }

  return { pids, sids, rowPtr, colIdx, vals, colMeans, voteCounts };
}

function sortRowByCol(colIdx: Uint32Array, vals: Int8Array, start: number, end: number): void {
  if (end - start <= 1) return;
  quicksortRow(colIdx, vals, start, end - 1);
}

function quicksortRow(colIdx: Uint32Array, vals: Int8Array, lo: number, hi: number): void {
  while (lo < hi) {
    if (hi - lo < 32) {
      for (let i = lo + 1; i <= hi; i++) {
        const c = colIdx[i]!;
        const v = vals[i]!;
        let j = i - 1;
        while (j >= lo && colIdx[j]! > c) {
          colIdx[j + 1] = colIdx[j]!;
          vals[j + 1] = vals[j]!;
          j--;
        }
        colIdx[j + 1] = c;
        vals[j + 1] = v;
      }
      return;
    }
    const mid = (lo + hi) >>> 1;
    const pivot = colIdx[mid]!;
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (colIdx[i]! < pivot) i++;
      while (colIdx[j]! > pivot) j--;
      if (i <= j) {
        const tc = colIdx[i]!;
        colIdx[i] = colIdx[j]!;
        colIdx[j] = tc;
        const tv = vals[i]!;
        vals[i] = vals[j]!;
        vals[j] = tv;
        i++;
        j--;
      }
    }
    if (j - lo < hi - i) {
      if (lo < j) quicksortRow(colIdx, vals, lo, j);
      lo = i;
    } else {
      if (i < hi) quicksortRow(colIdx, vals, i, hi);
      hi = j;
    }
  }
}

export type { VoteValue };

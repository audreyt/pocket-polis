// Pure zero-dependency QR Code generator (ISO/IEC 18004, Byte mode, ECC Level M, Versions 1–10).

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Version 1..10, ECC Level M: [totalCodewords, ecPerBlock, [[numBlocks, dataCodewords], ...], alignmentCenters]
const VERSION_SPEC_M = [
  null,
  [26, 10, [[1, 16]], []],
  [44, 16, [[1, 28]], [6, 18]],
  [70, 26, [[1, 44]], [6, 22]],
  [100, 18, [[2, 32]], [6, 26]],
  [134, 24, [[2, 43]], [6, 30]],
  [172, 16, [[4, 27]], [6, 34]],
  [196, 18, [[4, 31]], [6, 22, 38]],
  [242, 22, [[2, 38], [2, 39]], [6, 24, 42]],
  [292, 22, [[3, 36], [2, 37]], [6, 26, 46]],
  [346, 26, [[4, 43], [1, 44]], [6, 28, 50]],
];

function encodeDataCodewords(bytes, version) {
  const [, ecPerBlock, blockGroups] = VERSION_SPEC_M[version];
  let totalDataBytes = 0;
  for (const [count, dc] of blockGroups) totalDataBytes += count * dc;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Byte mode indicator (0100) + char count (8 bits for V1–9, 16 bits for V10+)
  pushBits(0b0100, 4);
  pushBits(bytes.length, version >= 10 ? 16 : 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalDataBytes * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
    codewords.push(byte);
  }
  const padBytes = [0xec, 0x11];
  for (let idx = 0; codewords.length < totalDataBytes; idx++) {
    codewords.push(padBytes[idx % 2]);
  }

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const [count, dc] of blockGroups) {
    for (let i = 0; i < count; i++) {
      const slice = Uint8Array.from(codewords.slice(offset, offset + dc));
      offset += dc;
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, ecPerBlock));
    }
  }

  const interleaved = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) interleaved.push(block[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const block of ecBlocks) interleaved.push(block[i]);
  }
  return interleaved;
}

function bchFormatInfo(mask) {
  // ECC Level M = 0b00, combined 5-bit data = (0b00 << 3) | mask = mask
  const data = mask & 0x7;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionInfo(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0,
  (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0,
];

function buildBaseMatrix(version) {
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Int8Array(size));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setModule = (r, c, dark) => {
    grid[r][c] = dark ? 1 : 0;
    reserved[r][c] = 1;
  };

  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setModule(r, c, inOuter && (isBorder || isCenter));
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment patterns
  const centers = VERSION_SPEC_M[version][3];
  for (const r0 of centers) {
    for (const c0 of centers) {
      if ((r0 < 9 && c0 < 9) || (r0 < 9 && c0 >= size - 8) || (r0 >= size - 8 && c0 < 9)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setModule(r0 + dr, c0 + dc, dark);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    if (!reserved[6][i]) setModule(6, i, dark);
    if (!reserved[i][6]) setModule(i, 6, dark);
  }

  // Dark module + reserve format info areas
  setModule(size - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (!reserved[8][i]) reserved[8][i] = 1;
    if (!reserved[i][8]) reserved[i][8] = 1;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = 1;
    reserved[size - 1 - i][8] = 1;
  }

  // Version info (V7+)
  if (version >= 7) {
    const vInfo = bchVersionInfo(version);
    for (let i = 0; i < 18; i++) {
      const bit = Boolean((vInfo >>> i) & 1);
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setModule(r, c, bit);
      setModule(c, r, bit);
    }
  }

  return { size, grid, reserved };
}

function applyFormatAndMask(base, codewords, maskId) {
  const { size, grid, reserved } = base;
  const mat = grid.map((row) => Int8Array.from(row));

  // Place data bits in zigzag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  const maskFn = MASK_FNS[maskId];

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const up = ((right + 1) & 2) === 0;
      const r = up ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (reserved[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        if (maskFn(r, c)) bit ^= 1;
        mat[r][c] = bit;
      }
    }
  }

  const fmt = bchFormatInfo(maskId);
  // ISO/IEC 18004 Fig. 25: bit 14 (MSB) -> bit 0 (LSB)
  const copy1Coords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const copy2Coords = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
    [size - 5, 8], [size - 6, 8], [size - 7, 8], [8, size - 8],
    [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4],
    [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  for (let idx = 0; idx < 15; idx++) {
    const bit = (fmt >>> (14 - idx)) & 1;
    const [r1, c1] = copy1Coords[idx];
    const [r2, c2] = copy2Coords[idx];
    mat[r1][c1] = bit;
    mat[r2][c2] = bit;
  }

  return mat;
}

function penaltyScore(mat) {
  const n = mat.length;
  let score = 0;

  // N1: 5+ consecutive same-color modules
  for (let r = 0; r < n; r++) {
    let runRow = 1;
    let runCol = 1;
    for (let c = 1; c < n; c++) {
      if (mat[r][c] === mat[r][c - 1]) runRow++;
      else {
        if (runRow >= 5) score += 3 + (runRow - 5);
        runRow = 1;
      }
      if (mat[c][r] === mat[c - 1][r]) runCol++;
      else {
        if (runCol >= 5) score += 3 + (runCol - 5);
        runCol = 1;
      }
    }
    if (runRow >= 5) score += 3 + (runRow - 5);
    if (runCol >= 5) score += 3 + (runCol - 5);
  }

  // N2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = mat[r][c];
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
    }
  }

  // N3: 1:1:3:1:1 finder-like patterns with 4 light modules on either side
  const isFinderLike = (arr, start) => {
    // 1,0,1,1,1,0,1 (7 modules) preceded or followed by 0,0,0,0
    if (
      arr[start] === 1 &&
      arr[start + 1] === 0 &&
      arr[start + 2] === 1 &&
      arr[start + 3] === 1 &&
      arr[start + 4] === 1 &&
      arr[start + 5] === 0 &&
      arr[start + 6] === 1
    ) {
      const left4 =
        start >= 4 && arr[start - 1] === 0 && arr[start - 2] === 0 && arr[start - 3] === 0 && arr[start - 4] === 0;
      const right4 =
        start + 10 < arr.length &&
        arr[start + 7] === 0 &&
        arr[start + 8] === 0 &&
        arr[start + 9] === 0 &&
        arr[start + 10] === 0;
      return left4 || right4;
    }
    return false;
  };

  const colBuf = new Int8Array(n);
  for (let r = 0; r < n; r++) {
    const row = mat[r];
    for (let c = 0; c <= n - 7; c++) {
      if (isFinderLike(row, c)) score += 40;
    }
    for (let i = 0; i < n; i++) colBuf[i] = mat[i][r];
    for (let c = 0; c <= n - 7; c++) {
      if (isFinderLike(colBuf, c)) score += 40;
    }
  }

  // N4: dark ratio deviation from 50%
  let darkCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) darkCount += mat[r][c];
  }
  const pct = (darkCount * 100) / (n * n);
  const prev5 = Math.floor(pct / 5) * 5;
  const next5 = Math.ceil(pct / 5) * 5;
  score += Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5) * 10;

  return score;
}

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  let version = -1;
  for (let v = 1; v < VERSION_SPEC_M.length; v++) {
    let dataCap = 0;
    for (const [cnt, dc] of VERSION_SPEC_M[v][2]) dataCap += cnt * dc;
    const headerBits = v >= 10 ? 20 : 12;
    if (bytes.length * 8 + headerBits <= dataCap * 8) {
      version = v;
      break;
    }
  }
  if (version === -1) {
    throw new Error("URL exceeds QR v10-M capacity");
  }

  const codewords = encodeDataCodewords(bytes, version);
  const base = buildBaseMatrix(version);

  let bestMat = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const mat = applyFormatAndMask(base, codewords, mask);
    const s = penaltyScore(mat);
    if (s < bestScore) {
      bestScore = s;
      bestMat = mat;
    }
  }

  return {
    version,
    size: base.size,
    modules: bestMat,
  };
}

export function qrSvgPath(modules, quietZone = 4) {
  const n = modules.length;
  let d = "";
  for (let r = 0; r < n; r++) {
    const row = modules[r];
    let c = 0;
    while (c < n) {
      if (row[c] === 1) {
        let run = 1;
        while (c + run < n && row[c + run] === 1) run++;
        d += `M${c + quietZone} ${r + quietZone}h${run}v1h-${run}z`;
        c += run;
      } else {
        c++;
      }
    }
  }
  return d;
}

export function qrSvgString(text, quietZone = 4) {
  const { size, modules } = encodeQrMatrix(text);
  const total = size + quietZone * 2;
  const path = qrSvgPath(modules, quietZone);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${path}" fill="#101828"/></svg>`;
}

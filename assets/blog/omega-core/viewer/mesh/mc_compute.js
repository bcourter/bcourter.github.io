// Client-side marching cubes via WebGPU compute, with Z-slab streaming.
// Designed to scale to ~1GB STL output without holding the full grid or
// triangle list in memory at once.
//
// Watertightness:
//   - Each edge crossing produces a vertex via linear interpolation of its
//     two corner positions and SDF values. Adjacent cells sharing an edge
//     evaluate the SAME corner positions (identical f32 inputs to identical
//     f32 outputs), so they emit identical vertex coordinates. The mesh
//     is closed even though vertices are duplicated.
//
// Topology resolution (MC33-style face disambiguation):
//   - After standard table lookup, each cell checks all 6 cube faces for
//     the alternating-sign pattern that signals ambiguity. For each
//     ambiguous face, the asymptotic decider — saddle =
//     (sa*sc - sb*sd) / (sa - sb + sc - sd) — picks the topologically
//     correct diagonal. If the standard table's diagonal disagrees with
//     the decider, the two face triangles are re-paired to flip the
//     diagonal. This eliminates the most common non-manifold edges
//     (single-face ambiguity in cases 3, 6, 7, 10, 12).
//
// Streaming:
//   - The grid is processed in Z-slabs sized to keep each slab triangle
//     buffer under the device's maxStorageBufferBindingSize. Triangles
//     are read back per slab and appended to a growing binary STL.

import { EDGE_TABLE, TRI_TABLE, CORNER_OFFSETS, EDGE_CORNERS } from "./mc_tables.js";
import { visArrayDeclWGSL, visAssignWGSL } from "../render/gsl-visibility.js";

const DEFAULT_MAX_SLAB_TRI_BYTES = 64 * 1024 * 1024;    // soft target
const TRI_BYTES = 48;                                   // 3 vec3 × 16B
const MAX_SLAB_DEPTH = 32;

// 6 cube faces in cyclic corner order (a, b, c, d) — a&c form one diagonal,
// b&d the other. Used for asymptotic decider face disambiguation.
const FACE_CORNERS = [
  [0, 1, 2, 3],   // bottom (z=0)
  [4, 5, 6, 7],   // top    (z=1)
  [0, 1, 5, 4],   // front  (y=0)
  [3, 2, 6, 7],   // back   (y=1)
  [0, 4, 7, 3],   // left   (x=0)
  [1, 2, 6, 5],   // right  (x=1)
];

// Edges between consecutive face corners (a-b, b-c, c-d, d-a).
const FACE_EDGES = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [0, 9, 4, 8],
  [2, 10, 6, 11],
  [8, 7, 11, 3],
  [1, 10, 5, 9],
];

// ── Baked SDF grids (bvhSdf / vdbSdf) ──
//
// A program that turns an imported body into a field carries its samples as a
// baked grid, which the shader reads through a texture+sampler pair per slot.
// The render path binds those on the renderer's device; the compute mesher
// runs on its own device, where none of that exists, so it uploads the same
// decoded samples again and binds them itself. Bindings 0..3 are taken, so the
// slots start at 4, two apiece.
const SDF_SLOT_BINDING_BASE = 4;

// Slots the shader actually reads, in ascending order. Binding what the shader
// names — rather than everything the scene happens to hold — keeps the two in
// step even if a leaf's slot numbering differs from the preview's.
export function referencedSdfSlots(wgslCode) {
  const slots = new Set();
  for (const m of String(wgslCode).matchAll(/\bsdfTex(\d+)\b/g)) slots.add(parseInt(m[1], 10));
  return [...slots].sort((a, b) => a - b);
}

function sdfSlotGrid(sdfCtx, slot) {
  const grid = (sdfCtx.meshSdfGrids || []).find((g) => g.slot === slot);
  if (!grid) {
    throw new Error(
      `the baked SDF grid for slot ${slot} is not available in the browser`);
  }
  return grid;
}

// Declarations for the slots, and the arguments to pass at the call site. The
// bbox pair is constant per slot, so it goes in as a literal rather than a
// uniform.
export function buildSdfSlotWGSL(sdfCtx) {
  const slots = referencedSdfSlots(sdfCtx.sdfWGSL);
  const decls = [];
  const args = [];
  slots.forEach((slot, i) => {
    const g = sdfSlotGrid(sdfCtx, slot);
    const binding = SDF_SLOT_BINDING_BASE + i * 2;
    decls.push(`@group(0) @binding(${binding}) var sdfTex${slot}: texture_3d<f32>;`);
    decls.push(`@group(0) @binding(${binding + 1}) var sdfSmp${slot}: sampler;`);
    const v3 = (a) => `vec3<f32>(${a[0]}, ${a[1]}, ${a[2]})`;
    args.push(`sdfTex${slot}`, `sdfSmp${slot}`, v3(g.bboxMin), v3(g.bboxSize));
  });
  return {
    declsWGSL: decls.join("\n"),
    argsWGSL: args.length > 0 ? ", " + args.join(", ") : "",
    slots,
  };
}

// Upload each slot's samples to the compute device. r16float is filterable
// everywhere WebGPU is, which is why the bake ships half-floats.
export function createSdfSlotResources(device, sdfCtx, slots) {
  const textures = [];
  const entries = [];
  slots.forEach((slot, i) => {
    const g = sdfSlotGrid(sdfCtx, slot);
    const [nx, ny, nz] = g.dims;
    const texture = device.createTexture({
      size: [nx, ny, nz],
      dimension: "3d",
      format: "r16float",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture(
      { texture },
      g.values,
      { bytesPerRow: nx * 2, rowsPerImage: ny },
      [nx, ny, nz],
    );
    const sampler = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
      addressModeW: "clamp-to-edge",
    });
    const binding = SDF_SLOT_BINDING_BASE + i * 2;
    textures.push(texture);
    entries.push({ binding, resource: texture.createView({ dimension: "3d" }) });
    entries.push({ binding: binding + 1, resource: sampler });
  });
  return { textures, entries };
}

function buildComputeWGSL(sdfCtx) {
  const sdfSlots = buildSdfSlotWGSL(sdfCtx);
  // Inline EDGE_TABLE and TRI_TABLE as const arrays. WGSL accepts large
  // const-expression arrays in modern implementations.
  const edgeTableLits = Array.from(EDGE_TABLE).map((v) => `${v}u`).join(", ");
  const triTableLits = Array.from(TRI_TABLE).map((v) => `${v}`).join(", ");
  const cornerOffsetLits = (() => {
    const lines = [];
    for (let i = 0; i < 8; i++) {
      const x = CORNER_OFFSETS[i * 3];
      const y = CORNER_OFFSETS[i * 3 + 1];
      const z = CORNER_OFFSETS[i * 3 + 2];
      lines.push(`vec3<u32>(${x}u, ${y}u, ${z}u)`);
    }
    return lines.join(", ");
  })();
  const edgeCornerLits = (() => {
    const lines = [];
    for (let i = 0; i < 12; i++) {
      const a = EDGE_CORNERS[i * 2];
      const b = EDGE_CORNERS[i * 2 + 1];
      lines.push(`vec2<u32>(${a}u, ${b}u)`);
    }
    return lines.join(", ");
  })();

  const visPrivate = visArrayDeclWGSL(sdfCtx.shapeCount);
  const visLoad = Array.from({ length: sdfCtx.shapeCount },
    (_, i) => `  if (${i}u < params.visCount) { ${visAssignWGSL(i, `visFlags[${i}u]`)} }`).join("\n");

  // Face data for MC33 disambiguation: corners (a,b,c,d) and edges (a-b, b-c, c-d, d-a).
  const faceCornerLits = FACE_CORNERS.map(([a, b, c, d]) =>
    `vec4<u32>(${a}u, ${b}u, ${c}u, ${d}u)`).join(", ");
  const faceEdgeLits = FACE_EDGES.map(([a, b, c, d]) =>
    `vec4<u32>(${a}u, ${b}u, ${c}u, ${d}u)`).join(", ");

  return `
${sdfCtx.shapeStructWGSL}
${visPrivate}
var<private> gsl_fieldFilterIdx: u32 = 0u;
var<private> gsl_pw: f32 = 0.0;
${sdfCtx.isShapeVisibleWGSL}
${sdfCtx.gslMinWGSL}
${sdfCtx.sdfWGSL}

const EDGE_TABLE: array<u32, 256> = array<u32, 256>(${edgeTableLits});
const TRI_TABLE: array<i32, 4096> = array<i32, 4096>(${triTableLits});
const CORNER_OFFSETS: array<vec3<u32>, 8> = array<vec3<u32>, 8>(${cornerOffsetLits});
const EDGE_CORNERS: array<vec2<u32>, 12> = array<vec2<u32>, 12>(${edgeCornerLits});
const FACE_CORNERS: array<vec4<u32>, 6> = array<vec4<u32>, 6>(${faceCornerLits});
const FACE_EDGES: array<vec4<u32>, 6> = array<vec4<u32>, 6>(${faceEdgeLits});

struct Params {
  origin: vec3<f32>,
  step: f32,
  gridN: u32,        // total cells per axis (gridN+1 corners per axis)
  slabZStart: u32,   // first cell Z index in this slab
  slabDepth: u32,    // number of cells in this slab along Z
  visCount: u32,
  time: f32,
  triCap: u32,
  _pad: vec2<u32>,
};

struct Triangle {
  v0: vec3<f32>,
  v1: vec3<f32>,
  v2: vec3<f32>,
};

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> visFlags: array<f32>;
@group(0) @binding(2) var<storage, read_write> counter: atomic<u32>;
@group(0) @binding(3) var<storage, read_write> triBuf: array<Triangle>;
${sdfSlots.declsWGSL}

fn loadVis() {
${visLoad}
}

fn cornerWorld(cellOrigin: vec3<u32>, ci: u32) -> vec3<f32> {
  let off = CORNER_OFFSETS[ci];
  let absIdx = cellOrigin + off;
  return params.origin + vec3<f32>(absIdx) * params.step;
}

fn cornerSDF(p: vec3<f32>) -> f32 {
  // sdShape's signature carries one extra param per slider literal
  // lifted by the canvas agent. Append current slider values as inline
  // float literals — the compute shader doesn't have access to TSL
  // uniforms, but it's one-shot, so a snapshot is fine.
  return sdShape(p, params.time${sdfCtx.getSliderArgsWGSL ? sdfCtx.getSliderArgsWGSL() : ''}${sdfSlots.argsWGSL}).distance;
}

fn vertOnEdge(p0: vec3<f32>, p1: vec3<f32>, d0: f32, d1: f32) -> vec3<f32> {
  let denom = d0 - d1;
  // If denom is near-zero, fall back to midpoint to avoid NaN.
  let t = select(0.5, d0 / denom, abs(denom) > 1e-12);
  return p0 + t * (p1 - p0);
}

fn isDegenerate(a: vec3<f32>, b: vec3<f32>, c: vec3<f32>) -> bool {
  let e1 = b - a;
  let e2 = c - a;
  let e3 = c - b;
  let lim2 = 1e-14;
  return dot(e1, e1) < lim2 || dot(e2, e2) < lim2 || dot(e3, e3) < lim2;
}

fn edgeOnFace(e: u32, fe: vec4<u32>) -> bool {
  return e == fe.x || e == fe.y || e == fe.z || e == fe.w;
}

fn triOnFace(t: vec3<u32>, fe: vec4<u32>) -> bool {
  return edgeOnFace(t.x, fe) && edgeOnFace(t.y, fe) && edgeOnFace(t.z, fe);
}

// Returns the count of the value v in triple t.
fn countIn(t: vec3<u32>, v: u32) -> u32 {
  var n: u32 = 0u;
  if (t.x == v) { n = n + 1u; }
  if (t.y == v) { n = n + 1u; }
  if (t.z == v) { n = n + 1u; }
  return n;
}

// Component-by-index of a vec3<u32>. Defensive: avoids relying on dynamic
// vec3 indexing portability across WGSL implementations.
fn vc3(v: vec3<u32>, i: u32) -> u32 {
  switch i {
    case 0u: { return v.x; }
    case 1u: { return v.y; }
    default: { return v.z; }
  }
}

@compute @workgroup_size(4, 4, 4)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.gridN || gid.y >= params.gridN || gid.z >= params.slabDepth) { return; }
  loadVis();

  let cellOrigin = vec3<u32>(gid.x, gid.y, params.slabZStart + gid.z);

  // Evaluate SDF at 8 corners.
  var pos: array<vec3<f32>, 8>;
  var sd: array<f32, 8>;
  for (var i: u32 = 0u; i < 8u; i = i + 1u) {
    pos[i] = cornerWorld(cellOrigin, i);
    sd[i] = cornerSDF(pos[i]);
  }

  // Build the case index from the 8 corner signs (sd < 0 = inside).
  var caseIdx: u32 = 0u;
  for (var i: u32 = 0u; i < 8u; i = i + 1u) {
    if (sd[i] < 0.0) { caseIdx = caseIdx | (1u << i); }
  }

  let edgeMask = EDGE_TABLE[caseIdx];
  if (edgeMask == 0u) { return; }

  // Compute interpolated vertex per active edge.
  var edgeVerts: array<vec3<f32>, 12>;
  for (var e: u32 = 0u; e < 12u; e = e + 1u) {
    if ((edgeMask & (1u << e)) != 0u) {
      let ec = EDGE_CORNERS[e];
      edgeVerts[e] = vertOnEdge(pos[ec.x], pos[ec.y], sd[ec.x], sd[ec.y]);
    }
  }

  // Load up to 5 triangles into a local array as (edge, edge, edge) triples.
  var localTris: array<vec3<u32>, 5>;
  var triCount: u32 = 0u;
  let row = caseIdx * 16u;
  for (var i: u32 = 0u; i < 15u; i = i + 3u) {
    let a = TRI_TABLE[row + i];
    if (a < 0) { break; }
    let b = TRI_TABLE[row + i + 1u];
    let c = TRI_TABLE[row + i + 2u];
    localTris[triCount] = vec3<u32>(u32(a), u32(b), u32(c));
    triCount = triCount + 1u;
  }

  // MC33 face disambiguation via asymptotic decider.
  // For each cube face whose corners alternate sign, compute the saddle
  // value and re-pair the two face triangles if the standard table's
  // diagonal disagrees with the decider.
  for (var f: u32 = 0u; f < 6u; f = f + 1u) {
    let fc = FACE_CORNERS[f];
    let sa = sd[fc.x]; let sb = sd[fc.y]; let sc = sd[fc.z]; let sd_ = sd[fc.w];
    let posA = sa > 0.0; let posB = sb > 0.0; let posC = sc > 0.0; let posD = sd_ > 0.0;
    // Ambiguous iff a&c same sign, b&d same sign, a&b different signs.
    let ambiguous = (posA == posC) && (posB == posD) && (posA != posB);
    if (!ambiguous) { continue; }

    let denom = sa - sb + sc - sd_;
    if (abs(denom) < 1e-12) { continue; }
    let saddle = (sa * sc - sb * sd_) / denom;
    // Decider: if saddle has same sign as a (and c), the a-c diagonal is "joined"
    // (i.e., positive corners stay connected through the face).
    let deciderJoinsAC = (saddle > 0.0) == posA;

    // Find the (at most 2) triangles whose 3 edges all lie on this face.
    let fe = FACE_EDGES[f];
    var faceIdx0: u32 = 99u; var faceIdx1: u32 = 99u;
    var nFace: u32 = 0u;
    for (var i: u32 = 0u; i < triCount; i = i + 1u) {
      if (triOnFace(localTris[i], fe)) {
        if (nFace == 0u) { faceIdx0 = i; } else if (nFace == 1u) { faceIdx1 = i; }
        nFace = nFace + 1u;
      }
    }
    if (nFace != 2u) { continue; }

    let t0 = localTris[faceIdx0];
    let t1 = localTris[faceIdx1];
    // Shared edge of the triangle pair = current diagonal endpoints.
    var sharedA: u32 = 99u; var sharedB: u32 = 99u;
    for (var i: u32 = 0u; i < 3u; i = i + 1u) {
      let v = vc3(t0, i);
      if (countIn(t1, v) > 0u) {
        if (sharedA == 99u) { sharedA = v; } else if (sharedB == 99u) { sharedB = v; }
      }
    }
    if (sharedA == 99u || sharedB == 99u) { continue; }

    // Current diagonal joins a-c if shared endpoints are face edges (a-b) and (c-d),
    // i.e. fe.x and fe.z (since those edges sit between corners a-b and c-d, which
    // are on opposite sides of the a-c diagonal of the quad of intersection points).
    let acDiagEdges = (sharedA == fe.x && sharedB == fe.z) || (sharedA == fe.z && sharedB == fe.x);
    let bdDiagEdges = (sharedA == fe.y && sharedB == fe.w) || (sharedA == fe.w && sharedB == fe.y);
    if (!acDiagEdges && !bdDiagEdges) { continue; }
    let currentJoinsAC = acDiagEdges;

    if (currentJoinsAC == deciderJoinsAC) { continue; }

    // Find the two unshared vertices.
    var u0: u32 = 99u; var u1: u32 = 99u;
    for (var i: u32 = 0u; i < 3u; i = i + 1u) {
      let v = vc3(t0, i);
      if (v != sharedA && v != sharedB) { u0 = v; }
    }
    for (var i: u32 = 0u; i < 3u; i = i + 1u) {
      let v = vc3(t1, i);
      if (v != sharedA && v != sharedB) { u1 = v; }
    }
    if (u0 == 99u || u1 == 99u) { continue; }

    // Re-pair to flip the diagonal from (sharedA, sharedB) to (u0, u1).
    localTris[faceIdx0] = vec3<u32>(sharedA, u0, u1);
    localTris[faceIdx1] = vec3<u32>(sharedB, u1, u0);
  }

  // Emit final triangles, swapping the last two vertices of each: with our
  // sign convention (sd < 0 = inside) the table order winds them inward, and
  // the STL writer takes the facet normal straight from the vertex order.
  // Measured against the server export of the same sphere — that path is
  // 100% outward, this one was 100% inward before the swap.
  for (var i: u32 = 0u; i < triCount; i = i + 1u) {
    let t = localTris[i];
    let va = edgeVerts[t.x];
    let vb = edgeVerts[t.z];
    let vc = edgeVerts[t.y];
    if (isDegenerate(va, vb, vc)) { continue; }

    let slot = atomicAdd(&counter, 1u);
    if (slot >= params.triCap) { return; }
    triBuf[slot].v0 = va;
    triBuf[slot].v1 = vb;
    triBuf[slot].v2 = vc;
  }
}
`;
}

function chooseSlabDepth(gridN, deviceLimit) {
  const bytesPerLayer = gridN * gridN * 5 * TRI_BYTES;
  // The slab triangle buffer is bound as a single storage buffer, so it must
  // fit under maxStorageBufferBindingSize. Leave headroom for buffer overhead.
  const hardCap = Math.max(0, (deviceLimit || (128 * 1024 * 1024)) - 4096);
  const cap = Math.min(DEFAULT_MAX_SLAB_TRI_BYTES, hardCap);
  const maxByCap = Math.max(1, Math.floor(cap / bytesPerLayer));
  return Math.min(MAX_SLAB_DEPTH, maxByCap);
}

function buildParamsBuffer(device, opts) {
  // 64 bytes total to match WGSL alignment for vec3 + scalars.
  const buf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const ab = new ArrayBuffer(64);
  const f = new Float32Array(ab);
  const u = new Uint32Array(ab);
  f[0] = opts.origin[0]; f[1] = opts.origin[1]; f[2] = opts.origin[2];
  f[3] = opts.step;
  u[4] = opts.gridN;
  u[5] = opts.slabZStart;
  u[6] = opts.slabDepth;
  u[7] = opts.visCount;
  f[8] = opts.time;
  u[9] = opts.triCap;
  device.queue.writeBuffer(buf, 0, ab);
  return buf;
}

// Spatial-hash vertex welder. Quantizes each input position to an epsilon grid
// and remembers the first bit-pattern that lands in each bucket as the canonical
// position. Subsequent vertices in the same bucket are rewritten to the canonical
// bit-pattern before STL emission, so coincident vertices computed by different
// cells (with slightly different f32 rounding due to argument order in vertOnEdge)
// converge to a single shared bit-pattern. This is what MeshLab needs to weld
// cleanly and report manifoldness correctly.
//
// Implemented as an open-addressing (linear-probe) hash table over typed arrays
// so it scales beyond JS Map's ~2^24 size limit (which 4096-resolution exports
// blow past).
class VertexWelder {
  constructor(epsilon) {
    this.invEps = 1 / epsilon;
    this._initBuckets(1 << 16);          // 64k initial buckets
    this._initVertices(1 << 14);         // 16k initial vertex pool
    this.count = 0;                      // unique vertex count
    this.size = 0;                       // entries in hash table (== count)
  }
  _initBuckets(cap) {
    this.capacity = cap;
    this.mask = cap - 1;
    this.keyX = new Int32Array(cap);
    this.keyY = new Int32Array(cap);
    this.keyZ = new Int32Array(cap);
    this.idx = new Int32Array(cap).fill(-1);
  }
  _initVertices(cap) {
    this.vbuf = new Float32Array(cap * 3);
    this.vcap = cap;
  }
  _growBuckets() {
    const oldCap = this.capacity;
    const oldKX = this.keyX, oldKY = this.keyY, oldKZ = this.keyZ, oldIdx = this.idx;
    this._initBuckets(oldCap * 2);
    for (let i = 0; i < oldCap; i++) {
      if (oldIdx[i] !== -1) {
        let b = this._hash(oldKX[i], oldKY[i], oldKZ[i]);
        while (this.idx[b] !== -1) b = (b + 1) & this.mask;
        this.keyX[b] = oldKX[i];
        this.keyY[b] = oldKY[i];
        this.keyZ[b] = oldKZ[i];
        this.idx[b] = oldIdx[i];
      }
    }
  }
  _growVertices() {
    const newBuf = new Float32Array(this.vbuf.length * 2);
    newBuf.set(this.vbuf);
    this.vbuf = newBuf;
    this.vcap *= 2;
  }
  _hash(qx, qy, qz) {
    // Multiplicative hash with large primes; XOR-shift finalize.
    let h = (qx * 73856093) ^ (qy * 19349663) ^ (qz * 83492791);
    h = (h ^ (h >>> 16)) | 0;
    return h & this.mask;
  }
  canonical(x, y, z) {
    const qx = Math.round(x * this.invEps);
    const qy = Math.round(y * this.invEps);
    const qz = Math.round(z * this.invEps);
    if (this.size * 2 >= this.capacity) this._growBuckets();
    let b = this._hash(qx, qy, qz);
    const idxArr = this.idx, kxArr = this.keyX, kyArr = this.keyY, kzArr = this.keyZ;
    const mask = this.mask;
    while (true) {
      const stored = idxArr[b];
      if (stored === -1) {
        // Insert new canonical at this bucket.
        if (this.count >= this.vcap) this._growVertices();
        const newIdx = this.count++;
        const off = newIdx * 3;
        this.vbuf[off] = x;
        this.vbuf[off + 1] = y;
        this.vbuf[off + 2] = z;
        kxArr[b] = qx; kyArr[b] = qy; kzArr[b] = qz;
        idxArr[b] = newIdx;
        this.size++;
        return [x, y, z];
      }
      if (kxArr[b] === qx && kyArr[b] === qy && kzArr[b] === qz) {
        const off = stored * 3;
        return [this.vbuf[off], this.vbuf[off + 1], this.vbuf[off + 2]];
      }
      b = (b + 1) & mask;
    }
  }
  get vertexCount() { return this.count; }
}

function appendStlChunk(stlChunks, triangleData, triCount, welder) {
  // Convert WGSL-padded triangle layout (stride 48 B = 3 × vec4) to STL binary:
  // 12 B normal + 36 B (3 × 12 B vertices) + 2 B attr = 50 B.
  const out = new Uint8Array(triCount * 50);
  const dv = new DataView(out.buffer);
  const f = triangleData;
  for (let t = 0; t < triCount; t++) {
    const ti = t * 12;
    const [ax, ay, az] = welder.canonical(f[ti + 0], f[ti + 1], f[ti + 2]);
    const [bx, by, bz] = welder.canonical(f[ti + 4], f[ti + 5], f[ti + 6]);
    const [cx, cy, cz] = welder.canonical(f[ti + 8], f[ti + 9], f[ti + 10]);

    // Face normal from edges (computed from canonical positions for consistency).
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen; ny /= nLen; nz /= nLen;

    const off = t * 50;
    dv.setFloat32(off + 0, nx, true);
    dv.setFloat32(off + 4, ny, true);
    dv.setFloat32(off + 8, nz, true);
    dv.setFloat32(off + 12, ax, true);
    dv.setFloat32(off + 16, ay, true);
    dv.setFloat32(off + 20, az, true);
    dv.setFloat32(off + 24, bx, true);
    dv.setFloat32(off + 28, by, true);
    dv.setFloat32(off + 32, bz, true);
    dv.setFloat32(off + 36, cx, true);
    dv.setFloat32(off + 40, cy, true);
    dv.setFloat32(off + 44, cz, true);
    // attr bytes left zero.
  }
  stlChunks.push(out);
}

function finalizeStl(stlChunks, totalTriangles) {
  let totalBytes = 84;
  for (const c of stlChunks) totalBytes += c.byteLength;
  const out = new Uint8Array(totalBytes);
  // 80-byte header (zeroed by default).
  const dv = new DataView(out.buffer);
  dv.setUint32(80, totalTriangles, true);
  let off = 84;
  for (const c of stlChunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out.buffer;
}

export async function runMarchingCubes({ device, sdfCtx, bbox, resolution, visibleShapes, onProgress }) {
  if (!device || !sdfCtx || !bbox) throw new Error("runMarchingCubes: missing inputs");
  const gridN = Math.max(8, Math.min(resolution | 0, 4096));   // safety clamp
  const deviceMaxBinding = device.limits?.maxStorageBufferBindingSize ?? (128 * 1024 * 1024);
  const slabDepth = chooseSlabDepth(gridN, deviceMaxBinding);
  const span = bbox.max[0] - bbox.min[0];
  const step = span / gridN;
  const origin = bbox.min;

  // Visibility flags
  const visFlags = sdfCtx.getVisibilityFlags();
  if (visibleShapes) {
    visFlags.fill(0);
    for (const idx of visibleShapes) {
      if (idx >= 1 && idx <= sdfCtx.shapeCount) visFlags[idx - 1] = 1;
    }
  }
  const visCount = visFlags.length;

  // Per-slab triangle buffer. Worst case is 5 triangles per cell; in practice
  // almost no cell hits this, so the buffer is over-provisioned by 5–50×.
  const trisPerSlab = gridN * gridN * slabDepth * 5;
  const slabBytes = trisPerSlab * TRI_BYTES;
  const triCap = trisPerSlab;

  // A declared name.box cuts a part open for the renderer; the mesher wants
  // the closed solid, so it starts the cap's switch true wherever the shader
  // has one.
  const wgsl = buildComputeWGSL(sdfCtx).replace(/\bvar<private> gsl_boxCap: bool = false;/, "var<private> gsl_boxCap: bool = true;");
  const module = device.createShaderModule({ code: wgsl });
  // An invalid shader makes an invalid pipeline that meshes nothing; fail
  // with the compiler's words instead.
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter((msg) => msg.type === "error");
  if (errors.length) throw new Error(`the export shader failed to compile: ${errors.map((e) => e.message).join("; ")}`);
  const pipeline = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "cs_main" } });

  const visBuf = device.createBuffer({
    size: Math.max(16, visCount * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  if (visCount > 0) device.queue.writeBuffer(visBuf, 0, visFlags);

  const counterBuf = device.createBuffer({
    size: 16, // u32 atomic + padding
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
  });
  const triBuf = device.createBuffer({
    size: slabBytes,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const counterReadback = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });

  // Baked SDF grids the shader reads, uploaded to this device.
  const sdfSlots = createSdfSlotResources(device, sdfCtx, referencedSdfSlots(sdfCtx.sdfWGSL));

  const stlChunks = [];
  let totalTriangles = 0;
  // Quantization tolerance for vertex welding. Set to a noticeable fraction
  // of one grid cell so that vertices computed by adjacent cells with diverging
  // f32 rounding (different argument orders in vertOnEdge, etc.) collapse to a
  // single canonical position. Still well below the smallest legitimate vertex
  // spacing for typical scenes.
  const weldEpsilon = step / 64;
  const welder = new VertexWelder(weldEpsilon);

  const numSlabs = Math.ceil(gridN / slabDepth);
  for (let slabIdx = 0; slabIdx < numSlabs; slabIdx++) {
    const slabZStart = slabIdx * slabDepth;
    const thisSlabDepth = Math.min(slabDepth, gridN - slabZStart);

    // Reset counter.
    device.queue.writeBuffer(counterBuf, 0, new Uint32Array([0, 0, 0, 0]));

    const paramsBuf = buildParamsBuffer(device, {
      origin, step, gridN,
      slabZStart, slabDepth: thisSlabDepth,
      visCount, time: 0, triCap,
    });

    const bind = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: paramsBuf } },
        { binding: 1, resource: { buffer: visBuf } },
        { binding: 2, resource: { buffer: counterBuf } },
        { binding: 3, resource: { buffer: triBuf } },
        ...sdfSlots.entries,
      ],
    });

    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bind);
    pass.dispatchWorkgroups(
      Math.ceil(gridN / 4),
      Math.ceil(gridN / 4),
      Math.ceil(thisSlabDepth / 4),
    );
    pass.end();
    enc.copyBufferToBuffer(counterBuf, 0, counterReadback, 0, 4);
    device.queue.submit([enc.finish()]);

    await counterReadback.mapAsync(GPUMapMode.READ);
    const ct = new Uint32Array(counterReadback.getMappedRange().slice(0))[0];
    counterReadback.unmap();
    const slabTris = Math.min(ct, triCap);

    if (slabTris > 0) {
      // Read back only the populated portion.
      const slabTriBytes = slabTris * TRI_BYTES;
      const slabReadback = device.createBuffer({
        size: slabTriBytes,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      const enc2 = device.createCommandEncoder();
      enc2.copyBufferToBuffer(triBuf, 0, slabReadback, 0, slabTriBytes);
      device.queue.submit([enc2.finish()]);
      await slabReadback.mapAsync(GPUMapMode.READ);
      const fdata = new Float32Array(slabReadback.getMappedRange().slice(0));
      slabReadback.unmap();
      slabReadback.destroy();
      appendStlChunk(stlChunks, fdata, slabTris, welder);
      totalTriangles += slabTris;
    }
    paramsBuf.destroy();

    onProgress?.({
      completed: slabZStart + thisSlabDepth,
      total: gridN,
    });

    // Yield to keep the browser responsive and avoid the GPU watchdog. Use
    // setTimeout rather than requestAnimationFrame because RAF is paused when
    // the tab is in the background, which would otherwise halt the export.
    await new Promise((r) => setTimeout(r, 0));
  }

  visBuf.destroy();
  counterBuf.destroy();
  triBuf.destroy();
  counterReadback.destroy();
  for (const texture of sdfSlots.textures) texture.destroy();

  const stlArrayBuffer = finalizeStl(stlChunks, totalTriangles);
  console.log(`MC: ${totalTriangles} triangles, ${welder.vertexCount} unique vertices (weld epsilon=${weldEpsilon.toExponential(2)})`);
  return { stlArrayBuffer, triangleCount: totalTriangles, vertexCount: welder.vertexCount };
}

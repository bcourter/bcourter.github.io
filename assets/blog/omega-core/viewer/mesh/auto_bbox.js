// Conservative auto bounding box detection.
// Probes the SDF on a coarse grid over the world extent, marks cells
// where |sdf| < probeCellDiagonal x THRESHOLD as near-surface, takes their
// AABB, then pads generously (additive +4 cells AND x1.25 multiplicative).
// Generous padding is intentional — the user explicitly asked for not-tight bounds.
// Returns null when there is no surface in the domain, and
// { crossesEdge, sceneSize } when the surface runs past the domain's edge.

import { visArrayDeclWGSL, visAssignWGSL } from "../render/gsl-visibility.js";
import { buildSdfSlotWGSL, createSdfSlotResources } from "./mc_compute.js";

// Probe resolution is 64 at the default extent (10) and scales up with the
// domain so the probe step (and thus the smallest detectable feature) stays
// roughly constant as the box grows. Capped at 256 (256^3*4 ≈ 64 MB readback).
const PROBE_RES_BASE = 64;
const PROBE_RES_MAX = 256;
const NEAR_SURFACE_FACTOR = 2.0;       // |sdf| < cellDiag × this is "near surface"
const PROBE_PAD_CELLS = 4;             // additive margin in probe-cell units
const EXPAND_FACTOR = 1.25;            // multiplicative margin on the half-extent

function buildProbeShader(sdfCtx, sdfSlots) {
  return `
${sdfCtx.shapeStructWGSL}
${visArrayDeclWGSL(sdfCtx.shapeCount)}
var<private> gsl_fieldFilterIdx: u32 = 0u;
var<private> gsl_pw: f32 = 0.0;
${sdfCtx.isShapeVisibleWGSL}
${sdfCtx.gslMinWGSL}
${sdfCtx.sdfWGSL}

struct Params {
  origin: vec3<f32>,
  step: f32,
  res: u32,
  time: f32,
  visCount: u32,
  _pad: u32,
};

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> visFlags: array<f32>;
@group(0) @binding(2) var<storage, read_write> out: array<f32>;
${sdfSlots.declsWGSL}

fn loadVis() {
${Array.from({ length: sdfCtx.shapeCount },
    (_, i) => `  if (${i}u < params.visCount) { ${visAssignWGSL(i, `visFlags[${i}u]`)} }`).join("\n")}
}

@compute @workgroup_size(4, 4, 4)
fn cs_probe(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.res || gid.y >= params.res || gid.z >= params.res) { return; }
  loadVis();
  let p = params.origin + vec3<f32>(f32(gid.x), f32(gid.y), f32(gid.z)) * params.step;
  let d = sdShape(p, params.time${sdfCtx.getSliderArgsWGSL ? sdfCtx.getSliderArgsWGSL() : ''}${sdfSlots.argsWGSL}).distance;
  let idx = gid.z * params.res * params.res + gid.y * params.res + gid.x;
  out[idx] = d;
}
`;
}

export async function detectAutoBBox({ device, sdfCtx, visibleShapes }) {
  if (!device || !sdfCtx) throw new Error("detectAutoBBox: missing device or sdfCtx");

  const ext = sdfCtx.worldExtent;
  // Hold probe density (step) roughly constant as the domain grows.
  const probeRes = Math.min(PROBE_RES_MAX, Math.max(PROBE_RES_BASE, Math.round(PROBE_RES_BASE * ext / 10)));
  const origin = [-ext, -ext, -ext];
  const step = (2 * ext) / (probeRes - 1);
  const cellDiag = step * Math.sqrt(3.0);
  const threshold = cellDiag * NEAR_SURFACE_FACTOR;

  // Visibility flags
  const visFlags = sdfCtx.getVisibilityFlags();
  if (visibleShapes) {
    visFlags.fill(0);
    for (const idx of visibleShapes) {
      if (idx >= 1 && idx <= sdfCtx.shapeCount) visFlags[idx - 1] = 1;
    }
  }
  const visCount = visFlags.length;

  // A body built on an imported mesh's baked SDF reads it from textures, as
  // the mesher does; bind the same slots here (bindings 4 and up).
  const sdfSlots = buildSdfSlotWGSL(sdfCtx);
  const probeShader = buildProbeShader(sdfCtx, sdfSlots);
  const module = device.createShaderModule({ code: probeShader });
  // An invalid shader makes an invalid pipeline that reads back zeros, which
  // look like a surface everywhere; fail with the compiler's words instead.
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter((msg) => msg.type === "error");
  if (errors.length) throw new Error(`the export shader failed to compile: ${errors.map((e) => e.message).join("; ")}`);
  const pipeline = device.createComputePipeline({
    layout: "auto",
    compute: { module, entryPoint: "cs_probe" },
  });

  // Params uniform: vec3 origin (16 B), f32 step, u32 res, f32 time, u32 visCount, u32 pad → 32 B total
  const paramsBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const paramsArr = new ArrayBuffer(32);
  const fv = new Float32Array(paramsArr);
  const uv = new Uint32Array(paramsArr);
  fv[0] = origin[0]; fv[1] = origin[1]; fv[2] = origin[2];
  fv[3] = step;
  uv[4] = probeRes;
  fv[5] = 0.0; // time
  uv[6] = visCount;
  uv[7] = 0;
  device.queue.writeBuffer(paramsBuf, 0, paramsArr);

  const visBuf = device.createBuffer({
    size: Math.max(16, visCount * 4),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  if (visCount > 0) device.queue.writeBuffer(visBuf, 0, visFlags);

  const outBytes = probeRes * probeRes * probeRes * 4;
  const outBuf = device.createBuffer({
    size: outBytes,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const readbackBuf = device.createBuffer({
    size: outBytes,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });

  const slotResources = createSdfSlotResources(device, sdfCtx, sdfSlots.slots);
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: paramsBuf } },
      { binding: 1, resource: { buffer: visBuf } },
      { binding: 2, resource: { buffer: outBuf } },
      ...slotResources.entries,
    ],
  });

  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bind);
  const wg = Math.ceil(probeRes / 4);
  pass.dispatchWorkgroups(wg, wg, wg);
  pass.end();
  enc.copyBufferToBuffer(outBuf, 0, readbackBuf, 0, outBytes);
  device.queue.submit([enc.finish()]);

  await readbackBuf.mapAsync(GPUMapMode.READ);
  const data = new Float32Array(readbackBuf.getMappedRange().slice(0));
  readbackBuf.unmap();

  paramsBuf.destroy();
  visBuf.destroy();
  outBuf.destroy();
  readbackBuf.destroy();
  for (const texture of slotResources.textures) texture.destroy();

  // Find bounds of cells satisfying |d| < threshold, and whether the surface
  // itself — a sign change between neighbouring samples — reaches the edge.
  const last = probeRes - 1;
  const onEdge = (x, y, z) => x === 0 || y === 0 || z === 0 || x === last || y === last || z === last;
  let minX = probeRes, minY = probeRes, minZ = probeRes;
  let maxX = -1, maxY = -1, maxZ = -1;
  let signChanges = false;
  let surfaceOnEdge = false;
  for (let z = 0; z < probeRes; z++) {
    for (let y = 0; y < probeRes; y++) {
      const row = z * probeRes * probeRes + y * probeRes;
      for (let x = 0; x < probeRes; x++) {
        const d = data[row + x];
        if (Math.abs(d) < threshold) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (z < minZ) minZ = z;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
          if (z > maxZ) maxZ = z;
        }
        const inside = d < 0;
        const crosses = (x < last && (data[row + x + 1] < 0) !== inside) ||
          (y < last && (data[row + probeRes + x] < 0) !== inside) ||
          (z < last && (data[row + probeRes * probeRes + x] < 0) !== inside);
        if (crosses) {
          signChanges = true;
          // The pair straddles the surface; either end on the edge puts it there.
          if (onEdge(x, y, z) ||
              (x === last - 1 && (data[row + x + 1] < 0) !== inside) ||
              (y === last - 1 && (data[row + probeRes + x] < 0) !== inside) ||
              (z === last - 1 && (data[row + probeRes * probeRes + x] < 0) !== inside)) {
            surfaceOnEdge = true;
          }
        }
      }
    }
  }

  if (maxX < 0) return null; // no surface in domain

  // A surface that reaches the probe domain boundary runs on past it, so no
  // bound found here contains the part, and meshing the domain would cut it
  // open at the scene edge: report that instead of a box, as the server's
  // scene-size check does. The near-surface band reaching the edge is not
  // enough — a part just inside it still has a tight box. A field with no
  // sign change (an unsigned one) has only the band to go by.
  const bandOnEdge = minX === 0 || minY === 0 || minZ === 0 ||
    maxX === last || maxY === last || maxZ === last;
  if (signChanges ? surfaceOnEdge : bandOnEdge) {
    return { crossesEdge: true, sceneSize: 2 * ext };
  }

  // Convert probe cell indices back to world space.
  const toWorld = (i) => origin[0] + i * step; // x; y/z mirror via component
  const tightMin = [
    origin[0] + minX * step,
    origin[1] + minY * step,
    origin[2] + minZ * step,
  ];
  const tightMax = [
    origin[0] + maxX * step,
    origin[1] + maxY * step,
    origin[2] + maxZ * step,
  ];

  // Pad: additive (probe cells), then multiplicative (expand half-extent).
  const padAdd = PROBE_PAD_CELLS * step;
  const center = [
    (tightMin[0] + tightMax[0]) * 0.5,
    (tightMin[1] + tightMax[1]) * 0.5,
    (tightMin[2] + tightMax[2]) * 0.5,
  ];
  const halfX = (tightMax[0] - tightMin[0]) * 0.5 + padAdd;
  const halfY = (tightMax[1] - tightMin[1]) * 0.5 + padAdd;
  const halfZ = (tightMax[2] - tightMin[2]) * 0.5 + padAdd;
  // Multiplicative expand for extra conservatism.
  const hX = halfX * EXPAND_FACTOR;
  const hY = halfY * EXPAND_FACTOR;
  const hZ = halfZ * EXPAND_FACTOR;

  // Use a uniform half-extent so the MC grid is a cube — makes downstream code simpler.
  const half = Math.max(hX, hY, hZ);

  // Clamp padded bounds to the probed domain [-ext, +ext]. This ensures safety
  // padding and cubic expansion do not artificially push the box beyond the
  // scene boundary and trigger false-positive scene-size validation errors.
  return {
    min: [
      Math.max(-ext, center[0] - half),
      Math.max(-ext, center[1] - half),
      Math.max(-ext, center[2] - half),
    ],
    max: [
      Math.min(ext, center[0] + half),
      Math.min(ext, center[1] + half),
      Math.min(ext, center[2] + half),
    ],
    center,
    halfExtent: Math.min(ext, half),
  };
}

// fidget in the browser: an omega tape (the field the server's mesher sees)
// replayed by fidget compiled to wasm, in a worker (fidget-wasm-worker.js).
//
//   const fw = new FidgetWasm();
//   const { outputs, bbox } = await fw.load(tapeBytes);   // canvas/tape bytes
//   const d = await fw.evalPoints(k, xyz);   // Float32Array, one per point
//   const [lo, hi] = await fw.interval(k, [xmin, ymin, zmin, xmax, ymax, zmax]);
//   const stl = await fw.meshDC({ depth, box, onProgress }); // binary STL
//   const g = await fw.renderSimple({ cam, visible, width, height, row0, rows });
//   fw.terminate();
//
// k is a return's index, or -1 (the default) for the whole scene: the min of
// the returns, as the server's mesher sees it. It evaluates with fidget's
// interpreter (wasm has no JIT) on one thread. The noise tile is built in; a
// vdbSdf loads when the tape carries the server's level set (a levelSets tape
// request), and any other source mesh (bvhSdf) is refused on load.

import { SIMPLE } from "../render/gsl-simple.js";

export class FidgetWasm {
  constructor() {
    this.worker = new Worker(new URL("./fidget-wasm-worker.js", import.meta.url), { type: "module" });
    this.pending = new Map();
    this.nextId = 1;
    this.worker.onmessage = ({ data }) => {
      const p = this.pending.get(data.id);
      if (!p) return;
      if (data.progress) {
        p.onProgress?.(...data.progress);
        return;
      }
      this.pending.delete(data.id);
      if (data.ok) p.resolve(data.result);
      else p.reject(new Error(data.error));
    };
    this.worker.onerror = (e) => {
      const err = new Error(e.message || "fidget-wasm worker failed");
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }

  call(op, args = {}, transfer = [], onProgress = null) {
    if (!this.worker) return Promise.reject(new Error("fidget-wasm was terminated"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      this.worker.postMessage({ id, op, ...args }, transfer);
    });
  }

  load(tapeBytes) {
    const tape = tapeBytes.slice().buffer;
    return this.call("load", { tape }, [tape]);
  }

  evalPoints(output, xyz) {
    const points = new Float32Array(xyz);
    return this.call("eval", { output, points }, [points.buffer]);
  }

  interval(output, box) {
    return this.call("interval", { output, box });
  }

  // meshDC calls onProgress(completed, total) as the octree builds, over
  // the cells two levels down: a count of volume, not of work.
  meshDC({ output = -1, depth, box, onProgress = null }) {
    return this.call("meshDC", { output, depth, box }, [], onProgress);
  }

  // renderSimple marches rows [row0, row0 + rows) of a width x height frame
  // by the Simple tier's spec (gsl-simple.js) and resolves with five floats
  // per pixel: the 1-based return hit (0 for none), t, and the normal.
  //   cam      17 floats: position, right, up, forward, the half-angles'
  //            tangents, 1 for orthographic, pixel scale, scene half-extent
  //   visible  one flag per return, 1 to show it
  renderSimple({ cam, visible, width, height, row0, rows }) {
    const spec = [SIMPLE.steps, SIMPLE.fudge, SIMPLE.hitFloor, SIMPLE.hitPixel, SIMPLE.normalFloor, SIMPLE.normalPixel];
    return this.call("renderSimple", { cam, visible, spec, width, height, row0, rows });
  }

  terminate() {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error("fidget-wasm was terminated"));
    this.pending.clear();
  }
}

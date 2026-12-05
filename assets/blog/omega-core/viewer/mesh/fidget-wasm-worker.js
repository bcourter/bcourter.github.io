// Runs fidget-wasm (internal/fidget/internal/wasm) off the main thread. The
// module speaks plain exports over linear memory; this worker copies inputs
// in, calls, and copies results out. See fidget-wasm.js for the messages.

const WASM_URL = new URL("../lib/fidget-wasm/fidget.wasm", import.meta.url);

let fw = null;

// The call running now, whose id progress messages carry.
let current = 0;

async function instance() {
  if (fw) return fw;
  const response = await fetch(WASM_URL);
  if (!response.ok) {
    console.log(
      `[fidget-wasm] ${WASM_URL.pathname} is not built (HTTP ${response.status}).\n` +
      `To build fidget-wasm:\n` +
      `  1. Install the Rust WebAssembly target:\n` +
      `       rustup target add wasm32-unknown-unknown\n` +
      `  2. Build the Fidget WASM bundle from the omega-core repository root:\n` +
      `       ./tool/build-fidget.sh --wasm-out "$PWD/examples/viewer/lib"\n` +
      `  3. Reload this page.`
    );
    throw new Error(`fidget-wasm is not built (${response.status} for ${WASM_URL.pathname}); see browser console for build instructions`);
  }
  // fw_mesh_dc reports its progress as it builds; the main thread is free to
  // show it, since the call blocks only this worker.
  const env = { fw_progress: (completed, total) => self.postMessage({ id: current, progress: [completed, total] }) };
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), { env });
  fw = instance.exports;
  return fw;
}

function lastError(e) {
  const bytes = new Uint8Array(e.memory.buffer, e.fw_error_ptr(), e.fw_error_len());
  return new TextDecoder().decode(bytes.slice());
}

function check(e, status) {
  if (status !== 0) throw new Error(lastError(e));
}

// copyIn writes a typed array into a fresh wasm buffer; free it after the call.
function copyIn(e, array) {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  const ptr = e.fw_alloc(bytes.length);
  new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
  return { ptr, len: bytes.length };
}

function free(e, buf) {
  e.fw_free(buf.ptr, buf.len);
}

const ops = {
  load(e, { tape }) {
    const buf = copyIn(e, new Uint8Array(tape));
    try {
      check(e, e.fw_load_tape(buf.ptr, buf.len));
    } finally {
      free(e, buf);
    }
    const out = e.fw_alloc(24);
    const has = e.fw_bbox(out) === 1;
    const bbox = has ? Array.from(new Float32Array(e.memory.buffer, out, 6)) : null;
    e.fw_free(out, 24);
    return { outputs: e.fw_output_count(), bbox };
  },

  eval(e, { output, points }) {
    const n = points.length / 3;
    const buf = copyIn(e, points);
    const out = e.fw_alloc(4 * n);
    try {
      check(e, e.fw_eval_points(output, buf.ptr, n, out));
      return new Float32Array(e.memory.buffer, out, n).slice();
    } finally {
      free(e, buf);
      e.fw_free(out, 4 * n);
    }
  },

  interval(e, { output, box }) {
    const buf = copyIn(e, new Float32Array(box));
    const out = e.fw_alloc(8);
    try {
      check(e, e.fw_eval_interval(output, buf.ptr, out));
      return Array.from(new Float32Array(e.memory.buffer, out, 2));
    } finally {
      free(e, buf);
      e.fw_free(out, 8);
    }
  },

  meshDC(e, { output, depth, box }) {
    const buf = copyIn(e, new Float32Array(box));
    try {
      check(e, e.fw_mesh_dc(output, depth, buf.ptr));
    } finally {
      free(e, buf);
    }
    return new Uint8Array(e.memory.buffer, e.fw_result_ptr(), e.fw_result_len()).slice().buffer;
  },

  renderSimple(e, { cam, visible, spec, width, height, row0, rows }) {
    const bufs = [copyIn(e, new Float32Array(cam)), copyIn(e, new Float32Array(visible)), copyIn(e, new Float32Array(spec))];
    try {
      check(e, e.fw_render_simple(bufs[0].ptr, bufs[1].ptr, bufs[2].ptr, width, height, row0, rows));
    } finally {
      bufs.forEach((b) => free(e, b));
    }
    return new Float32Array(e.memory.buffer.slice(e.fw_result_ptr(), e.fw_result_ptr() + e.fw_result_len()));
  },
};

self.onmessage = async ({ data }) => {
  const { id, op } = data;
  try {
    const e = await instance();
    if (!ops[op]) throw new Error(`unknown op ${op}`);
    current = id;
    const result = ops[op](e, data);
    const transfer = result instanceof ArrayBuffer ? [result]
      : result instanceof Float32Array ? [result.buffer] : [];
    self.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};

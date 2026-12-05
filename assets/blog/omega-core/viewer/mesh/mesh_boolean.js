const isNode =
  typeof process !== "undefined" &&
  !!process.versions?.node &&
  process.type !== "renderer";

const THREE = isNode
  ? await import("../lib/three/three.core.js")
  : await import("three");

const ManifoldModule = isNode
  ? (await import("../lib/manifold/manifold.js")).default
  : (await import("manifold-3d")).default;

// The three ops an export plan can carry. The names match the plan's `op`
// values (fidget's MeshPlanOp* constants), so a plan node's op is usable here
// as it arrives.
export const BOOLEAN_OPERATIONS = Object.freeze({
  UNION: "union",
  INTERSECT: "intersect",
  SUBTRACT: "subtract",
});

let manifoldWasm = null;

export async function getManifoldModule() {
  if (manifoldWasm) {
    return manifoldWasm;
  }

  const wasmUrl = new URL("../lib/manifold/manifold.wasm", import.meta.url).href;
  manifoldWasm = await ManifoldModule({
    locateFile: () => wasmUrl,
  });
  manifoldWasm.setup();
  return manifoldWasm;
}

export function buildMeshTransformMatrix(decl = {}) {
  // Placement is a 4x4 homogeneous matrix (16 column-major values); empty =
  // identity. The legacy euler position/scale/rotation form was removed.
  if (Array.isArray(decl.matrix) && decl.matrix.length === 16) {
    return new THREE.Matrix4().fromArray(decl.matrix);
  }
  return new THREE.Matrix4();
}

export function applyMeshDeclTransform(geometry, decl = {}) {
  const transformed = geometry.clone();
  transformed.applyMatrix4(buildMeshTransformMatrix(decl));
  transformed.computeBoundingBox();
  return transformed;
}

export function parseStlGeometry(stlBuffer) {
  const arrayBuffer = toArrayBuffer(stlBuffer);
  const reader = new DataView(arrayBuffer);
  const faceCount = reader.getUint32(80, true);
  const positions = new Float32Array(faceCount * 9);
  const normals = new Float32Array(faceCount * 9);

  let offset = 84;
  for (let face = 0; face < faceCount; face += 1) {
    const normal = [
      reader.getFloat32(offset, true),
      reader.getFloat32(offset + 4, true),
      reader.getFloat32(offset + 8, true),
    ];
    offset += 12;

    for (let vertex = 0; vertex < 3; vertex += 1) {
      const base = face * 9 + vertex * 3;
      positions[base] = reader.getFloat32(offset, true);
      positions[base + 1] = reader.getFloat32(offset + 4, true);
      positions[base + 2] = reader.getFloat32(offset + 8, true);
      normals[base] = normal[0];
      normals[base + 1] = normal[1];
      normals[base + 2] = normal[2];
      offset += 12;
    }

    offset += 2; // attribute byte count
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeBoundingBox();
  return geometry;
}

export function geometryToBinaryStl(geometry) {
  const source = geometry.clone();
  const position = source.getAttribute("position");
  if (!position || position.itemSize !== 3) {
    throw new Error("Geometry must have a position attribute with itemSize 3");
  }

  const indices = source.index ? source.index.array : sequentialIndices(position.count);
  const triangleCount = indices.length / 3;
  const arrayBuffer = new ArrayBuffer(84 + triangleCount * 50);
  const writer = new DataView(arrayBuffer);
  writer.setUint32(80, triangleCount, true);

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const normal = new THREE.Vector3();

  let offset = 84;
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const ia = indices[triangle * 3];
    const ib = indices[triangle * 3 + 1];
    const ic = indices[triangle * 3 + 2];

    a.fromBufferAttribute(position, ia);
    b.fromBufferAttribute(position, ib);
    c.fromBufferAttribute(position, ic);

    cb.subVectors(c, b);
    ab.subVectors(a, b);
    normal.copy(cb.cross(ab).normalize());

    writer.setFloat32(offset, normal.x, true);
    writer.setFloat32(offset + 4, normal.y, true);
    writer.setFloat32(offset + 8, normal.z, true);
    offset += 12;

    for (const vertex of [a, b, c]) {
      writer.setFloat32(offset, vertex.x, true);
      writer.setFloat32(offset + 4, vertex.y, true);
      writer.setFloat32(offset + 8, vertex.z, true);
      offset += 12;
    }

    writer.setUint16(offset, 0, true);
    offset += 2;
  }

  return arrayBuffer;
}

export function geometryBounds(geometry) {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  return {
    min: [min.x, min.y, min.z],
    max: [max.x, max.y, max.z],
  };
}

export function buildOperandGeometries({
  meshDecls = [],
  importedMeshLookup,
  implicitStlArrayBuffer = null,
}) {
  const geometries = [];

  for (const decl of meshDecls) {
    if (typeof importedMeshLookup !== "function") {
      throw new Error("importedMeshLookup must be a function");
    }

    const geometry = importedMeshLookup(decl.index);
    if (!geometry) {
      throw new Error(`Unknown mesh index: ${decl.index}`);
    }

    geometries.push(applyMeshDeclTransform(geometry, decl));
  }

  if (implicitStlArrayBuffer) {
    geometries.push(parseStlGeometry(implicitStlArrayBuffer));
  }

  if (geometries.length === 0) {
    throw new Error("No mesh operands to boolean");
  }

  return geometries;
}

export async function geometryVolume(geometry, { module = null } = {}) {
  const manifoldModule = module ?? (await getManifoldModule());
  const manifold = geometryToManifold(geometry, manifoldModule);

  try {
    return manifold.volume();
  } finally {
    manifold.delete();
  }
}

export async function validateManifoldGeometry(geometry, { module = null } = {}) {
  const manifoldModule = module ?? (await getManifoldModule());
  let manifold = null;

  try {
    manifold = geometryToManifold(geometry, manifoldModule);
    return {
      ok: true,
    };
  } catch (error) {
    return {
      ok: false,
      message: formatManifoldErrorMessage(error),
      rawMessage: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (manifold && typeof manifold.delete === "function") {
      manifold.delete();
    }
  }
}

export async function assertManifoldGeometry(geometry, { module = null } = {}) {
  const validation = await validateManifoldGeometry(geometry, { module });
  if (!validation.ok) {
    throw new Error(validation.message);
  }
  return validation;
}

// manifoldOperator maps a plan op to the Manifold call that performs it.
// Subtraction is not commutative, so the order the plan gives is the order
// applied: left minus right. The instance methods come from the wasm bindings
// rather than the JS wrapper, so each falls back to the batch static of the
// same meaning if a build does not carry it.
function manifoldOperator(operation, manifoldModule) {
  const M = manifoldModule.Manifold;
  switch (operation) {
    case BOOLEAN_OPERATIONS.UNION:
      return (a, b) => (typeof a.add === "function" ? a.add(b) : M.union(a, b));
    case BOOLEAN_OPERATIONS.INTERSECT:
      return (a, b) => (typeof a.intersect === "function" ? a.intersect(b) : M.intersection(a, b));
    case BOOLEAN_OPERATIONS.SUBTRACT:
      return (a, b) => (typeof a.subtract === "function" ? a.subtract(b) : M.difference(a, b));
    default:
      throw new Error(`Unsupported boolean operation: ${operation}`);
  }
}

// applyBooleanOp runs one op on two Manifold objects, for a caller composing a
// tree of them. Staying in Manifold space matters: every trip back out to a
// geometry and in again re-runs merge() over the whole accumulated mesh, which
// on a tree of CAD parts grows with each step until the export stops finishing.
// The caller owns all three objects and deletes them.
export function applyBooleanOp(a, b, operation, manifoldModule) {
  return manifoldOperator(operation, manifoldModule)(a, b);
}

export async function booleanGeometries(
  geometries,
  {
    operation = BOOLEAN_OPERATIONS.UNION,
    module = null,
  } = {},
) {
  if (!Array.isArray(geometries) || geometries.length === 0) {
    throw new Error("Expected at least one geometry to boolean");
  }
  const manifoldModule = module ?? (await getManifoldModule());
  const apply = manifoldOperator(operation, manifoldModule);

  const manifolds = [];
  const temporaries = [];

  try {
    for (const geometry of geometries) {
      manifolds.push(geometryToManifold(geometry, manifoldModule));
    }

    let result = manifolds[0];
    for (let i = 1; i < manifolds.length; i += 1) {
      const combined = apply(result, manifolds[i]);
      temporaries.push(combined);
      result = combined;
    }

    const volume = result.volume();
    const mesh = result.getMesh();
    const geometry = manifoldMeshToGeometry(mesh);

    return {
      geometry,
      volume,
      triangleCount: mesh.numTri,
      bounds: geometryBounds(geometry),
    };
  } finally {
    for (const manifold of new Set([...manifolds, ...temporaries])) {
      if (manifold && typeof manifold.delete === "function") {
        manifold.delete();
      }
    }
  }
}

export async function exportBooleanMesh({
  operation = BOOLEAN_OPERATIONS.UNION,
  meshDecls = [],
  importedMeshLookup,
  implicitStlArrayBuffer = null,
  module = null,
} = {}) {
  const geometries = buildOperandGeometries({
    meshDecls,
    importedMeshLookup,
    implicitStlArrayBuffer,
  });
  const result = await booleanGeometries(geometries, { operation, module });

  return {
    ...result,
    stlArrayBuffer: geometryToBinaryStl(result.geometry),
  };
}

export function geometryToManifoldMesh(geometry, manifoldModule) {
  const source = geometry.clone();
  const position = source.getAttribute("position");
  if (!position || position.itemSize !== 3) {
    throw new Error("Geometry must have a position attribute with itemSize 3");
  }

  const triVerts = source.index
    ? new Uint32Array(source.index.array)
    : sequentialIndices(position.count);

  const mesh = new manifoldModule.Mesh({
    numProp: 3,
    triVerts,
    vertProperties: new Float32Array(position.array),
    mergeFromVert: new Uint32Array(),
    mergeToVert: new Uint32Array(),
    runIndex: new Uint32Array(),
    runOriginalID: new Uint32Array(),
    faceID: new Uint32Array(),
    halfedgeTangent: new Float32Array(),
    runTransform: new Float32Array(),
    tolerance: 0,
  });

  mesh.merge();

  return mesh;
}

export function geometryToManifold(geometry, manifoldModule) {
  return new manifoldModule.Manifold(geometryToManifoldMesh(geometry, manifoldModule));
}

export function manifoldMeshToGeometry(mesh) {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(mesh.numVert * 3);

  for (let i = 0; i < mesh.numVert; i += 1) {
    const sourceIndex = i * mesh.numProp;
    const targetIndex = i * 3;
    positions[targetIndex] = mesh.vertProperties[sourceIndex];
    positions[targetIndex + 1] = mesh.vertProperties[sourceIndex + 1];
    positions[targetIndex + 2] = mesh.vertProperties[sourceIndex + 2];
  }

  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(mesh.triVerts), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

function normalizeVector(value, fallback, expectedLength) {
  if (!Array.isArray(value) || value.length === 0) {
    return [...fallback];
  }

  const normalized = [...fallback];
  for (let i = 0; i < Math.min(expectedLength, value.length); i += 1) {
    normalized[i] = Number(value[i]) || 0;
  }
  return normalized;
}

function normalizeScale(value) {
  if (Array.isArray(value) && value.length > 0) {
    if (value.length === 1) {
      const uniform = Number(value[0]) || 1;
      return [uniform, uniform, uniform];
    }

    return normalizeVector(value, [1, 1, 1], 3);
  }

  if (typeof value === "number") {
    return [value, value, value];
  }

  return [1, 1, 1];
}

function formatManifoldErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (/not manifold/i.test(message)) {
    return "Mesh is not manifold. Upload a closed, watertight mesh for booleans.";
  }

  return `Mesh validation failed: ${message}`;
}

function sequentialIndices(count) {
  const indices = new Uint32Array(count);
  for (let i = 0; i < count; i += 1) {
    indices[i] = i;
  }
  return indices;
}

function toArrayBuffer(value) {
  if (value instanceof ArrayBuffer) {
    return value;
  }

  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }

  if (value?.buffer instanceof ArrayBuffer) {
    const byteOffset = value.byteOffset ?? 0;
    return value.buffer.slice(byteOffset, byteOffset + value.byteLength);
  }

  throw new Error("Expected ArrayBuffer-compatible STL data");
}

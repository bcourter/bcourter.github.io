// A 3MF writer for the exports: one <object> per body, each one solid color.
//
// The file is the 3MF core spec plus the Materials extension's color group.
// Each body is an object whose pid/pindex point at its color in the one
// <m:colorgroup>, so no triangle carries a color of its own. That is what a
// slicer reads as "this object is this filament": Bambu Studio turns an
// object-level color into the object's extruder, whereas colors on the
// triangles go through its "Standard 3MF Import color" dialog and come out
// as surface paint. A slicer that ignores Materials still gets the bodies as
// separate objects. Units are millimetres, the scenes' unit.
//
// writeThreeMf(bodies) takes [{ name, color, mesh }] and returns the .3mf
// bytes. color is "#rrggbb" (sRGB, as the Bodies panel's chips hold it); mesh
// is indexed, { positions: Float32Array xyz, indices: Uint32Array }. An STL
// becomes one with weldStl.

import { zipSync } from "three/addons/libs/fflate.module.js";

const CORE_NS = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const MATERIAL_NS = "http://schemas.microsoft.com/3dmanufacturing/material/2015/02";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
 <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
 <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
`;

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`;

// weldStl turns a binary STL's triangle soup into an indexed mesh, joining
// corners whose coordinates are bit-for-bit equal, as the meshers write a
// shared vertex. 3MF requires a triangle's three vertices to be distinct, so
// a triangle that welding collapses is dropped.
export function weldStl(stl) {
    const view = new DataView(stl);
    const count = view.getUint32(80, true);
    const positions = [];
    const indices = new Uint32Array(count * 3);
    const byKey = new Map();
    let kept = 0;
    const corner = [0, 0, 0];
    for (let t = 0; t < count; t++) {
        const base = 84 + t * 50 + 12;
        for (let c = 0; c < 3; c++) {
            const x = view.getFloat32(base + c * 12, true) || 0;  // -0 welds to 0
            const y = view.getFloat32(base + c * 12 + 4, true) || 0;
            const z = view.getFloat32(base + c * 12 + 8, true) || 0;
            const key = `${x},${y},${z}`;
            let index = byKey.get(key);
            if (index === undefined) {
                index = positions.length / 3;
                byKey.set(key, index);
                positions.push(x, y, z);
            }
            corner[c] = index;
        }
        if (corner[0] === corner[1] || corner[1] === corner[2] || corner[0] === corner[2]) continue;
        indices.set(corner, kept * 3);
        kept++;
    }
    return { positions: new Float32Array(positions), indices: indices.slice(0, kept * 3) };
}

// A float32 coordinate in the fewest digits that read back as the same float.
function coord(v) {
    for (let digits = 6; digits < 9; digits++) {
        const s = Number(v.toPrecision(digits));
        if (Math.fround(s) === v) return String(s);
    }
    return String(Number(v.toPrecision(9)));
}

function escapeXml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
}

function colorAttr(hex) {
    return /^#[0-9a-fA-F]{6}$/.test(hex || "") ? hex.toUpperCase() : "#808080";
}

// objectXml is one body's <object>, in pieces small enough to join without
// building one string the size of the whole model.
function objectXml(id, pindex, name, { positions, indices }) {
    const parts = [`  <object id="${id}" type="model" name="${escapeXml(name)}" pid="1" pindex="${pindex}">\n   <mesh>\n    <vertices>\n`];
    const lines = [];
    for (let i = 0; i < positions.length; i += 3) {
        lines.push(`     <vertex x="${coord(positions[i])}" y="${coord(positions[i + 1])}" z="${coord(positions[i + 2])}"/>\n`);
        if (lines.length === 4096) parts.push(lines.splice(0).join(""));
    }
    parts.push(lines.splice(0).join(""), "    </vertices>\n    <triangles>\n");
    for (let i = 0; i < indices.length; i += 3) {
        lines.push(`     <triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"/>\n`);
        if (lines.length === 4096) parts.push(lines.splice(0).join(""));
    }
    parts.push(lines.join(""), "    </triangles>\n   </mesh>\n  </object>\n");
    return parts;
}

// threeMfModel is the 3D/3dmodel.model document, as the strings that make it.
export function threeMfModel(bodies) {
    const parts = [
        `<?xml version="1.0" encoding="UTF-8"?>\n`,
        `<model unit="millimeter" xml:lang="en-US" xmlns="${CORE_NS}" xmlns:m="${MATERIAL_NS}">\n`,
        ` <metadata name="Application">Omega</metadata>\n`,
        ` <resources>\n  <m:colorgroup id="1">\n`,
        ...bodies.map((b) => `   <m:color color="${colorAttr(b.color)}"/>\n`),
        `  </m:colorgroup>\n`,
    ];
    bodies.forEach((b, i) => parts.push(...objectXml(i + 2, i, b.name, b.mesh)));
    parts.push(` </resources>\n <build>\n`);
    bodies.forEach((_, i) => parts.push(`  <item objectid="${i + 2}"/>\n`));
    parts.push(` </build>\n</model>\n`);
    return parts;
}

function encodeParts(parts) {
    const encoder = new TextEncoder();
    const chunks = parts.map((p) => encoder.encode(p));
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
        out.set(c, at);
        at += c.length;
    }
    return out;
}

export function writeThreeMf(bodies) {
    if (bodies.length === 0) throw new Error("nothing to write: no bodies");
    const encoder = new TextEncoder();
    return zipSync({
        "[Content_Types].xml": encoder.encode(CONTENT_TYPES),
        "_rels/.rels": encoder.encode(RELS),
        "3D/3dmodel.model": encodeParts(threeMfModel(bodies)),
    });
}

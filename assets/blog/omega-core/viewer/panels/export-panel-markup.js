// The inside of #stl-bounds-panel: the "Export" side panel. export-panel.js
// injects this at init when the host's #stl-bounds-panel is empty, and drops
// the meshers and the Omega Tape, Omega Tape (JSON), Web page and Audio formats the host passes
// no handler for (or
// disables Server DC when `serverExportUnavailable` is set). 3MF is the default
// format: it is a fifth to a sixth the size of the same triangles as binary STL.
// GLB is the server's to write, so it is dropped without `serverFormats` and
// disabled while a browser mesher is picked. Image (PNG) path traces the view
// (`onRenderImage`); a host with no mesher at all (a page `gsl export` wrote)
// offers it alone. The rows marked export-mesh (Detail, the mesher, Coatings
// and Relief, Clean) are the meshing's: a format that is not meshed (an image,
// a tape, the web page, audio) hides them. The image's size row shows for the
// image alone.
export const EXPORT_PANEL_MARKUP = `
<div id="stl-bounds-header">Export <span class="panel-close">&#x2715;</span></div>
<div class="panel-body">
    <div class="field-panel-row export-choice">
        <label for="export-format">Format</label>
        <select id="export-format">
            <option value="3mf" title="One file, each body an object in its own color" selected>3MF (color)</option>
            <option value="glb" title="One binary glTF, each body a node in its own color">GLB (color)</option>
            <option value="stl">STL</option>
            <option value="png" title="Path trace this view to 1024 samples in the background, with the Render panel's lens and switches, and download it as a PNG with a transparent background; not meshed">Image (PNG)</option>
            <option value="tape" title="The program's implicit field as an omega tape, for fidget; not meshed">Omega Tape</option>
            <option value="tape-json" title="The same omega tape as indented JSON, to read or diff; not meshed">Omega Tape (JSON)</option>
            <option value="page" title="This viewer and the document as a folder of static web pages, zipped, for any web server; not meshed">Web page (.zip)</option>
            <option value="wav" title="The program's audio from time 0, rendered in this browser as it plays; not meshed">Audio (.wav)</option>
        </select>
    </div>
    <div class="field-panel-row export-choice export-seconds" hidden>
        <label for="export-seconds">Seconds</label>
        <input type="number" id="export-seconds" min="1" max="600" step="1" value="16">
    </div>
    <div class="field-panel-row export-choice export-image" hidden>
        <label>Size</label>
        <div class="resolution-controls" role="group" aria-label="Image size">
            <button class="resolution-btn active" type="button" data-image-scale="1" aria-pressed="true" title="The image is the size of the view">1&times;</button>
            <button class="resolution-btn" type="button" data-image-scale="2" aria-pressed="false" title="Twice the view's width and height">2&times;</button>
            <button class="resolution-btn" type="button" data-image-scale="4" aria-pressed="false" title="Four times the view's width and height">4&times;</button>
        </div>
    </div>
    <div class="field-panel-row export-detail export-mesh">
        <label>Detail</label>
        <input type="range" id="stl-depth" min="3" max="12" value="9" step="1">
        <span id="stl-depth-label">9</span>
    </div>
    <div id="stl-voxel-info" class="export-mesh"></div>
    <div class="field-panel-row export-choice export-mesh">
        <label for="export-mesher">Mesher</label>
        <select id="export-mesher">
            <option value="mc" title="Marching cubes in this browser, with the program's mesh booleans composed by Manifold">Browser MC</option>
            <option value="dc" title="Dual contouring in this browser with fidget: the implicit returns as the server's mesher sees them, without mesh booleans or imported meshes">Browser DC</option>
            <option value="server" title="Dual contouring on the server">Server DC</option>
            <option value="server-dcr" title="Dual contouring on the server, then the folds it leaves repaired against the field: backward triangles' vertices placed again from the field's tangent planes and walked back onto the surface">Server DC + repair</option>
            <option value="server-mc" title="Marching cubes on the server">Server MC</option>
        </select>
    </div>
    <div class="field-panel-row export-displace export-mesh">
        <label class="export-coatings" title="Mesh each surface moved out by its materials' coatings, the film each coat stands proud by"><input type="checkbox" id="export-coatings"> Coatings</label>
        <label class="export-relief" title="Mesh each surface moved by its materials' relief, the marks on it; relief finer than a cell is not resolved"><input type="checkbox" id="export-relief"> Relief</label>
    </div>
    <div class="field-panel-row export-mesh">
        <label class="export-clean"><input type="checkbox" id="export-clean"> Clean (Manifold)</label>
    </div>
    <div class="stl-export-buttons">
        <div id="btn-export" class="btn-light">Export</div>
    </div>
</div>
`;

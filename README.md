# Forma Sculpt

**[Live Demo → tbagriyanik.github.io/FormaSculpt](https://tbagriyanik.github.io/FormaSculpt/)**

A browser-based 3D sculpting, masking, clipping, and texture painting studio built with **Three.js**, with native **OBJ** and **STL** import and export.

The repository includes a **standalone single-file [`index.html`](index.html)** that runs directly in any modern browser with zero build step, zero npm install, and zero backend required.

## Features

- **Sculpting**: Real-time brushes (`Draw`, `Clay`, `Smooth`, `Inflate`, `Pinch`, `Crease`, `Flatten`, and `Grab`) with Add/Carve inversion, adjustable radius and strength, four falloff curves (`Smooth`, `Sharp`, `Round`, `Flat`), and live X/Y/Z symmetry mirroring.
- **Masking**: Paint or erase vertex masks, drag a **Box Mask** rectangle, invert/fill/clear/blur/sharpen masks, auto-mask concave creases or lower base regions, and raise masked relief.
- **Clipping & Slicing**: Screen-space **Clip Line**, **Trim Box**, and interactive **Slice Plane** (X/Y/Z axes, offset slider, flip side, live cutaway preview, and permanent slice baking for flat 3D-print bases).
- **Textures & Materials**: Vertex color painting with swatches and custom picker, fill/clear tools, six PBR studio finishes (`Terracotta`, `Chavant`, `Plaster`, `Bronze`, `Titanium`, `Porcelain`), procedural surface bump grain maps, custom image texture upload, and four lighting presets.
- **Native OBJ & STL I/O**:
  - Import `.obj` and `.stl` files via the **Import** button or drag-and-drop onto the viewport (automatically welded and normalized).
  - Start from welded primitives (`Classical Bust`, `Clay Sphere`, `Sculpt Block`, `Torus Ring`, `Cylinder`, `Low-Poly Core`) and subdivide for 4× triangle density per step.
  - Export **Wavefront OBJ** (normals, UVs, vertex RGB colors, and optional `.mtl`), **Binary or ASCII STL** (scale presets, live millimeter dimensions, Z-up slicer orientation, and flat build-plate grounding), baked **Texture PNG**, and studio render screenshots.
- **Studio Controls**: Undo/redo history stack, camera presets (`Front`, `Side`, `Top`, `Back`, `3D`), wireframe and floor grid toggles, and a collapsible bottom control dock.

## Controls & Shortcuts

| Input | Action |
| --- | --- |
| **Left-drag on mesh** | Apply active sculpt, mask, or paint brush |
| **Left-drag on background** / **Right-drag** | Orbit camera |
| **Middle-drag** | Pan camera |
| **Scroll wheel** | Zoom |
| **Hold `Shift` while sculpting** | Temporary Smooth brush |
| **Hold `Alt`** | Temporary Invert / Erase |
| **`1` – `8`** | Select sculpt brush (`Draw` → `Grab`) |
| **`[` / `]`** | Decrease / increase brush size |
| **`W`** | Toggle wireframe overlay |
| **`F`** | Reset camera view |
| **`H`** | Hide / show bottom control dock |
| **`Ctrl/Cmd + Z`** | Undo |
| **`Ctrl/Cmd + Shift + Z`** / **`Ctrl/Cmd + Y`** | Redo |

## Publish to GitHub Pages

Because [`index.html`](index.html) is a single self-contained HTML file using Three.js via CDN ES modules, no build step or Node.js setup is required.

### Option 1: Deploy from Branch (Fastest)
1. Push this repository to GitHub.
2. Open **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **Deploy from a branch**.
4. Select branch **`main`** and folder **`/ (root)`**, then click **Save**.

Your studio will be live at **[https://tbagriyanik.github.io/FormaSculpt/](https://tbagriyanik.github.io/FormaSculpt/)**.

### Option 2: GitHub Actions Workflow
The included [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) deploys `index.html` and `.nojekyll` automatically with no npm install or compilation step.

1. Open **Settings → Pages** and select **Source: GitHub Actions**.
2. Push to `main` (or trigger the workflow from the **Actions** tab).

## Run Locally

Just serve the root folder with any static HTTP server (or open `index.html` directly):

```bash
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

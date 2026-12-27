# Forma Sculpt

An online 3D sculpting, masking, clipping, and texture painting studio built with **Next.js**, **React**, and **Three.js**, with native **OBJ** and **STL** import and export. Everything runs directly in the browser using WebGL—no backend server or external asset hosting required.

## Features

- **Sculpting**: Real-time brushes (`Draw`, `Clay`, `Smooth`, `Inflate`, `Pinch`, `Crease`, `Flatten`, and `Grab`) with Add/Carve inversion, adjustable radius and strength, four falloff curves (`Smooth`, `Sharp`, `Round`, `Flat`), and live X/Y/Z symmetry mirroring.
- **Masking**: Paint or erase vertex masks, drag a **Box Mask** rectangle, invert/fill/clear/blur/sharpen masks, auto-mask concave creases or lower base regions, and raise masked relief.
- **Clipping & Slicing**: Screen-space **Clip Line**, **Trim Box**, and interactive **Slice Plane** (X/Y/Z axes, offset slider, flip side, live cutaway preview, and permanent slice baking for flat 3D-print bases).
- **Textures & Materials**: Vertex color painting with swatches and custom picker, fill/clear paint tools, six PBR studio finishes (`Terracotta`, `Chavant`, `Plaster`, `Bronze`, `Titanium`, `Porcelain`), procedural surface bump grain maps, custom image texture upload, and four lighting presets.
- **Native OBJ & STL I/O**:
  - Import `.obj` and `.stl` files via the **Import** button or drag-and-drop onto the viewport (with automatic vertex welding, normalization, and normal recalculation).
  - Start from built-in welded primitives (`Classical Bust`, `Clay Sphere`, `Sculpt Block`, `Torus Ring`, `Cylinder`, `Low-Poly Core`) and subdivide for up to 4× triangle density per step.
  - Export **Wavefront OBJ** (normals, UVs, extended vertex RGB colors, and optional `.mtl` file), **Binary or ASCII STL** (scale presets, live millimeter dimensions, Z-up slicer orientation, and flat build-plate grounding), baked **Texture PNG**, and studio render screenshots.
- **Studio Ergonomics**: Undo/redo history stack, camera presets (`Front`, `Side`, `Top`, `Back`, `3D`), wireframe and floor grid toggles, and a collapsible bottom control dock.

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

## Local Development

Requires **Node.js 20+**.

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

### Scripts

- `npm run dev` — Start the Next.js development server.
- `npm run build` — Build for standard Node/standalone hosting.
- `npm run build:pages` — Build a static export in `./out` configured for GitHub Pages.
- `npm run lint` — Run ESLint checks.

## Publish to GitHub Pages

This repository includes a pre-configured GitHub Actions workflow at `.github/workflows/deploy.yml` and static export support in `next.config.ts`.

1. Push this project to a GitHub repository with default branch **`main`**.
2. In your repository on GitHub, go to **Settings → Pages**.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Push to `main` (or trigger the **Deploy to GitHub Pages** workflow manually from the **Actions** tab).

The workflow automatically detects your repository's base path, builds the static bundle with `GITHUB_PAGES=true`, preserves `_next/` assets via `.nojekyll`, and publishes `./out` to GitHub Pages.

### Local Static Export Preview

To test the GitHub Pages build locally for a project site (e.g., `https://<user>.github.io/<repo>/`):

```bash
GITHUB_PAGES=true NEXT_PUBLIC_BASE_PATH=/<repo> npm run build
```

For a user/organization site (`https://<user>.github.io/`) or a custom domain, omit `NEXT_PUBLIC_BASE_PATH`:

```bash
npm run build:pages
```

The exported static site is written to the `./out` directory.

## Tech Stack

- [Next.js 15](https://nextjs.org/) (App Router, conditional static export)
- [React 19](https://react.dev/) & TypeScript
- [Three.js](https://threejs.org/) (`OrbitControls`, `RoomEnvironment`, `OBJLoader`, `STLLoader`)
- [Tailwind CSS v4](https://tailwindcss.com/)
- [Lucide React](https://lucide.dev/)

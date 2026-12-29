<div align="center">

<img src="public/icon.svg" width="76" alt="">

# Annotator

**Label images and video frames, then export a dataset ready for training.**<br>
A desktop app that works fully offline, AI included.

![React](https://img.shields.io/badge/React_19-0a0a0a?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-0a0a0a?logo=typescript&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri_2-0a0a0a?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-0a0a0a?logo=rust&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-0a0a0a?logo=vite&logoColor=white)

Made by [**Jyotsna Jha**](https://github.com/jyotsna-jha)

<br>

<img src="docs/editor.png" alt="The Annotator editor, with labelled cars and a road sign">

</div>

## Features

| | |
| --- | --- |
| **Draw** | Bounding boxes, polygons and brush masks, with move, resize, undo and autosave |
| **AI help** | Find objects, detect 17-point body poses, or click an object to segment it |
| **Video** | Turn MP4, MOV, MKV or WebM into frames: choose every Nth frame and a limit |
| **Organise** | Classes with colours, tags, attributes, layers and comments pinned to the image |
| **Focus** | Draw a region of interest and keep every tool inside it |
| **Export** | YOLO, YOLO segmentation, YOLO pose, COCO, Pascal VOC and CSV, split into train / validation / test |
| **Private** | No account, no server, no uploads. Projects and AI models stay on your computer |

## Screenshots

| Label and recolour classes | Region of interest |
| --- | --- |
| ![Label popup](docs/labels.png) | ![Region of interest](docs/region.png) |
| **Pin comments** | **Export a dataset** |
| ![Comments](docs/comments.png) | ![Export dialog](docs/export.png) |

## Get started

You need [Node.js](https://nodejs.org). The desktop app also needs
[Rust and the Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/jyotsna-jha/Annotator.git
cd Annotator
npm install
npm run models      # downloads the object and pose models (29 MB)
npm run dev         # opens in a browser at http://localhost:1430
```

| Command | What it does |
| --- | --- |
| `npm run app` | Runs the desktop app in development |
| `npm run app:build` | Builds the Windows installer into `src-tauri/target/release/bundle/nsis` |
| `npm run build:web` | Builds a web version into `dist/`, models included |
| `npm test` | Runs the tests |

A host for the web version should send `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp`, so the AI can use several CPU cores.

## AI models

Models are too large for git, so they live in the ignored `models/` folder.

| Feature | Model | How to get it |
| --- | --- | --- |
| Find objects | EfficientDet Lite0 and Lite2, 80 everyday classes | `npm run models` |
| Detect poses | MediaPipe Pose Landmarker | `npm run models` |
| Segment | SAM 2 Hiera Tiny by Meta, exported to ONNX | Add `sam2_hiera_tiny_encoder.ort` and `sam2_hiera_tiny_decoder_pr1.onnx` to `models/` |

Everything except Segment works without the SAM 2 files.

## Shortcuts

<details>
<summary>Show all shortcuts</summary>

| Key | Action |
| --- | --- |
| `V` `R` `B` `P` `S` | Select, region, box, polygon, segment |
| `E` `M` `C` | Eraser, edit mask, comment |
| `A` / `E`, `[` `]` | While brushing: add / erase, brush size |
| `1`–`9` | Choose a class, and apply it to the selected annotation |
| `←` `→` | Previous / next image |
| `Enter` / `Esc` / `Backspace` | Close polygon / cancel / remove last point |
| `Delete` | Delete the selected annotation |
| `Ctrl+Z` `Ctrl+Y` | Undo, redo |
| Scroll, `+` `-`, `F` | Zoom, fit |
| `Space` + drag | Pan |

</details>

## How it is built

```text
src/
  components/   Editor.tsx holds the screen together, Canvas.tsx does the drawing
  hooks/        useProject.ts: project state, undo history, autosave
  lib/
    dataset.ts  export formats and splitting
    detect.ts   objects and poses (MediaPipe)
    segment.ts  click to segment (SAM 2, WebGPU with a CPU fallback)
    mask.ts     brush strokes and outlines
    video.ts    frame extraction
    db.ts       local storage (IndexedDB)
src-tauri/      the desktop window and file saving
```

## Author

**Jyotsna Jha** · [github.com/jyotsna-jha](https://github.com/jyotsna-jha)

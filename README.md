# Eaglercraft Bedrock Portable

A portable, no-elevation Electron wrapper for **Eaglercraft Bedrock Edition** (`https://eaglercraft.com/play?version=bedrock&launch=1`) tuned for desktop performance, full-viewport gameplay, pointer lock, and built-in ad blocking.

## Features

- **Starts Windowed (`1280×720`) with Full-Viewport Bedrock**: Electron opens in a normal centered window by default while Eaglercraft Bedrock fills 100% of the window edge-to-edge (`100vw × 100vh`). Pressing `F11` toggles the Electron window between windowed and monitor fullscreen without shrinking the game back into the website UI.
- **No Admin / No Elevation & No Sign-In Popups**: Runs strictly as the current user (`asInvoker`), disables Eaglercraft sign-in links and the "Save your progress" email modal, and saves all worlds, settings, and cache locally in `EaglercraftData/` next to the `.exe`.
- **Function Keys & Game Input**: All other function keys (`F1`–`F10`, `F12`) and game combos (`Ctrl+W`, `Ctrl+Q`, `Tab`, `Backspace`, etc.) pass directly to Minecraft while browser defaults (reload, back/forward navigation, zoom, find, print, save, close tab/window) are suppressed. Pointer lock and keyboard lock are enabled across all game and `blob:` frames.
- **Crash Auto-Close**: Automatically closes the entire Electron window if the Minecraft renderer, out-of-process game iframe, WASM runtime, or GPU process crashes.
- **Built-in Ad & Tracker Blocker**: Uses `@ghostery/adblocker-electron` (EasyList, EasyPrivacy, Peter Lowe, and uBlock Origin filter lists) with a bundled prebuilt engine (`assets/adblocker-engine.bin`) and cosmetic CSS hiding.
- **Desktop GPU, Memory & WASM Tuning**:
  - Uses a bounded V8 heap cap (25% of system RAM, clamped between 1 GB and 2 GB) so JS isolates GC cleanly and Bedrock's WASM linear memory has room without starving other Windows apps.
  - Forces high-performance GPU selection, hardware WebGL/WebGL2, GPU rasterization, OOP 2D canvas, ANGLE (`d3d11`), and WebAssembly GC + JSPI + `SharedArrayBuffer`.

## Running the Portable Build

After building (`npm.cmd run build`):

- **Instant launch (recommended):** `dist/win-unpacked/Eaglercraft Bedrock.exe` (keep the `win-unpacked` folder together; worlds save in `dist/win-unpacked/EaglercraftData/`).
- **Single-file portable:** `dist/Eaglercraft-Bedrock-Portable.exe` (self-extracts to temp on launch; worlds save in `EaglercraftData/` next to the `.exe`).

## Shortcut

- `F11` — Toggle Electron window fullscreen/windowed (the only wrapper shortcut; Bedrock remains full-viewport inside the window).

## Optional CLI Flags

- `--fullscreen` — Start the Electron window in monitor fullscreen instead of windowed `1280×720`.
- `--no-adblock` — Start with the built-in ad & tracker blocker disabled.
- `--uncap-fps` — Disables GPU VSync and frame-rate cap (note: Eaglercraft recommends leaving VSync enabled by default for lowest WASM input lag).
- `--angle=d3d11|gl|vulkan` — Override the ANGLE graphics backend (default: `d3d11`).
- `--menu` — Open the Eaglercraft Bedrock version page without auto-launching immediately.

## Development Commands

```powershell
npm.cmd install
npm.cmd start
npm.cmd run smoke
npm.cmd run build
```

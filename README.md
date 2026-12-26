# STL Viewer

A small desktop app for looking at the STL files on your own disk. Nothing is
uploaded and it needs no network.

- Remembers one folder and lists every STL under it, with a filter. The up and
  down arrows step through the files.
- Opens a file dropped on the window, or sent from Finder's *Open With*.
- Shows dimensions, triangle count and file size. STL files carry no unit, so
  the dimensions are plain numbers; millimetres are usual.

Drag to rotate, right-drag to pan, scroll to zoom.

## Build

Needs Rust, Node and pnpm.

```bash
./install.sh       # build and install to /Applications (macOS)
```

```bash
pnpm tauri dev     # run from source
```

Built and used on macOS. Tauri also targets Linux and Windows, but neither has
been tried.

The remembered folder is kept in `settings.json` in the app's config folder: on
macOS, `~/Library/Application Support/xyz.nfunc.stlviewer/`.

## Credit

The 3D view comes from
[simple-stl-viewer](https://github.com/hzrd149/simple-stl-viewer) by hzrd149, at
commit `92ff9ea`. That project is a web page and an embeddable component; this
one keeps its viewer and replaces the rest. Both are MIT licensed: see
[LICENSE](LICENSE).

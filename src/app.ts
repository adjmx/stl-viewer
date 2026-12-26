import { LitElement, css, html } from "lit";
import { customElement, query, state } from "lit/decorators.js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import "./stl-viewer.ts";
import type { ModelInfo, STLViewer } from "./stl-viewer.ts";

interface StlFile {
  path: string;
  name: string;
  /** Folder relative to the remembered one; empty at its top level. */
  dir: string;
  size: number;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

const formatSize = (bytes: number) =>
  bytes < 1e6
    ? `${Math.max(1, Math.round(bytes / 1e3))} KB`
    : `${(bytes / 1e6).toFixed(1)} MB`;

const formatLength = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 2 });

@customElement("stl-viewer-app")
export class STLViewerApp extends LitElement {
  @state() private folder: string | null = null;
  @state() private files: StlFile[] = [];
  @state() private folderError = "";
  @state() private filter = "";

  @state() private current = "";
  @state() private loading = false;
  @state() private fileError = "";
  @state() private info: (ModelInfo & { bytes: number }) | null = null;

  @query("stl-viewer") private viewer!: STLViewer;

  protected async firstUpdated(): Promise<void> {
    window.addEventListener("focus", () => void this.scan());

    this.folder = await invoke<string | null>("get_folder");
    void this.scan();

    // Files opened from Finder wait in the backend until asked for, so one that
    // arrives before this page has loaded is not lost.
    const takeOpened = async () => {
      const path = await invoke<string | null>("take_opened");
      if (path) void this.open(path);
    };
    await listen("file-opened", () => void takeOpened());
    await takeOpened();

    await getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "drop" && payload.paths[0]) {
        void this.open(payload.paths[0]);
      }
    });
  }

  private async chooseFolder(): Promise<void> {
    try {
      const folder = await invoke<string | null>("choose_folder");
      if (!folder) return;
      this.folder = folder;
      this.files = [];
      this.filter = "";
      await this.scan();
    } catch (error) {
      this.folderError = String(error);
    }
  }

  private async scan(): Promise<void> {
    const folder = this.folder;
    if (!folder) return;
    try {
      const files = await invoke<StlFile[]>("list_stl", { folder });
      if (folder !== this.folder) return;
      this.files = files;
      this.folderError = "";
    } catch (error) {
      if (folder !== this.folder) return;
      this.files = [];
      this.folderError = String(error);
    }
  }

  private async open(path: string): Promise<void> {
    this.current = path;
    this.loading = true;
    this.fileError = "";
    this.info = null;
    try {
      const buffer = await invoke<ArrayBuffer>("read_stl", { path });
      // A newer choice may have been made while this one was being read.
      if (path !== this.current) return;
      const info = this.viewer.showBuffer(buffer);
      this.info = { ...info, bytes: buffer.byteLength };
    } catch (error) {
      if (path !== this.current) return;
      this.viewer.clear();
      this.fileError = error instanceof Error ? error.message : String(error);
    }
    this.loading = false;
  }

  private get visibleFiles(): StlFile[] {
    const needle = this.filter.trim().toLowerCase();
    if (!needle) return this.files;
    return this.files.filter((f) =>
      `${f.dir}/${f.name}`.toLowerCase().includes(needle),
    );
  }

  private handleListKey(e: KeyboardEvent): void {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const files = this.visibleFiles;
    const next = files[files.findIndex((f) => f.path === this.current) + step];
    if (!next) return;
    void this.open(next.path);
    const row = this.renderRoot.querySelector<HTMLElement>(
      `[data-path="${CSS.escape(next.path)}"]`,
    );
    row?.focus();
  }

  render() {
    return html`
      <aside>
        <div class="folder">
          <button @click=${this.chooseFolder}>
            ${this.folder ? "Change folder…" : "Choose folder…"}
          </button>
          ${this.folder
            ? html`<div class="folder-name" title=${this.folder}>
                ${baseName(this.folder)}
              </div>`
            : null}
        </div>
        ${this.folder ? this.renderList() : null}
      </aside>
      <main>
        <stl-viewer></stl-viewer>
        ${this.renderMessage()} ${this.renderInfo()}
      </main>
    `;
  }

  private renderList() {
    if (this.folderError) {
      return html`<p class="note" role="alert">${this.folderError}</p>`;
    }
    const files = this.visibleFiles;
    return html`
      <input
        type="search"
        aria-label="Filter files"
        placeholder="Filter ${this.files.length} files"
        .value=${this.filter}
        @input=${(e: Event) =>
          (this.filter = (e.target as HTMLInputElement).value)}
      />
      <div class="list" @keydown=${this.handleListKey}>
        ${files.map(
          (f) => html`
            <button
              class="file"
              data-path=${f.path}
              title=${f.path}
              aria-current=${f.path === this.current}
              @click=${() => this.open(f.path)}
            >
              <span class="name">${f.name}</span>
              ${f.dir ? html`<span class="dir">${f.dir}</span>` : null}
            </button>
          `,
        )}
        ${files.length === 0
          ? html`<p class="note">
              ${this.files.length ? "No matches." : "No STL files here."}
            </p>`
          : null}
      </div>
    `;
  }

  private renderMessage() {
    if (this.fileError) {
      return html`<div class="message" role="alert">
        <strong>Could not open ${baseName(this.current)}</strong>
        <span>${this.fileError}</span>
      </div>`;
    }
    if (this.loading) return html`<div class="message">Loading…</div>`;
    if (!this.current) {
      return html`<div class="message">
        ${this.folder
          ? "Pick a file, or drop an STL here."
          : "Choose your STL folder, or drop an STL here."}
      </div>`;
    }
    return null;
  }

  private renderInfo() {
    if (!this.info) return null;
    const { x, y, z } = this.info.size;
    return html`
      <div class="info">
        <strong>${baseName(this.current)}</strong>
        <span
          title="Width × depth × height. STL files carry no unit; mm is usual."
        >
          ${formatLength(x)} × ${formatLength(y)} × ${formatLength(z)}
        </span>
        <span>${this.info.triangles.toLocaleString()} triangles</span>
        <span>${formatSize(this.info.bytes)}</span>
        <button @click=${() => this.viewer.resetView()}>Reset view</button>
      </div>
    `;
  }

  static styles = css`
    :host {
      color-scheme: light dark;
      --panel: light-dark(#f4f4f5, #232326);
      --line: light-dark(#d4d4d8, #3f3f46);
      --text: light-dark(#18181b, #f4f4f5);
      --soft: light-dark(#52525b, #b4b4bd);
      --accent: #1a5fb4;
      display: flex;
      height: 100vh;
      color: var(--text);
      font-size: 14px;
    }

    aside {
      width: 280px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 12px 0 0;
      background: var(--panel);
      border-right: 1px solid var(--line);
    }

    .folder,
    .note {
      margin: 0;
      padding: 0 12px;
    }

    .folder-name {
      margin-top: 8px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .note {
      color: var(--soft);
      overflow-wrap: anywhere;
    }

    button,
    input {
      font: inherit;
    }

    input {
      margin: 0 12px;
      padding: 5px 8px;
    }

    .list {
      flex: 1;
      overflow-y: auto;
      border-top: 1px solid var(--line);
      padding: 6px 0;
    }

    .file {
      display: block;
      width: 100%;
      padding: 6px 12px;
      border: 0;
      background: none;
      color: inherit;
      text-align: left;
      content-visibility: auto;
      contain-intrinsic-size: auto 50px;
    }

    .file:hover {
      background: light-dark(#e4e4e7, #323237);
    }

    .file:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }

    .file[aria-current="true"] {
      background: var(--accent);
      color: white;
    }

    .name,
    .dir {
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .dir {
      font-size: 13px;
      color: var(--soft);
    }

    .file[aria-current="true"] .dir {
      color: white;
    }

    main {
      position: relative;
      flex: 1;
      min-width: 0;
      background: #a0a0a0;
    }

    .message {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      display: flex;
      flex-direction: column;
      gap: 4px;
      max-width: 80%;
      padding: 14px 18px;
      border-radius: 8px;
      background: var(--panel);
      text-align: center;
      overflow-wrap: anywhere;
      pointer-events: none;
    }

    .info {
      position: absolute;
      left: 12px;
      right: 12px;
      bottom: 12px;
      width: fit-content;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 18px;
      padding: 8px 12px;
      border-radius: 8px;
      background: var(--panel);
      font-variant-numeric: tabular-nums;
    }
  `;
}

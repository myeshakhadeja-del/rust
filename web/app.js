/*
 * File Sorter — browser port of the Rust CLI in ../src/main.rs.
 *
 * The first half of this file is the sorting logic and mirrors the CLI
 * function for function (same category table, same `_1`, `_2` collision
 * rules, same re-check right before each move). Keep the two in sync.
 * The second half is the page UI.
 */
(() => {
  'use strict';

  // ------------------------------------------------------------------
  // Sorting rules (mirror `Category` in src/main.rs)
  // ------------------------------------------------------------------

  /** Destination folders in display order, with the extensions they take. */
  const CATEGORIES = [
    { folder: 'PDFs', color: '#ee7b6a', exts: ['pdf'] },
    {
      folder: 'Images',
      color: '#6cb8ee',
      exts: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'tif', 'tiff', 'webp', 'svg', 'ico',
        'heic', 'heif', 'raw', 'avif'],
    },
    {
      folder: 'Documents',
      color: '#ded7c3',
      exts: ['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'tex', 'pages', 'wpd'],
    },
    {
      folder: 'Spreadsheets',
      color: '#7ccf9a',
      exts: ['xls', 'xlsx', 'xlsm', 'ods', 'csv', 'tsv', 'numbers'],
    },
    {
      folder: 'Presentations',
      color: '#f0a35a',
      exts: ['ppt', 'pptx', 'pps', 'ppsx', 'odp', 'key'],
    },
    {
      folder: 'Archives',
      color: '#c39a72',
      exts: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'iso'],
    },
    {
      folder: 'Videos',
      color: '#a995f0',
      exts: ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg', '3gp'],
    },
    {
      folder: 'Audio',
      color: '#ec8fc0',
      exts: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'oga', 'm4a', 'wma', 'opus', 'aiff',
        'mid', 'midi'],
    },
    {
      folder: 'Code',
      color: '#5cc8c0',
      exts: ['rs', 'py', 'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'html', 'htm', 'css',
        'scss', 'json', 'xml', 'yaml', 'yml', 'toml', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs',
        'java', 'kt', 'swift', 'go', 'rb', 'php', 'sh', 'bash', 'ps1', 'bat', 'sql', 'lua',
        'dart'],
    },
    { folder: 'Other', color: '#a0a6b3', exts: [] },
  ];

  const FOLDER_BY_EXT = new Map(
    CATEGORIES.flatMap((c) => c.exts.map((ext) => [ext, c.folder])),
  );

  /**
   * Split a file name the way Rust's `Path::file_stem` / `Path::extension`
   * do: at the last dot, except that a name with no dot, or whose only dot
   * is the leading one (".gitignore"), has no extension.
   */
  function splitName(name) {
    const dot = name.lastIndexOf('.');
    if (dot <= 0) return { stem: name, ext: null };
    return { stem: name.slice(0, dot), ext: name.slice(dot + 1) };
  }

  /** ASCII-only lowercasing, like Rust's `to_ascii_lowercase`. */
  function asciiLower(s) {
    return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  }

  /** Folder a file name is sorted into, by extension (case-insensitive). */
  function categoryOf(name) {
    const { ext } = splitName(name);
    if (ext === null) return 'Other';
    return FOLDER_BY_EXT.get(asciiLower(ext)) ?? 'Other';
  }

  /** Candidate name with a numeric suffix: `name_N.ext`. */
  function suffixedName(name, n) {
    const { stem, ext } = splitName(name);
    return ext === null ? `${stem}_${n}` : `${stem}_${n}.${ext}`;
  }

  /** Order names by code point, which is how the CLI's path sort orders them. */
  function compareNames(a, b) {
    const ai = a[Symbol.iterator]();
    const bi = b[Symbol.iterator]();
    for (;;) {
      const x = ai.next();
      const y = bi.next();
      if (x.done || y.done) return (x.done ? 0 : 1) - (y.done ? 0 : 1);
      const d = x.value.codePointAt(0) - y.value.codePointAt(0);
      if (d !== 0) return d;
    }
  }

  const destKey = (folder, name) => `${folder}/${name}`;

  /**
   * Find a name in `folder` for `name` that neither exists in the directory
   * nor is already reserved by another planned move.
   */
  async function uniqueDestination(dir, folder, name, reserved) {
    const isFree = async (candidate) =>
      !reserved.has(destKey(folder, candidate)) && !(await dir.exists(folder, candidate));

    if (await isFree(name)) return name;
    for (let n = 1; ; n += 1) {
      const candidate = suffixedName(name, n);
      if (await isFree(candidate)) return candidate;
    }
  }

  /**
   * Scan the top level of `dir` and plan where each file should go.
   * Subfolders (including existing category folders) are left alone.
   * Reads only; nothing is created or moved.
   */
  async function planMoves(dir) {
    const names = (await dir.listFiles()).sort(compareNames);
    const reserved = new Set();
    const plan = [];

    for (const from of names) {
      const folder = categoryOf(from);
      const to = await uniqueDestination(dir, folder, from, reserved);
      reserved.add(destKey(folder, to));
      plan.push({ from, folder, to });
    }
    return plan;
  }

  /**
   * Carry out a plan. Each destination is re-checked right before moving so
   * a file that appeared since planning is never overwritten.
   *
   * Unlike the CLI, a file that fails to move does not stop the run: it is
   * reported as failed and the rest carry on. `onProgress(index, outcome)`
   * is called after each file.
   */
  async function executePlan(dir, plan, onProgress = () => {}) {
    const outcomes = [];
    const nothingReserved = new Set();

    for (const [index, move] of plan.entries()) {
      const outcome = { ...move, ok: false, error: null };
      try {
        if (await dir.exists(move.folder, move.to)) {
          outcome.to = await uniqueDestination(dir, move.folder, move.to, nothingReserved);
        }
        await dir.move(move.from, move.folder, outcome.to);
        outcome.ok = true;
      } catch (err) {
        outcome.error = describeError(err);
      }
      outcomes.push(outcome);
      onProgress(index, outcome);
    }
    return outcomes;
  }

  function describeError(err) {
    switch (err?.name) {
      case 'NotAllowedError':
        return 'the browser was not allowed to change this file';
      case 'NotFoundError':
        return 'the file is no longer there';
      case 'NoModificationAllowedError':
        return 'the file is locked or read-only';
      case 'TypeMismatchError':
        return 'a file is in the way of the destination folder';
      case 'QuotaExceededError':
        return 'there is not enough free space';
      default:
        return err?.message || 'unknown error';
    }
  }

  // ------------------------------------------------------------------
  // Directories the logic above can run against
  // ------------------------------------------------------------------

  /** A real folder picked with the File System Access API. */
  class HandleFolder {
    #root;
    #subfolders = new Map();

    constructor(rootHandle) {
      this.#root = rootHandle;
      this.name = rootHandle.name;
    }

    async listFiles() {
      const names = [];
      for await (const [name, handle] of this.#root.entries()) {
        if (handle.kind === 'file') names.push(name);
      }
      return names;
    }

    /** Ask for write access. Must be called from a click. */
    async requestWrite() {
      if (typeof this.#root.requestPermission !== 'function') return true;
      return (await this.#root.requestPermission({ mode: 'readwrite' })) === 'granted';
    }

    async exists(folder, name) {
      const sub = await this.#subfolder(folder, false);
      return sub !== null && HandleFolder.#has(sub, name);
    }

    async move(from, folder, to) {
      const dest = await this.#subfolder(folder, true);
      const source = await this.#root.getFileHandle(from);

      // Prefer a real rename: it is atomic and keeps the file's timestamps.
      if (typeof source.move === 'function') {
        try {
          await source.move(dest, to);
          return;
        } catch (err) {
          // Not every browser can rename files in a picked folder. If the
          // file is still where it was, fall back to copy-then-delete.
          const stillHere = await HandleFolder.#has(this.#root, from);
          if (!stillHere && (await HandleFolder.#has(dest, to))) return;
          if (!stillHere) throw err;
        }
      }
      await this.#copyThenDelete(source, from, dest, to);
    }

    async #copyThenDelete(source, from, dest, to) {
      if (await HandleFolder.#has(dest, to)) {
        throw new Error('a file with that name appeared in the destination');
      }
      const file = await source.getFile();
      const target = await dest.getFileHandle(to, { create: true });
      try {
        const writable = await target.createWritable();
        await file.stream().pipeTo(writable); // closes the file when done
        const written = await target.getFile();
        if (written.size !== file.size) throw new Error('the copy came out incomplete');
      } catch (err) {
        await dest.removeEntry(to).catch(() => {});
        throw err;
      }
      // Only remove the original once the copy is verified.
      await this.#root.removeEntry(from);
    }

    /** Handle for a category folder, or null if it is missing and !create. */
    async #subfolder(folder, create) {
      const cached = this.#subfolders.get(folder);
      if (cached) return cached;
      try {
        const handle = await this.#root.getDirectoryHandle(folder, { create });
        this.#subfolders.set(folder, handle);
        return handle;
      } catch (err) {
        if (!create && (err.name === 'NotFoundError' || err.name === 'TypeMismatchError')) {
          return null;
        }
        throw err;
      }
    }

    /**
     * Whether `dirHandle` has an entry called `name` (file or folder). This
     * asks the file system itself, so it is case-insensitive wherever the
     * disk is.
     */
    static async #has(dirHandle, name) {
      try {
        await dirHandle.getFileHandle(name);
        return true;
      } catch (err) {
        if (err.name === 'NotFoundError') return false;
        if (err.name === 'TypeMismatchError') return true; // a folder has that name
        throw err;
      }
    }
  }

  /** An in-memory folder, used for the demo. Nothing touches the disk. */
  class MemoryFolder {
    #files;
    #subfolders;
    #delayMs;

    constructor(name, files, subfolders = {}, delayMs = 0) {
      this.name = name;
      this.#files = new Set(files);
      this.#subfolders = new Map(
        Object.entries(subfolders).map(([folder, names]) => [folder, new Set(names)]),
      );
      this.#delayMs = delayMs;
    }

    async listFiles() {
      return [...this.#files];
    }

    async requestWrite() {
      return true;
    }

    async exists(folder, name) {
      return this.#subfolders.get(folder)?.has(name) ?? false;
    }

    async move(from, folder, to) {
      if (this.#delayMs) await new Promise((r) => setTimeout(r, this.#delayMs));
      if (!this.#files.has(from)) {
        throw new DOMException('missing', 'NotFoundError');
      }
      if (!this.#subfolders.has(folder)) this.#subfolders.set(folder, new Set());
      const dest = this.#subfolders.get(folder);
      if (dest.has(to)) throw new Error('refusing to overwrite an existing file');
      this.#files.delete(from);
      dest.add(to);
    }

    /** Folder contents, for inspection: { folder: [names] }. */
    snapshot() {
      return {
        files: [...this.#files],
        subfolders: Object.fromEntries(
          [...this.#subfolders].map(([folder, names]) => [folder, [...names]]),
        ),
      };
    }
  }

  function createDemoFolder() {
    return new MemoryFolder(
      'Downloads (demo)',
      [
        'report.pdf',
        'invoice.pdf',
        'invoice_1.pdf',
        'photo.jpg',
        'Screenshot 2026-11-30.PNG',
        'logo.svg',
        'meeting-notes.txt',
        'cover-letter.docx',
        'budget.xlsx',
        'contacts.csv',
        'pitch-deck.pptx',
        'backup.zip',
        'site.tar.gz',
        'holiday.mp4',
        'podcast-episode.mp3',
        'voice-memo.m4a',
        'setup.exe',
        'script.py',
        'index.html',
        'README',
      ],
      {
        // Files already sitting in category folders, to show collision handling.
        PDFs: ['report.pdf', 'invoice.pdf'],
        Images: ['photo.jpg', 'photo_1.jpg'],
        'Old stuff': ['taxes-2019.pdf'],
      },
      110,
    );
  }

  // Exposed for the browser console and for testing the logic directly.
  window.FileSorter = {
    CATEGORIES,
    categoryOf,
    suffixedName,
    compareNames,
    planMoves,
    executePlan,
    HandleFolder,
    MemoryFolder,
    createDemoFolder,
  };

  // ------------------------------------------------------------------
  // Page UI
  // ------------------------------------------------------------------

  const $ = (id) => document.getElementById(id);
  const ui = {
    choose: $('choose'),
    demo: $('demo'),
    supportNote: $('support-note'),
    notice: $('notice'),
    workspace: $('workspace'),
    folderName: $('folder-name'),
    stage: $('stage'),
    summary: $('plan-summary'),
    rescan: $('rescan'),
    organize: $('organize'),
    progress: $('progress'),
    progressBar: $('progress-bar'),
    progressText: $('progress-text'),
    result: $('result'),
    cards: $('cards'),
    confirm: $('confirm'),
    confirmTitle: $('confirm-title'),
    confirmBody: $('confirm-body'),
    confirmCancel: $('confirm-cancel'),
    confirmOk: $('confirm-ok'),
  };

  const state = {
    dir: null,
    isDemo: false,
    plan: [],
    rows: [], // <li> per planned move, same order as `plan`
    busy: false,
  };

  const canPickFolders = typeof window.showDirectoryPicker === 'function';

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showNotice(message) {
    ui.notice.textContent = message;
    ui.notice.hidden = !message;
  }

  function setStage(stage) {
    const labels = { preview: 'Dry-run preview', running: 'Organizing', done: 'Organized' };
    ui.stage.dataset.stage = stage;
    ui.stage.textContent = labels[stage];
  }

  function setBusy(busy) {
    state.busy = busy;
    ui.choose.disabled = busy || !canPickFolders;
    ui.demo.disabled = busy;
    ui.rescan.disabled = busy;
    ui.organize.disabled = busy;
  }

  /** Suffix badge text for a move whose name had to change, else null. */
  function renameBadge(move) {
    if (move.to === move.from) return null;
    const { stem: fromStem } = splitName(move.from);
    const { stem: toStem } = splitName(move.to);
    return toStem.startsWith(fromStem) ? toStem.slice(fromStem.length) : 'renamed';
  }

  function renderRow(move) {
    const row = el('li', 'move');
    row.append(
      el('span', 'move-from', move.from),
      el('span', 'move-arrow', '→'),
      el('span', 'move-to', `${move.folder}/${move.to}`),
    );
    const badge = renameBadge(move);
    if (badge) {
      const pill = el('span', 'badge', badge);
      pill.title = `${move.folder}/${move.from} is taken, so this file is renamed`;
      row.append(pill);
    }
    row.append(el('span', 'move-status'));
    return row;
  }

  function renderPlan() {
    const { dir, plan } = state;
    ui.folderName.textContent = dir.name;
    ui.result.hidden = true;
    ui.progress.hidden = true;
    ui.cards.replaceChildren();
    state.rows = [];
    setStage('preview');

    if (plan.length === 0) {
      ui.summary.textContent = '';
      ui.organize.hidden = true;
      ui.cards.append(
        el(
          'p',
          'empty',
          `No files to sort in ${dir.name}. Only loose files at the top level are sorted; ` +
            'subfolders stay where they are.',
        ),
      );
      return;
    }

    const folders = new Set(plan.map((m) => m.folder));
    const renamed = plan.filter((m) => m.to !== m.from).length;
    ui.summary.textContent =
      `${plural(plan.length, 'file')} would move into ${plural(folders.size, 'folder')}. ` +
      (renamed
        ? `${plural(renamed, 'file')} would be renamed so nothing is overwritten.`
        : 'No name conflicts.');
    ui.organize.hidden = false;

    const rowByMove = new Map();
    for (const category of CATEGORIES) {
      const moves = plan.filter((m) => m.folder === category.folder);
      if (moves.length === 0) continue;

      const card = el('article', 'folder');
      card.style.setProperty('--tab', category.color);

      const tab = el('h3', 'folder-tab');
      tab.append(
        el('span', null, category.folder),
        el('span', 'folder-count', plural(moves.length, 'file')),
      );

      const list = el('ul', 'moves');
      list.tabIndex = 0; // long lists scroll; keep them keyboard reachable
      list.setAttribute('aria-label', `Files going to ${category.folder}`);
      for (const move of moves) {
        const row = renderRow(move);
        rowByMove.set(move, row);
        list.append(row);
      }

      card.append(tab, list);
      ui.cards.append(card);
    }
    state.rows = plan.map((m) => rowByMove.get(m));
  }

  async function scan() {
    showNotice('');
    setBusy(true);
    try {
      state.plan = await planMoves(state.dir);
      ui.workspace.hidden = false;
      renderPlan();
    } catch (err) {
      showNotice(`Could not read ${state.dir.name}: ${describeError(err)}.`);
    } finally {
      setBusy(false);
    }
  }

  async function load(dir, isDemo) {
    state.dir = dir;
    state.isDemo = isDemo;
    await scan();
    if (!ui.workspace.hidden) ui.workspace.scrollIntoView({ block: 'start', behavior: 'auto' });
  }

  async function chooseFolder() {
    let handle;
    try {
      // Read-only until the user confirms Organize Files Now.
      handle = await window.showDirectoryPicker({ mode: 'read' });
    } catch (err) {
      if (err.name !== 'AbortError') {
        showNotice(`Could not open that folder: ${describeError(err)}.`);
      }
      return;
    }
    await load(new HandleFolder(handle), false);
  }

  function askToOrganize() {
    const { dir, plan, isDemo } = state;
    if (state.busy || plan.length === 0) return;

    const folders = new Set(plan.map((m) => m.folder)).size;
    const renamed = plan.filter((m) => m.to !== m.from).length;
    ui.confirmTitle.textContent = `Move ${plural(plan.length, 'file')}?`;
    ui.confirmBody.textContent =
      `${plural(plan.length, 'file')} in ${dir.name} will move into ${plural(folders, 'folder')}. ` +
      (renamed ? `${plural(renamed, 'file')} will be renamed so nothing is overwritten. ` : '') +
      (isDemo
        ? 'This is the demo folder, so nothing on your device changes.'
        : 'The browser may ask for permission to edit the folder. There is no undo.');
    ui.confirm.showModal();
  }

  async function organize() {
    const { dir, plan, isDemo } = state;
    showNotice('');
    setBusy(true);

    try {
      if (!(await dir.requestWrite())) {
        showNotice(`Nothing was moved: the browser was not given permission to edit ${dir.name}.`);
        return;
      }

      setStage('running');
      ui.result.hidden = true;
      ui.progress.hidden = false;
      ui.progressBar.max = plan.length;
      ui.progressBar.value = 0;
      ui.progressText.textContent = `Moving ${plural(plan.length, 'file')}…`;

      const outcomes = await executePlan(dir, plan, (index, outcome) => {
        ui.progressBar.value = index + 1;
        ui.progressText.textContent =
          `${index + 1} of ${plan.length}: ${outcome.from}`;
        markRow(state.rows[index], outcome);
      });

      renderResult(outcomes, isDemo);
    } catch (err) {
      showNotice(`Organizing stopped: ${describeError(err)}.`);
    } finally {
      setBusy(false);
    }
  }

  function markRow(row, outcome) {
    if (!row) return;
    row.classList.add(outcome.ok ? 'is-moved' : 'is-failed');
    row.querySelector('.move-to').textContent = `${outcome.folder}/${outcome.to}`;
    row.querySelector('.move-status').textContent = outcome.ok ? 'Moved' : 'Not moved';
    if (!outcome.ok) row.title = outcome.error;
  }

  function renderResult(outcomes, isDemo) {
    const moved = outcomes.filter((o) => o.ok);
    const failed = outcomes.filter((o) => !o.ok);
    const folders = new Set(moved.map((o) => o.folder));

    setStage('done');
    ui.progress.hidden = true;
    ui.organize.hidden = true;
    ui.summary.textContent = '';

    const heading = el(
      'h3',
      null,
      moved.length
        ? `Organized ${plural(moved.length, 'file')} into ${plural(folders.size, 'folder')}`
        : 'No files were moved',
    );
    const parts = [heading];

    if (moved.length) {
      const counts = el('ul', 'result-counts');
      for (const category of CATEGORIES) {
        const n = moved.filter((o) => o.folder === category.folder).length;
        if (n === 0) continue;
        const item = el('li');
        item.append(el('strong', null, String(n)), ` ${category.folder}`);
        counts.append(item);
      }
      parts.push(counts);
    }

    if (failed.length) {
      parts.push(el('p', null, `${plural(failed.length, 'file')} stayed where ${failed.length === 1 ? 'it was' : 'they were'}:`));
      const list = el('ul', 'result-failures');
      for (const o of failed) list.append(el('li', null, `${o.from}: ${o.error}`));
      parts.push(list);
    }

    if (isDemo) {
      parts.push(el('p', null, 'This was the demo folder, so nothing on your device changed.'));
    }

    ui.result.replaceChildren(...parts);
    ui.result.hidden = false;
    ui.result.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }

  // ---------- Wiring ----------

  if (!canPickFolders) {
    ui.choose.disabled = true;
    ui.supportNote.hidden = false;
  }

  ui.choose.addEventListener('click', chooseFolder);
  ui.demo.addEventListener('click', () => load(createDemoFolder(), true));
  ui.rescan.addEventListener('click', scan);
  ui.organize.addEventListener('click', askToOrganize);
  ui.confirmCancel.addEventListener('click', () => ui.confirm.close());
  ui.confirmOk.addEventListener('click', () => {
    ui.confirm.close();
    organize(); // still inside the click, so the permission prompt is allowed
  });
})();

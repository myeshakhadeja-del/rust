# Rust File Sorter

Sorts the loose files in a folder into category folders by extension. It comes in two
forms that follow the same rules:

- a Rust command-line tool (`src/main.rs`)
- a browser app (`web/`) that needs no install and no build step

Both preview first and only move files when you say so, and neither ever overwrites a
file: if a name is already taken in the destination, `_1`, `_2`, ... is added
(`report.pdf` becomes `report_1.pdf`).

## Categories

| Folder | Extensions |
| --- | --- |
| `PDFs` | pdf |
| `Images` | jpg, jpeg, png, gif, bmp, tif, tiff, webp, svg, ico, heic, heif, raw, avif |
| `Documents` | doc, docx, odt, rtf, txt, md, tex, pages, wpd |
| `Spreadsheets` | xls, xlsx, xlsm, ods, csv, tsv, numbers |
| `Presentations` | ppt, pptx, pps, ppsx, odp, key |
| `Archives` | zip, rar, 7z, tar, gz, tgz, bz2, xz, zst, iso |
| `Videos` | mp4, mkv, avi, mov, wmv, flv, webm, m4v, mpg, mpeg, 3gp |
| `Audio` | mp3, wav, flac, aac, ogg, oga, m4a, wma, opus, aiff, mid, midi |
| `Code` | rs, py, js, mjs, cjs, ts, jsx, tsx, html, htm, css, scss, json, xml, yaml, yml, toml, c, h, cpp, hpp, cc, cs, java, kt, swift, go, rb, php, sh, bash, ps1, bat, sql, lua, dart |
| `Other` | everything else, including files with no extension |

Only files at the top level of the folder are sorted. Subfolders, including category
folders that already exist, are left alone.

## Command-line tool

```sh
cargo run -- path/to/folder          # dry run: prints what would move
cargo run -- path/to/folder --move   # actually moves the files
cargo test
```

## Browser app

### Open it

The app is three static files with no dependencies, so either of these works:

1. **Open the file.** Double-click `web/index.html`, or drag it into a Chrome or Edge
   window.
2. **Serve the folder.** From the repository root:

   ```sh
   python -m http.server 8000 --directory web
   ```

   then open <http://localhost:8000>.

To put it online, upload the contents of `web/` to any static host (GitHub Pages,
Netlify, Cloudflare Pages, an S3 bucket). The host must serve it over HTTPS, because
browsers only allow folder access on secure pages.

**Vercel:** import the repository as it is. `vercel.json` tells Vercel to skip the build
and serve `web/`, and `.vercelignore` keeps the Rust CLI out of the deployment. Without
those two files Vercel tries to run the CLI as a server function and every page
returns `500 FUNCTION_INVOCATION_FAILED`.

### Use it

1. **Choose Folder** and pick the folder to sort. The app asks for read access only at
   this point. (**Load Demo Folder** loads a made-up folder instead, so you can try
   everything without touching real files.)
2. Check the **dry-run preview**. Each category card lists every
   `source → Folder/destination` move, and files that had to be renamed carry a `_1` or
   `_2` badge.
3. **Organize Files Now**, then confirm. The browser asks for permission to edit the
   folder, the category folders are created, and the files are moved with a live
   progress bar. A summary shows what moved and anything that could not be moved.

Everything runs in the browser tab. No file or file name is sent anywhere.

### Browser support and limits

- Sorting real folders needs the File System Access API
  (`window.showDirectoryPicker()`), which Chrome, Edge and other Chromium browsers
  have on desktop. Firefox and Safari do not, and most phone browsers do not either.
  There the **Choose Folder** button is disabled and the demo folder still works.
- Chrome refuses to open some folders and says they "contain system files". This can
  include the top level of Downloads, Documents and Desktop. Pick a subfolder, or use
  the command-line tool, which has no such limit.
- There is no undo. The preview is the safety net, same as the CLI's dry run.
- Files are moved by renaming them where the browser allows it. Where it does not, the
  app copies the file, checks the copy is complete, and only then deletes the
  original; a file moved this way gets a new modified date.
- If one file fails to move (locked, deleted in the meantime), the app reports it and
  carries on with the rest. The CLI stops at the first error instead.

## Keeping the two in sync

The category table and the collision rules live in two places: `Category` in
`src/main.rs` and `CATEGORIES` at the top of `web/app.js`. Change both together.

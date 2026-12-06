# Rust File Sorter
- Default to safe dry-run preview mode unless --move is passed.
- Never overwrite existing files in destination folders (append _1, _2, etc. on collision).
- After editing src/main.rs, always run cargo check and cargo test.
- Keep code idiomatic with no unsafe blocks.

## Web app (`web/`)
- `web/` is a standalone, dependency-free browser port (open `web/index.html`, or run `python -m http.server 8000 --directory web`). See README.md.
- `web/app.js` mirrors the CLI's categories and collision rules; when one changes, change the other and the table in README.md.
- Keep it a classic script (no ES modules, no CDN assets) so it works when opened from `file://`.

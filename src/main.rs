//! A small CLI that sorts the files in a directory into category folders
//! based on their extension.
//!
//! By default it only prints what it *would* do (dry run). Pass `--move` to
//! actually move files. Existing files are never overwritten: if a name is
//! already taken in the destination, `_1`, `_2`, ... is appended.

use std::collections::HashSet;
use std::env;
use std::fmt;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

/// The folder a file is sorted into.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Category {
    Pdfs,
    Images,
    Documents,
    Spreadsheets,
    Presentations,
    Archives,
    Videos,
    Audio,
    Code,
    Other,
}

impl Category {
    const ALL: [Category; 10] = [
        Category::Pdfs,
        Category::Images,
        Category::Documents,
        Category::Spreadsheets,
        Category::Presentations,
        Category::Archives,
        Category::Videos,
        Category::Audio,
        Category::Code,
        Category::Other,
    ];

    /// Name of the destination folder for this category.
    fn folder_name(self) -> &'static str {
        match self {
            Category::Pdfs => "PDFs",
            Category::Images => "Images",
            Category::Documents => "Documents",
            Category::Spreadsheets => "Spreadsheets",
            Category::Presentations => "Presentations",
            Category::Archives => "Archives",
            Category::Videos => "Videos",
            Category::Audio => "Audio",
            Category::Code => "Code",
            Category::Other => "Other",
        }
    }

    /// Categorize a lowercase extension (without the leading dot).
    fn from_extension(ext: &str) -> Category {
        match ext {
            "pdf" => Category::Pdfs,
            "jpg" | "jpeg" | "png" | "gif" | "bmp" | "tif" | "tiff" | "webp" | "svg" | "ico"
            | "heic" | "heif" | "raw" | "avif" => Category::Images,
            "doc" | "docx" | "odt" | "rtf" | "txt" | "md" | "tex" | "pages" | "wpd" => {
                Category::Documents
            }
            "xls" | "xlsx" | "xlsm" | "ods" | "csv" | "tsv" | "numbers" => Category::Spreadsheets,
            "ppt" | "pptx" | "pps" | "ppsx" | "odp" | "key" => Category::Presentations,
            "zip" | "rar" | "7z" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "zst" | "iso" => {
                Category::Archives
            }
            "mp4" | "mkv" | "avi" | "mov" | "wmv" | "flv" | "webm" | "m4v" | "mpg" | "mpeg"
            | "3gp" => Category::Videos,
            "mp3" | "wav" | "flac" | "aac" | "ogg" | "oga" | "m4a" | "wma" | "opus" | "aiff"
            | "mid" | "midi" => Category::Audio,
            "rs" | "py" | "js" | "mjs" | "cjs" | "ts" | "jsx" | "tsx" | "html" | "htm" | "css"
            | "scss" | "json" | "xml" | "yaml" | "yml" | "toml" | "c" | "h" | "cpp" | "hpp"
            | "cc" | "cs" | "java" | "kt" | "swift" | "go" | "rb" | "php" | "sh" | "bash"
            | "ps1" | "bat" | "sql" | "lua" | "dart" => Category::Code,
            _ => Category::Other,
        }
    }

    /// Categorize a file path by its extension (case-insensitive).
    fn from_path(path: &Path) -> Category {
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| Category::from_extension(&e.to_ascii_lowercase()))
            .unwrap_or(Category::Other)
    }
}

impl fmt::Display for Category {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.pad(self.folder_name())
    }
}

/// A single planned move from `from` to `to`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct PlannedMove {
    from: PathBuf,
    to: PathBuf,
    category: Category,
}

/// Parsed command-line options.
#[derive(Debug, PartialEq, Eq)]
struct Options {
    dir: PathBuf,
    do_move: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum ParseOutcome {
    Run(Options),
    Help,
}

const USAGE: &str = "\
Usage: rust-file-sorter [DIRECTORY] [--move]

Sorts the files in DIRECTORY (default: current directory) into folders:
  PDFs, Images, Documents, Spreadsheets, Presentations, Archives, Videos, Audio, Code,
  Other

Options:
  --move      Actually move the files (default is a dry-run preview)
  -h, --help  Show this help";

fn parse_args<I>(args: I) -> Result<ParseOutcome, String>
where
    I: IntoIterator<Item = String>,
{
    let mut dir: Option<PathBuf> = None;
    let mut do_move = false;

    for arg in args {
        match arg.as_str() {
            "--move" => do_move = true,
            "-h" | "--help" => return Ok(ParseOutcome::Help),
            s if s.starts_with('-') => return Err(format!("unknown option: {s}")),
            _ => {
                if dir.is_some() {
                    return Err("only one directory may be given".to_string());
                }
                dir = Some(PathBuf::from(arg));
            }
        }
    }

    Ok(ParseOutcome::Run(Options {
        dir: dir.unwrap_or_else(|| PathBuf::from(".")),
        do_move,
    }))
}

/// Build a candidate file name with a numeric suffix: `name_N.ext`.
fn suffixed_name(file_name: &Path, n: u32) -> PathBuf {
    let stem = file_name
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    match file_name.extension() {
        Some(ext) => PathBuf::from(format!("{stem}_{n}.{}", ext.to_string_lossy())),
        None => PathBuf::from(format!("{stem}_{n}")),
    }
}

/// Find a path in `dest_dir` for `file_name` that neither exists on disk nor
/// is already reserved by another planned move.
fn unique_destination(dest_dir: &Path, file_name: &Path, reserved: &HashSet<PathBuf>) -> PathBuf {
    let is_free = |p: &Path| !p.exists() && !reserved.contains(p);

    let candidate = dest_dir.join(file_name);
    if is_free(&candidate) {
        return candidate;
    }
    (1..)
        .map(|n| dest_dir.join(suffixed_name(file_name, n)))
        .find(|p| is_free(p))
        .expect("an unbounded range always yields a free name eventually")
}

/// Scan the top level of `dir` and plan where each regular file should go.
/// Subdirectories (including existing category folders) are left alone.
fn plan_moves(dir: &Path) -> io::Result<Vec<PlannedMove>> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir)?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().map(|t| t.is_file()).unwrap_or(false))
        .map(|entry| entry.path())
        .collect();
    files.sort();

    let mut reserved = HashSet::new();
    let mut plan = Vec::with_capacity(files.len());

    for from in files {
        let Some(file_name) = from.file_name().map(PathBuf::from) else {
            continue;
        };
        let category = Category::from_path(&from);
        let dest_dir = dir.join(category.folder_name());
        let to = unique_destination(&dest_dir, &file_name, &reserved);
        reserved.insert(to.clone());
        plan.push(PlannedMove { from, to, category });
    }

    Ok(plan)
}

/// Carry out a plan. Each destination is re-checked right before moving so a
/// file that appeared since planning is never overwritten.
/// Returns the moves that were actually performed.
fn execute_plan(plan: &[PlannedMove]) -> io::Result<Vec<PlannedMove>> {
    let mut done = Vec::with_capacity(plan.len());
    let empty = HashSet::new();

    for mv in plan {
        let dest_dir = mv.to.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(dest_dir)?;

        let to = if mv.to.exists() {
            let name = mv.to.file_name().map(PathBuf::from).unwrap_or_default();
            unique_destination(dest_dir, &name, &empty)
        } else {
            mv.to.clone()
        };

        fs::rename(&mv.from, &to)?;
        done.push(PlannedMove {
            from: mv.from.clone(),
            to,
            category: mv.category,
        });
    }

    Ok(done)
}

fn print_plan(plan: &[PlannedMove], base: &Path, dry_run: bool) {
    let verb = if dry_run { "would move" } else { "moved" };
    for mv in plan {
        let from = mv.from.strip_prefix(base).unwrap_or(&mv.from);
        let to = mv.to.strip_prefix(base).unwrap_or(&mv.to);
        println!("  [{}] {verb}: {} -> {}", mv.category, from.display(), to.display());
    }

    println!();
    for category in Category::ALL {
        let count = plan.iter().filter(|m| m.category == category).count();
        if count > 0 {
            println!("  {category:<14} {count}");
        }
    }
    println!("  {:<14} {}", "Total", plan.len());
}

fn run(opts: &Options) -> io::Result<()> {
    if !opts.dir.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("not a directory: {}", opts.dir.display()),
        ));
    }

    let plan = plan_moves(&opts.dir)?;
    if plan.is_empty() {
        println!("No files to sort in {}", opts.dir.display());
        return Ok(());
    }

    if opts.do_move {
        println!("Moving files in {}:", opts.dir.display());
        let done = execute_plan(&plan)?;
        print_plan(&done, &opts.dir, false);
    } else {
        println!("Dry run (no files will be moved) for {}:", opts.dir.display());
        print_plan(&plan, &opts.dir, true);
        println!("\nRe-run with --move to apply these changes.");
    }
    Ok(())
}

fn main() -> ExitCode {
    let opts = match parse_args(env::args().skip(1)) {
        Ok(ParseOutcome::Run(opts)) => opts,
        Ok(ParseOutcome::Help) => {
            println!("{USAGE}");
            return ExitCode::SUCCESS;
        }
        Err(msg) => {
            eprintln!("error: {msg}\n\n{USAGE}");
            return ExitCode::from(2);
        }
    };

    match run(&opts) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    /// A temporary directory removed when dropped.
    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            static COUNTER: AtomicU32 = AtomicU32::new(0);
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let path = env::temp_dir().join(format!(
                "rust-file-sorter-test-{}-{}-{nanos}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::SeqCst)
            ));
            fs::create_dir_all(&path).unwrap();
            TempDir(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }

        fn touch(&self, rel: &str, contents: &str) -> PathBuf {
            let p = self.0.join(rel);
            if let Some(parent) = p.parent() {
                fs::create_dir_all(parent).unwrap();
            }
            fs::write(&p, contents).unwrap();
            p
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn categorizes_each_category() {
        let cases = [
            ("report.pdf", Category::Pdfs),
            ("photo.jpg", Category::Images),
            ("logo.PNG", Category::Images),
            ("letter.docx", Category::Documents),
            ("notes.txt", Category::Documents),
            ("budget.xlsx", Category::Spreadsheets),
            ("data.csv", Category::Spreadsheets),
            ("deck.pptx", Category::Presentations),
            ("backup.zip", Category::Archives),
            ("bundle.tar.gz", Category::Archives),
            ("movie.mp4", Category::Videos),
            ("song.MP3", Category::Audio),
            ("program.exe", Category::Other),
            ("README", Category::Other),
        ];
        for (name, expected) in cases {
            assert_eq!(Category::from_path(Path::new(name)), expected, "{name}");
        }
    }

    #[test]
    fn categorizes_code_files() {
        let cases = [
            ("main.rs", Category::Code),
            ("script.PY", Category::Code),
            ("index.html", Category::Code),
            ("config.toml", Category::Code),
            ("build.sh", Category::Code),
            // Not code: these keep their existing categories.
            ("notes.md", Category::Documents),
            ("icon.svg", Category::Images),
            ("data.csv", Category::Spreadsheets),
            ("Makefile", Category::Other),
        ];
        for (name, expected) in cases {
            assert_eq!(Category::from_path(Path::new(name)), expected, "{name}");
        }
        assert_eq!(Category::Code.folder_name(), "Code");
    }

    #[test]
    fn suffixed_name_handles_extension_and_none() {
        assert_eq!(suffixed_name(Path::new("a.pdf"), 1), PathBuf::from("a_1.pdf"));
        assert_eq!(suffixed_name(Path::new("a.tar.gz"), 2), PathBuf::from("a.tar_2.gz"));
        assert_eq!(suffixed_name(Path::new("README"), 3), PathBuf::from("README_3"));
    }

    #[test]
    fn parse_args_defaults_to_dry_run() {
        assert_eq!(
            parse_args(args(&[])),
            Ok(ParseOutcome::Run(Options { dir: PathBuf::from("."), do_move: false }))
        );
        assert_eq!(
            parse_args(args(&["some/dir", "--move"])),
            Ok(ParseOutcome::Run(Options { dir: PathBuf::from("some/dir"), do_move: true }))
        );
        assert_eq!(parse_args(args(&["--help"])), Ok(ParseOutcome::Help));
        assert!(parse_args(args(&["--force"])).is_err());
        assert!(parse_args(args(&["a", "b"])).is_err());
    }

    #[test]
    fn unique_destination_appends_suffix_on_collision() {
        let tmp = TempDir::new();
        tmp.touch("PDFs/report.pdf", "existing");
        tmp.touch("PDFs/report_1.pdf", "existing");
        let dest = tmp.path().join("PDFs");

        let got = unique_destination(&dest, Path::new("report.pdf"), &HashSet::new());
        assert_eq!(got, dest.join("report_2.pdf"));

        let free = unique_destination(&dest, Path::new("new.pdf"), &HashSet::new());
        assert_eq!(free, dest.join("new.pdf"));
    }

    #[test]
    fn unique_destination_respects_reserved_paths() {
        let tmp = TempDir::new();
        let dest = tmp.path().join("PDFs");
        let reserved: HashSet<PathBuf> = [dest.join("a.pdf")].into_iter().collect();
        assert_eq!(
            unique_destination(&dest, Path::new("a.pdf"), &reserved),
            dest.join("a_1.pdf")
        );
    }

    #[test]
    fn dry_run_plan_does_not_touch_files() {
        let tmp = TempDir::new();
        let pdf = tmp.touch("doc.pdf", "pdf");
        let img = tmp.touch("pic.jpg", "jpg");
        tmp.touch("Images/keep.png", "nested"); // subdirectories are ignored

        let plan = plan_moves(tmp.path()).unwrap();
        assert_eq!(plan.len(), 2);
        assert!(plan.iter().any(|m| m.from == pdf && m.to == tmp.path().join("PDFs/doc.pdf")));
        assert!(plan.iter().any(|m| m.from == img && m.to == tmp.path().join("Images/pic.jpg")));

        // Nothing moved, no folders created.
        assert!(pdf.exists());
        assert!(img.exists());
        assert!(!tmp.path().join("PDFs").exists());
    }

    #[test]
    fn plan_avoids_collisions_between_planned_moves() {
        // `report.pdf` would become `report_1.pdf` because of an existing file,
        // which must not clash with the separately planned `report_1.pdf`.
        let tmp = TempDir::new();
        tmp.touch("PDFs/report.pdf", "existing");
        tmp.touch("report.pdf", "a");
        tmp.touch("report_1.pdf", "b");

        let plan = plan_moves(tmp.path()).unwrap();
        let targets: HashSet<_> = plan.iter().map(|m| m.to.clone()).collect();
        assert_eq!(targets.len(), plan.len(), "destinations must be unique: {plan:?}");
    }

    #[test]
    fn execute_moves_files_without_overwriting() {
        let tmp = TempDir::new();
        tmp.touch("PDFs/report.pdf", "original");
        tmp.touch("report.pdf", "incoming");
        tmp.touch("song.mp3", "audio");
        tmp.touch("mystery", "other");

        let plan = plan_moves(tmp.path()).unwrap();
        execute_plan(&plan).unwrap();

        let read = |rel: &str| fs::read_to_string(tmp.path().join(rel)).unwrap();
        assert_eq!(read("PDFs/report.pdf"), "original");
        assert_eq!(read("PDFs/report_1.pdf"), "incoming");
        assert_eq!(read("Audio/song.mp3"), "audio");
        assert_eq!(read("Other/mystery"), "other");
        assert!(!tmp.path().join("report.pdf").exists());
    }

    #[test]
    fn execute_rechecks_destination_created_after_planning() {
        let tmp = TempDir::new();
        tmp.touch("a.pdf", "incoming");
        let plan = plan_moves(tmp.path()).unwrap();

        // A file shows up at the planned destination before execution.
        tmp.touch("PDFs/a.pdf", "late arrival");
        let done = execute_plan(&plan).unwrap();

        assert_eq!(done[0].to, tmp.path().join("PDFs/a_1.pdf"));
        assert_eq!(fs::read_to_string(tmp.path().join("PDFs/a.pdf")).unwrap(), "late arrival");
        assert_eq!(fs::read_to_string(tmp.path().join("PDFs/a_1.pdf")).unwrap(), "incoming");
    }
}

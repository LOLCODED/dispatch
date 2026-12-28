use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use std::env;
use std::io::{BufRead, Read, Write};
use std::num::NonZeroU16;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use vt100::{Color, MouseProtocolEncoding, MouseProtocolMode, Parser, Screen};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const SCROLLBACK_LINES: usize = 1200;
const LINES_PER_NOTCH: usize = 3;
const MOST_LINES: i64 = 300;
const TAIL_LINES: usize = 200;
const DRAIN: Duration = Duration::from_millis(300);
const ECHO: u64 = 0x8;
const CANONICAL: u64 = if cfg!(target_os = "macos") {
    0x100
} else {
    0x2
};

const MOST_COPIED: usize = 400_000;

#[derive(Default)]
struct TerminalReplies {
    answers: Vec<u8>,
    copied: Option<String>,
}

impl vt100::Callbacks for TerminalReplies {
    fn copy_to_clipboard(&mut self, _: &mut Screen, _: &[u8], data: &[u8]) {
        if !data.is_empty() && data.len() <= MOST_COPIED {
            self.copied = String::from_utf8(data.to_vec()).ok();
        }
    }

    fn unhandled_csi(
        &mut self,
        screen: &mut Screen,
        first: Option<u8>,
        _: Option<u8>,
        params: &[&[u16]],
        code: char,
    ) {
        let parameter = params.first().and_then(|group| group.first()).copied();
        match (first, code, parameter) {
            (None, 'c', _) => self.answers.extend_from_slice(b"\x1b[?1;2c"),
            (Some(b'>'), 'c', _) => self.answers.extend_from_slice(b"\x1b[>0;0;0c"),
            (None, 'n', Some(5)) => self.answers.extend_from_slice(b"\x1b[0n"),
            (None | Some(b'?'), 'n', Some(6)) => {
                let (row, col) = screen.cursor_position();
                let prefix = if first.is_some() { "?" } else { "" };
                let _ = write!(self.answers, "\x1b[{prefix}{};{}R", row + 1, col + 1);
            }
            (Some(b'?'), 'u', _) => self.answers.extend_from_slice(b"\x1b[?0u"),
            (None, 't', Some(18)) => {
                let (rows, cols) = screen.size();
                let _ = write!(self.answers, "\x1b[8;{rows};{cols}t");
            }
            _ => {}
        }
    }
}

struct Terminal {
    master: Box<dyn MasterPty + Send>,
    parser: Parser<TerminalReplies>,
    revision: u64,
}

impl Terminal {
    fn resize(&mut self, rows: NonZeroU16, cols: NonZeroU16) -> Result<()> {
        if self.parser.screen().size() != (rows, cols) {
            self.master
                .resize(pty_size(rows, cols))
                .map_err(|error| error.to_string())?;
            self.parser.set_size(rows, cols);
            self.revision += 1;
        }
        Ok(())
    }
}

fn pty_size(rows: NonZeroU16, cols: NonZeroU16) -> PtySize {
    PtySize {
        rows: rows.get(),
        cols: cols.get(),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn dimension(value: u16, limit: u16) -> NonZeroU16 {
    NonZeroU16::new(value.clamp(1, limit)).expect("clamped to a nonzero size")
}

fn color(value: Color) -> Option<String> {
    match value {
        Color::Default => None,
        Color::Rgb(r, g, b) => Some(format!("rgb({r},{g},{b})")),
        Color::Idx(i) if i < 16 => Some(
            [
                "#202420", "#ee776b", "#a1db89", "#ebc773", "#80baff", "#d4a0fb", "#80d9dd",
                "#d9dfdc", "#737e75", "#ff9485", "#baf6a1", "#ffe499", "#abd2ff", "#e9b9ff",
                "#a5f1f5", "#fff",
            ][i as usize]
                .into(),
        ),
        Color::Idx(i) if i >= 232 => {
            let n = 8 + 10 * (i - 232);
            Some(format!("rgb({n},{n},{n})"))
        }
        Color::Idx(i) => {
            let c = |v: u8| [0, 95, 135, 175, 215, 255][v as usize % 6];
            let n = i - 16;
            Some(format!("rgb({},{},{})", c(n / 36), c(n / 6), c(n)))
        }
    }
}

// Group adjacent cells so the webview receives plain text and style data.
// No terminal escape sequence becomes HTML.
fn spans(screen: &Screen) -> Vec<serde_json::Value> {
    let (rows, cols) = screen.size();
    let mut output = Vec::new();
    for y in 0..rows.get() {
        let mut start = 0;
        while start < cols.get() {
            let cell = screen.cell(y, start).unwrap();
            let style = |c: &vt100::Cell| {
                (
                    c.fgcolor(),
                    c.bgcolor(),
                    c.bold(),
                    c.underline(),
                    c.dim(),
                    c.inverse(),
                    c.italic(),
                )
            };
            let mut end = start;
            let mut text = String::new();
            while let Some(c) = screen.cell(y, end) {
                if style(c) != style(cell) {
                    break;
                }
                if !c.is_wide_continuation() {
                    if c.has_contents() {
                        text.push_str(c.contents())
                    } else {
                        text.push(' ')
                    }
                }
                end += 1;
                if end == cols.get() {
                    break;
                }
            }
            let (fg, bg, bold, underline, dim, inverse, italic) = style(cell);
            if !text.trim().is_empty() || bg != Color::Default || inverse || underline {
                output.push(serde_json::json!([
                    y,
                    start,
                    text,
                    color(fg),
                    color(bg),
                    bold,
                    underline,
                    dim,
                    inverse,
                    italic
                ]));
            }
            start = end;
        }
    }
    output
}

// A program that reads a whole line without echoing it is asking for a password. Line editors turn both off.
fn hides_input(local: u64) -> bool {
    local & CANONICAL != 0 && local & ECHO == 0
}

#[cfg(unix)]
fn asks_secret(master: &dyn MasterPty) -> bool {
    master
        .get_termios()
        .is_some_and(|modes| hides_input(modes.local_flags.bits() as u64))
}

#[cfg(not(unix))]
fn asks_secret(_: &dyn MasterPty) -> bool {
    false
}

// The last lines as plain text, including what already scrolled away.
fn tail(screen: &mut Screen, limit: usize) -> String {
    let (rows, cols) = screen.size();
    let shown = screen.scrollback();
    screen.set_scrollback(usize::MAX);
    let mut offset = screen.scrollback();
    let mut lines: Vec<String> = Vec::new();
    let mut joins = false;
    loop {
        screen.set_scrollback(offset);
        let page = if offset == 0 {
            usize::from(rows.get())
        } else {
            offset.min(usize::from(rows.get()))
        };
        for (index, text) in screen.rows(0, cols.get()).take(page).enumerate() {
            match lines.last_mut() {
                Some(line) if joins => line.push_str(&text),
                _ => lines.push(text),
            }
            joins = screen.row_wrapped(index as u16);
        }
        if offset == 0 {
            break;
        }
        offset -= page;
    }
    screen.set_scrollback(shown);
    while lines.last().is_some_and(|line| line.trim().is_empty()) {
        lines.pop();
    }
    lines
        .split_off(lines.len().saturating_sub(limit))
        .join("\n")
}

const MOTION: u8 = 32;
const NO_BUTTON: u8 = 3;

fn mouse_report(screen: &Screen, code: u8, released: bool, row: u16, col: u16) -> Vec<u8> {
    if screen.mouse_protocol_encoding() == MouseProtocolEncoding::Sgr {
        let end = if released { 'm' } else { 'M' };
        return format!("\x1b[<{code};{};{}{end}", col + 1, row + 1).into_bytes();
    }
    let place = |value: u16| (value + 33).min(255) as u8;
    let code = if released { code | NO_BUTTON } else { code };
    vec![0x1b, b'[', b'M', code + 32, place(col), place(row)]
}

fn mouse_name(mode: MouseProtocolMode) -> &'static str {
    match mode {
        MouseProtocolMode::None => "none",
        MouseProtocolMode::Press => "press",
        MouseProtocolMode::PressRelease => "click",
        MouseProtocolMode::ButtonMotion => "drag",
        MouseProtocolMode::AnyMotion => "move",
    }
}

// A click or a drag, for a program that asked for this kind of report.
fn mouse_input(screen: &Screen, cmd: &serde_json::Value) -> Option<Vec<u8>> {
    let mode = screen.mouse_protocol_mode();
    let button = cmd["button"].as_u64().map(|button| button.min(2) as u8);
    let action = cmd["mouse"].as_str()?;
    let wanted = match action {
        "down" => mode != MouseProtocolMode::None,
        "up" => !matches!(mode, MouseProtocolMode::None | MouseProtocolMode::Press),
        "move" if button.is_some() => {
            matches!(
                mode,
                MouseProtocolMode::ButtonMotion | MouseProtocolMode::AnyMotion
            )
        }
        "move" => mode == MouseProtocolMode::AnyMotion,
        _ => false,
    };
    let held = |key: &str, bit: u8| if cmd[key] == true { bit } else { 0 };
    let motion = if action == "move" { MOTION } else { 0 };
    let code =
        button.unwrap_or(NO_BUTTON) + motion + held("shift", 4) + held("alt", 8) + held("ctrl", 16);
    let (row, col) = (cell(&cmd["row"]), cell(&cmd["col"]));
    wanted.then(|| mouse_report(screen, code, action == "up", row, col))
}

// A program that follows the mouse scrolls itself. Another full-screen one gets arrow keys, as in other terminals.
// Nothing means the terminal scrolls its own lines.
fn wheel_input(screen: &Screen, lines: i64, row: u16, col: u16) -> Option<Vec<u8>> {
    let (up, count) = (lines < 0, lines.unsigned_abs() as usize);
    if screen.mouse_protocol_mode() != MouseProtocolMode::None {
        let report = mouse_report(screen, if up { 64 } else { 65 }, false, row, col);
        return Some(report.repeat(count.div_ceil(LINES_PER_NOTCH)));
    }
    let key: &[u8] = match (screen.application_cursor(), up) {
        (true, true) => b"\x1bOA",
        (true, false) => b"\x1bOB",
        (false, true) => b"\x1b[A",
        (false, false) => b"\x1b[B",
    };
    screen.alternate_screen().then(|| key.repeat(count))
}

fn cell(value: &serde_json::Value) -> u16 {
    value.as_u64().unwrap_or(0).min(500) as u16
}

impl Terminal {
    fn show(&mut self, offset: usize) {
        self.parser.screen_mut().set_scrollback(offset);
        self.revision += 1;
    }

    fn wheel(&mut self, cmd: &serde_json::Value) -> Option<Vec<u8>> {
        let lines = cmd["wheel"].as_i64()?.clamp(-MOST_LINES, MOST_LINES);
        let screen = self.parser.screen();
        let input = wheel_input(screen, lines, cell(&cmd["row"]), cell(&cmd["col"]));
        if input.is_none() {
            let offset = screen.scrollback() as i64 - lines;
            self.show(offset.max(0) as usize);
        }
        input
    }
}

fn run() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let rows = dimension(
        args.next()
            .ok_or("missing rows")?
            .to_string_lossy()
            .parse()?,
        250,
    );
    let cols = dimension(
        args.next()
            .ok_or("missing columns")?
            .to_string_lossy()
            .parse()?,
        500,
    );
    let program = args.next().ok_or("missing program")?;

    let pair = native_pty_system()
        .openpty(pty_size(rows, cols))
        .map_err(|error| error.to_string())?;
    let mut command = CommandBuilder::new(program);
    command.cwd(env::current_dir()?);
    command.args(args);
    command.env("TERM", "xterm-256color");
    command.env("TERM_PROGRAM", "Dispatch");
    command.env("COLORTERM", "truecolor");
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|error| error.to_string())?;
    drop(pair.slave);
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| error.to_string())?;
    let writer = Arc::new(Mutex::new(
        pair.master
            .take_writer()
            .map_err(|error| error.to_string())?,
    ));
    let terminal = Arc::new(Mutex::new(Terminal {
        master: pair.master,
        parser: Parser::new_with_callbacks(
            rows,
            cols,
            SCROLLBACK_LINES,
            TerminalReplies::default(),
        ),
        revision: 0,
    }));

    let (notify, updates) = std::sync::mpsc::sync_channel(1);
    let reader_notify = notify.clone();
    let reading_terminal = Arc::clone(&terminal);
    let reply_writer = Arc::clone(&writer);
    let (reading, drained) = std::sync::mpsc::channel::<()>();
    thread::spawn(move || {
        let mut bytes = [0; 16_384];
        while let Ok(length) = reader.read(&mut bytes) {
            if length == 0 {
                break;
            }
            let replies = {
                let mut terminal = reading_terminal.lock().expect("terminal lock");
                terminal.parser.process(&bytes[..length]);
                terminal.revision += 1;
                std::mem::take(&mut terminal.parser.callbacks_mut().answers)
            };
            let _ = reader_notify.try_send(());
            if !replies.is_empty()
                && reply_writer
                    .lock()
                    .expect("writer lock")
                    .write_all(&replies)
                    .is_err()
            {
                break;
            }
        }
        drop(reading);
        let _ = reader_notify.try_send(());
    });

    let reading_screen = Arc::clone(&terminal);
    // stdin belongs to the service, never to a particular window.
    thread::spawn(move || {
        for line in std::io::stdin()
            .lock()
            .lines()
            .map_while(std::result::Result::ok)
        {
            let Ok(cmd) = serde_json::from_str::<serde_json::Value>(&line) else {
                continue;
            };
            if let Some(text) = cmd["input"].as_str() {
                if writer.lock().unwrap().write_all(text.as_bytes()).is_err() {
                    break;
                }
                let mut t = terminal.lock().unwrap();
                if t.parser.screen().scrollback() > 0 {
                    t.show(0);
                    let _ = notify.try_send(());
                }
            } else if cmd["mouse"].is_string() {
                let input = mouse_input(terminal.lock().unwrap().parser.screen(), &cmd);
                if let Some(input) = input {
                    if writer.lock().unwrap().write_all(&input).is_err() {
                        break;
                    }
                }
            } else if cmd["wheel"].is_i64() {
                let input = terminal.lock().unwrap().wheel(&cmd);
                if let Some(input) = input {
                    if writer.lock().unwrap().write_all(&input).is_err() {
                        break;
                    }
                }
                let _ = notify.try_send(());
            } else {
                let mut t = terminal.lock().unwrap();
                if let (Some(r), Some(c)) = (cmd["rows"].as_u64(), cmd["cols"].as_u64()) {
                    if t.resize(dimension(r as u16, 150), dimension(c as u16, 300))
                        .is_err()
                    {
                        break;
                    }
                }
                if let Some(offset) = cmd["scroll"].as_u64() {
                    t.show(offset as usize);
                }
                let _ = notify.try_send(());
            }
        }
        // The owning service exited. Close the PTY even if no window is attached.
        std::process::exit(0);
    });
    let mut previous = None;
    let mut copies = 0;
    loop {
        let exited = child.try_wait()?;
        if exited.is_some() {
            let _ = drained.recv_timeout(DRAIN);
        }
        let mut t = reading_screen.lock().unwrap();
        let secret = exited.is_none() && asks_secret(t.master.as_ref());
        let state = Some((t.revision, secret));
        if previous != state || exited.is_some() {
            previous = state;
            let ending = exited
                .as_ref()
                .map(|_| tail(t.parser.screen_mut(), TAIL_LINES));
            let copy = t.parser.callbacks_mut().copied.take().map(|data| {
                copies += 1;
                serde_json::json!({"id": copies, "data": data})
            });
            let screen = t.parser.screen();
            let (rows, cols) = screen.size();
            let spans = spans(screen);
            let frame = serde_json::json!({"spans":spans,"cursor":screen.cursor_position(),"hidden":screen.hide_cursor()||screen.scrollback()>0,"scroll":screen.scrollback(),"paste":screen.bracketed_paste(),"application":screen.application_cursor(),"alternate":screen.alternate_screen(),"mouse":mouse_name(screen.mouse_protocol_mode()),"copy":copy,"rows":rows.get(),"cols":cols.get(),"secret":secret,"tail":ending});
            drop(t);
            println!("{frame}");
        } else {
            drop(t);
        }
        if let Some(status) = exited {
            std::process::exit(status.exit_code() as i32);
        }
        // Coalesce bursts without constantly polling detached sessions.
        if updates.recv_timeout(Duration::from_secs(2)).is_ok() {
            thread::sleep(Duration::from_millis(16));
        }
    }
}

fn main() {
    if let Err(error) = run() {
        eprintln!("Terminal: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn after(output: &str) -> Parser {
        let mut parser = Parser::new(dimension(10, 250), dimension(40, 500), 100);
        parser.process(output.as_bytes());
        parser
    }

    #[test]
    fn a_program_that_follows_the_mouse_gets_the_wheel() {
        let sgr = after("\x1b[?1049h\x1b[?1003h\x1b[?1006h");
        let up = wheel_input(sgr.screen(), -4, 2, 5).unwrap();
        assert_eq!(up, b"\x1b[<64;6;3M\x1b[<64;6;3M");
        assert_eq!(
            wheel_input(sgr.screen(), 1, 0, 0).unwrap(),
            b"\x1b[<65;1;1M"
        );
        let old = after("\x1b[?1000h");
        assert_eq!(
            wheel_input(old.screen(), 1, 0, 300).unwrap(),
            b"\x1b[Ma\xff!"
        );
    }

    #[test]
    fn clicks_and_drags_go_only_to_a_program_that_asked_for_them() {
        let click = |screen: &Screen, data| mouse_input(screen, &data);
        let down = serde_json::json!({"mouse":"down","button":0,"row":2,"col":5});
        let up = serde_json::json!({"mouse":"up","button":0,"row":2,"col":5});
        let drag = serde_json::json!({"mouse":"move","button":0,"row":2,"col":6,"ctrl":true});
        let hover = serde_json::json!({"mouse":"move","row":2,"col":6});
        let full = after("\x1b[?1003h\x1b[?1006h");
        assert_eq!(click(full.screen(), down.clone()).unwrap(), b"\x1b[<0;6;3M");
        assert_eq!(click(full.screen(), up.clone()).unwrap(), b"\x1b[<0;6;3m");
        assert_eq!(
            click(full.screen(), drag.clone()).unwrap(),
            b"\x1b[<48;7;3M"
        );
        assert_eq!(
            click(full.screen(), hover.clone()).unwrap(),
            b"\x1b[<35;7;3M"
        );
        let old = after("\x1b[?1000h");
        assert_eq!(click(old.screen(), up).unwrap(), b"\x1b[M#&#");
        assert!(click(old.screen(), drag).is_none());
        assert!(click(after("\x1b[?1002h").screen(), hover).is_none());
        assert!(click(after("one").screen(), down).is_none());
    }

    #[test]
    fn a_program_can_copy_but_never_too_much() {
        let mut parser = Parser::new_with_callbacks(
            dimension(10, 250),
            dimension(40, 500),
            100,
            TerminalReplies::default(),
        );
        parser.process(b"\x1b]52;c;aGVsbG8=\x07");
        assert_eq!(
            parser.callbacks_mut().copied.take().as_deref(),
            Some("aGVsbG8=")
        );
        parser.process(format!("\x1b]52;c;{}\x07", "a".repeat(MOST_COPIED + 1)).as_bytes());
        assert!(parser.callbacks_mut().copied.is_none());
    }

    #[test]
    fn another_full_screen_program_gets_arrow_keys() {
        let plain = after("\x1b[?1049h");
        assert_eq!(
            wheel_input(plain.screen(), -2, 0, 0).unwrap(),
            b"\x1b[A\x1b[A"
        );
        let application = after("\x1b[?1049h\x1b[?1h");
        assert_eq!(
            wheel_input(application.screen(), 1, 0, 0).unwrap(),
            b"\x1bOB"
        );
    }

    #[test]
    fn a_password_is_a_hidden_line_and_a_line_editor_is_not() {
        assert!(hides_input(CANONICAL));
        assert!(!hides_input(CANONICAL | ECHO));
        assert!(!hides_input(0));
    }

    #[test]
    fn the_tail_holds_what_scrolled_away_and_joins_wrapped_lines() {
        let mut parser = Parser::new(dimension(3, 250), dimension(5, 500), 100);
        parser.process(b"one\r\ntwo\r\nthree-four\r\nfive\r\nsix\r\n");
        assert_eq!(
            tail(parser.screen_mut(), 10),
            "one\ntwo\nthree-four\nfive\nsix"
        );
        assert_eq!(tail(parser.screen_mut(), 2), "five\nsix");
        assert_eq!(parser.screen().scrollback(), 0);
    }

    #[test]
    fn a_shell_scrolls_its_own_lines() {
        assert!(wheel_input(after("one\r\ntwo").screen(), -3, 0, 0).is_none());
        let left = after("\x1b[?1049h\x1b[?1000h\x1b[?1000l\x1b[?1049l");
        assert!(wheel_input(left.screen(), -3, 0, 0).is_none());
    }
}

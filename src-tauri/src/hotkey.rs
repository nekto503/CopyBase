// Global hotkey registration (Windows) — like Win+V opens the clipboard
// history, CopyBase can show its window from anywhere via a hotkey chosen
// in Settings. Implemented with direct user32 FFI (same style as
// win_clipboard.rs) — no extra crates, no alpha plugins.
//
// Design:
//   - A dedicated thread owns a hidden message-only window and registers the
//     hotkey with RegisterHotKey(hwnd=MSG_ONLY, ...), so WM_HOTKEY is
//     delivered to that window's wndproc.
//   - On WM_HOTKEY the thread emits "show-main" on the app handle; the main
//     thread shows/focuses the window.
//   - The combination is stored in settings ('hotkey_show', default
//     "Ctrl+Shift+B"). Re-registration is cheap: unregister + register.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

const WM_HOTKEY: u32 = 0x0312;
const HOTKEY_ID: i32 = 0xB001;

// Modifiers (Windows virtual-key modifiers).
const MOD_ALT: u32 = 0x0001;
const MOD_CONTROL: u32 = 0x0002;
const MOD_SHIFT: u32 = 0x0004;
const MOD_WIN: u32 = 0x0008;
const MOD_NOREPEAT: u32 = 0x4000;

// Virtual key codes.
const VK_A: u16 = 0x41;
const VK_Z: u16 = 0x5A;
const VK_0: u16 = 0x30;
const VK_9: u16 = 0x39;
const VK_SPACE: u16 = 0x20;
const VK_TAB: u16 = 0x09;
const VK_RETURN: u16 = 0x0D;
const VK_ESCAPE: u16 = 0x1B;
const VK_BACK: u16 = 0x08;
const VK_DELETE: u16 = 0x2E;
const VK_INSERT: u16 = 0x2D;
const VK_HOME: u16 = 0x24;
const VK_END: u16 = 0x23;
const VK_PRIOR: u16 = 0x21;
const VK_NEXT: u16 = 0x22;
const VK_LEFT: u16 = 0x25;
const VK_RIGHT: u16 = 0x27;
const VK_UP: u16 = 0x26;
const VK_DOWN: u16 = 0x28;
const VK_F1: u16 = 0x70;
const VK_F12: u16 = 0x7B;
const VK_OEM_1: u16 = 0xBA; // ; :
const VK_OEM_PLUS: u16 = 0xBB; // = +
const VK_OEM_COMMA: u16 = 0xBC;
const VK_OEM_MINUS: u16 = 0xBD; // - _
const VK_OEM_PERIOD: u16 = 0xBE;
const VK_OEM_2: u16 = 0xBF; // / ?
const VK_OEM_3: u16 = 0xC0; // ` ~
const VK_LBRACKET: u16 = 0xDB;
const VK_BACKSLASH: u16 = 0xDC;
const VK_RBRACKET: u16 = 0xDD;
const VK_QUOTE: u16 = 0xDE;

#[link(name = "user32")]
extern "system" {
    fn RegisterHotKey(hWnd: isize, id: i32, fsModifiers: u32, vk: u32) -> i32;
    fn UnregisterHotKey(hWnd: isize, id: i32) -> i32;
    fn CreateWindowExW(
        dwExStyle: u32,
        lpClassName: *const u16,
        lpWindowName: *const u16,
        dwStyle: u32,
        x: i32, y: i32, nWidth: i32, nHeight: i32,
        hWndParent: isize, hMenu: isize, hInstance: isize, lpParam: isize,
    ) -> isize;
    fn DefWindowProcW(hWnd: isize, msg: u32, wParam: usize, lParam: isize) -> isize;
    fn RegisterClassW(lpWndClass: *const WndClassW) -> u16;
    fn GetModuleHandleW(lpModuleName: *const u16) -> isize;
    fn GetMessageW(lpMsg: *mut Msg, hWnd: isize, wMsgFilterMin: u32, wMsgFilterMax: u32) -> i32;
    fn TranslateMessage(lpMsg: *const Msg) -> i32;
    fn DispatchMessageW(lpMsg: *const Msg) -> isize;
}

const HWND_MESSAGE: isize = -3;
const WM_DESTROY: u32 = 0x0002;

#[repr(C)]
#[derive(Clone, Copy)]
struct Msg {
    hwnd: isize,
    message: u32,
    wparam: usize,
    lparam: isize,
    time: u32,
    pt_x: i32,
    pt_y: i32,
}

#[repr(C)]
struct WndClassW {
    style: u32,
    lpfnWndProc: unsafe extern "system" fn(isize, u32, usize, isize) -> isize,
    cbClsExtra: i32,
    cbWndExtra: i32,
    hInstance: isize,
    hIcon: isize,
    hCursor: isize,
    hbrBackground: isize,
    lpszMenuName: *const u16,
    lpszClassName: *const u16,
}

/// Version counter bumped on every re-register; the hotkey thread compares it
/// each tick and re-registers when it changed (avoids channels that are not
/// Sync and keeps the design simple).
static VERSION: AtomicU64 = AtomicU64::new(0);
static STATE: OnceLock<HotkeyState> = OnceLock::new();

/// Current combo + the app handle used to emit "show-main".
struct HotkeyState {
    combo: Mutex<Option<(u32, u16)>>,
    app: AppHandle,
}

/// The message-only window procedure: WM_HOTKEY → emit "show-main".
unsafe extern "system" fn hotkey_wndproc(hwnd: isize, msg: u32, _wp: usize, _lp: isize) -> isize {
    if msg == WM_HOTKEY {
        if let Some(state) = STATE.get() {
            let _ = state.app.emit("show-main", ());
        }
        return 0;
    }
    if msg == WM_DESTROY {
        return 0;
    }
    DefWindowProcW(hwnd, msg, _wp, _lp)
}

/// Parse a friendly combination like "Ctrl+Shift+B", "Alt+Space", "Win+V".
/// Returns (modifiers, vk) ready for RegisterHotKey.
pub fn parse_combo(spec: &str) -> Option<(u32, u16)> {
    let mut mods = 0u32;
    let mut key: Option<u16> = None;
    let parts: Vec<String> = spec.split('+').map(|p| p.trim().to_lowercase()).collect();
    for part in &parts {
        if part.is_empty() {
            continue;
        }
        match part.as_str() {
            "ctrl" | "control" => mods |= MOD_CONTROL,
            "alt" => mods |= MOD_ALT,
            "shift" => mods |= MOD_SHIFT,
            "win" | "cmd" | "super" | "windows" => mods |= MOD_WIN,
            _ => {
                let vk = match part.as_str() {
                    "space" => VK_SPACE,
                    "tab" => VK_TAB,
                    "enter" | "return" => VK_RETURN,
                    "esc" | "escape" => VK_ESCAPE,
                    "backspace" | "back" => VK_BACK,
                    "delete" | "del" => VK_DELETE,
                    "insert" | "ins" => VK_INSERT,
                    "home" => VK_HOME,
                    "end" => VK_END,
                    "pgup" | "pageup" => VK_PRIOR,
                    "pgdn" | "pagedown" => VK_NEXT,
                    "left" => VK_LEFT,
                    "right" => VK_RIGHT,
                    "up" => VK_UP,
                    "down" => VK_DOWN,
                    "," => VK_OEM_COMMA,
                    "." => VK_OEM_PERIOD,
                    ";" => VK_OEM_1,
                    "'" => VK_QUOTE,
                    "[" => VK_LBRACKET,
                    "]" => VK_RBRACKET,
                    "\\" => VK_BACKSLASH,
                    "-" => VK_OEM_MINUS,
                    "=" | "+" => VK_OEM_PLUS,
                    "/" => VK_OEM_2,
                    "`" => VK_OEM_3,
                    _ => {
                        // F1..F12
                        let lower = part.to_ascii_lowercase();
                        if lower.starts_with('f') && lower.len() >= 2 && lower.len() <= 3 {
                            let n: u16 = lower[1..].parse().ok()?;
                            if (1..=12).contains(&n) {
                                VK_F1 + (n - 1)
                            } else {
                                return None;
                            }
                        } else {
                            let ch = part.chars().next()?;
                            if ch.is_ascii_alphabetic() {
                                let upper = ch.to_ascii_uppercase();
                                if ('A'..='Z').contains(&upper) {
                                    VK_A + (upper as u16 - 'A' as u16)
                                } else {
                                    return None;
                                }
                            } else if ch.is_ascii_digit() {
                                VK_0 + (ch as u16 - '0' as u16)
                            } else {
                                return None;
                            }
                        }
                    }
                };
                if key.is_some() {
                    return None; // only one non-modifier key allowed
                }
                key = Some(vk);
            }
        }
    }
    let key = key?;
    if mods == 0 {
        return None; // at least one modifier required
    }
    Some((mods | MOD_NOREPEAT, key))
}

fn wstr(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe fn create_hotkey_window() -> isize {
    let class = wstr("CopyBaseHotkeyWnd");
    let wc = WndClassW {
        style: 0,
        lpfnWndProc: hotkey_wndproc,
        cbClsExtra: 0,
        cbWndExtra: 0,
        hInstance: GetModuleHandleW(std::ptr::null()),
        hIcon: 0,
        hCursor: 0,
        hbrBackground: 0,
        lpszMenuName: std::ptr::null(),
        lpszClassName: class.as_ptr(),
    };
    let _ = RegisterClassW(&wc);
    CreateWindowExW(
        0,
        class.as_ptr(),
        std::ptr::null(),
        0,
        0, 0, 0, 0,
        HWND_MESSAGE,
        0,
        GetModuleHandleW(std::ptr::null()),
        0,
    )
}

/// Start the hotkey thread. Registers `combo` (already parsed) immediately.
pub fn start(app: AppHandle, combo: Option<String>) {
    let _ = STATE.set(HotkeyState {
        combo: Mutex::new(combo.and_then(|s| parse_combo(&s))),
        app,
    });
    std::thread::spawn(|| {
        let hwnd = unsafe { create_hotkey_window() };
        let mut registered = false;
        let mut seen_version = 0u64;
        if hwnd != 0 {
            let cur = STATE.get().and_then(|s| *s.combo.lock().ok()?);
            if let Some((mods, vk)) = cur {
                registered = unsafe { RegisterHotKey(hwnd, HOTKEY_ID, mods, vk as u32) } != 0;
            }
        }
        seen_version = VERSION.load(Ordering::SeqCst);
        let mut msg = Msg {
            hwnd: 0,
            message: 0,
            wparam: 0,
            lparam: 0,
            time: 0,
            pt_x: 0,
            pt_y: 0,
        };
        loop {
            // Re-register when the combo changed in settings.
            let version = VERSION.load(Ordering::SeqCst);
            if version != seen_version {
                seen_version = version;
                if hwnd != 0 {
                    if registered {
                        unsafe { UnregisterHotKey(hwnd, HOTKEY_ID) };
                    }
                    let cur = STATE.get().and_then(|s| *s.combo.lock().ok()?);
                    registered = false;
                    if let Some((mods, vk)) = cur {
                        registered =
                            unsafe { RegisterHotKey(hwnd, HOTKEY_ID, mods, vk as u32) } != 0;
                    }
                }
            }
            if hwnd != 0 {
                unsafe {
                    while GetMessageW(&mut msg, hwnd, 0, 0) > 0 {
                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
    });
}

/// Re-register the hotkey after a settings change (called from set_hotkey).
pub fn reregister(combo: Option<String>) {
    let parsed = combo.and_then(|s| parse_combo(&s));
    if let Some(state) = STATE.get() {
        if let Ok(mut g) = state.combo.lock() {
            *g = parsed;
        }
    }
    VERSION.fetch_add(1, Ordering::SeqCst);
}

/// Human-friendly label for the currently set combination.
pub fn format_combo(mods: u32, vk: u16) -> String {
    let mut parts = Vec::new();
    if mods & MOD_WIN != 0 {
        parts.push("Win".into());
    }
    if mods & MOD_CONTROL != 0 {
        parts.push("Ctrl".into());
    }
    if mods & MOD_ALT != 0 {
        parts.push("Alt".into());
    }
    if mods & MOD_SHIFT != 0 {
        parts.push("Shift".into());
    }
    let key: String = match vk {
        VK_SPACE => "Space".into(),
        VK_TAB => "Tab".into(),
        VK_RETURN => "Enter".into(),
        VK_ESCAPE => "Esc".into(),
        VK_BACK => "Backspace".into(),
        VK_DELETE => "Delete".into(),
        VK_INSERT => "Insert".into(),
        VK_HOME => "Home".into(),
        VK_END => "End".into(),
        VK_PRIOR => "PageUp".into(),
        VK_NEXT => "PageDown".into(),
        VK_LEFT => "←".into(),
        VK_RIGHT => "→".into(),
        VK_UP => "↑".into(),
        VK_DOWN => "↓".into(),
        VK_OEM_COMMA => ",".into(),
        VK_OEM_PERIOD => ".".into(),
        VK_OEM_1 => ";".into(),
        VK_QUOTE => "'".into(),
        VK_LBRACKET => "[".into(),
        VK_RBRACKET => "]".into(),
        VK_BACKSLASH => "\\".into(),
        VK_OEM_MINUS => "-".into(),
        VK_OEM_PLUS => "=".into(),
        VK_OEM_2 => "/".into(),
        VK_OEM_3 => "`".into(),
        _ if (VK_A..=VK_Z).contains(&vk) => (((vk - VK_A) as u8 + b'A') as char).to_string(),
        _ if (VK_0..=VK_9).contains(&vk) => (((vk - VK_0) as u8 + b'0') as char).to_string(),
        _ if (VK_F1..=VK_F12).contains(&vk) => format!("F{}", vk - VK_F1 + 1),
        _ => format!("VK({vk})"),
    };
    parts.push(key);
    parts.join("+")
}

/// Validate a spec without starting anything (used by Settings UI preview).
pub fn validate(spec: &str) -> Option<String> {
    parse_combo(spec).map(|(m, v)| format_combo(m, v))
}
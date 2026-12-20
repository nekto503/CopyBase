use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::sync::OnceLock;

#[link(name = "user32")]
extern "system" {
    fn GetForegroundWindow() -> isize;
    fn GetWindowThreadProcessId(hWnd: isize, lpdwProcessId: *mut u32) -> u32;
}

#[link(name = "kernel32")]
extern "system" {
    fn OpenProcess(dwDesiredAccess: u32, bInheritHandle: i32, dwProcessId: u32) -> isize;
    fn CloseHandle(hObject: isize) -> i32;
    fn QueryFullProcessImageNameW(
        hProcess: isize,
        dwFlags: u32,
        lpExeName: *mut u16,
        lpdwSize: *mut u32,
    ) -> i32;
}

const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

/// Path of the foreground process executable (for exclusions).
pub fn foreground_exe() -> Option<String> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd == 0 {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 {
            return None;
        }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process == 0 {
            return None;
        }
        let mut buffer = [0u16; 1024];
        let mut size = 1024u32;
        let ok = QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut size);
        CloseHandle(process);
        if ok != 0 {
            Some(String::from_utf16_lossy(&buffer[..size as usize]))
        } else {
            None
        }
    }
}

// ---- text on clipboard ----

// ---- clipboard change listener (event-driven, zero polling) ----
//
// The old design polled GetClipboardSequenceNumber() every 350 ms forever —
// ~2860 pointless syscalls per hour while idle, plus a wake-up that kept the
// CPU from sleeping. Windows has an actual event for this: AddClipboard-
// FormatListener. The monitor thread now blocks in GetMessageW() and is woken
// by the OS only when the clipboard actually changes, exactly like the
// built-in Windows clipboard history.

const WM_CLIPBOARDUPDATE: u32 = 0x031D;

#[link(name = "user32")]
extern "system" {
    fn AddClipboardFormatListener(hWnd: isize) -> i32;
    fn RemoveClipboardFormatListener(hWnd: isize) -> i32;
    fn GetMessageW(lpMsg: *mut Msg, hWnd: isize, wMsgFilterMin: u32, wMsgFilterMax: u32) -> i32;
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

static CLIP_LISTENER: OnceLock<std::sync::mpsc::SyncSender<()>> = OnceLock::new();

/// Hidden message-only window; AddClipboardFormatListener targets it.
/// WM_CLIPBOARDUPDATE arrives via GetMessageW exactly when the clipboard
/// content changes — no timer, no idle CPU, no polling.
unsafe extern "system" fn clipboard_wndproc(hwnd: isize, msg: u32, _wp: usize, _lp: isize) -> isize {
    if msg == WM_CLIPBOARDUPDATE {
        if let Some(tx) = CLIP_LISTENER.get() {
            // try_send, NOT send: a wndproc must never block — if the
            // consumer is still busy, this change is coalesced away (the
            // monitor re-reads the clipboard anyway).
            let _ = tx.try_send(());
        }
    }
    DefWindowProcW(hwnd, msg, _wp, _lp)
}

/// Spawn the OS-driven clipboard listener. Returns a receiver that yields
/// one () per real clipboard change (the consumer paces itself; a full
/// channel means the consumer is still handling the previous change — the
/// next one is coalesced, since the monitor always reads the LATEST
/// clipboard content anyway).
pub fn spawn_clipboard_listener() -> std::sync::mpsc::Receiver<()> {
    const CLASS: &[u16] = &[
        b'B' as u16, b'u' as u16, b'f' as u16, b'e' as u16, b'r' as u16, b'C' as u16, b'l' as u16, b'i' as u16, b'p' as u16, 0,
    ];
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let _ = CLIP_LISTENER.set(tx); // set once at startup; a second call is a bug we ignore
    std::thread::spawn(move || unsafe {
        let hinstance = GetModuleHandleW(std::ptr::null());
        let wc = WndClassW {
            style: 0,
            lpfnWndProc: clipboard_wndproc,
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: hinstance,
            hIcon: 0,
            hCursor: 0,
            hbrBackground: 0,
            lpszMenuName: std::ptr::null(),
            lpszClassName: CLASS.as_ptr(),
        };
        if RegisterClassW(&wc) == 0 {
            return;
        }
        let hwnd = CreateWindowExW(
            0,
            CLASS.as_ptr(),
            std::ptr::null(),
            0, // not visible — message-only by parent = HWND_MESSAGE
            0, 0, 0, 0,
            -3 /* HWND_MESSAGE */, 0, hinstance, 0,
        );
        if hwnd == 0 {
            return;
        }
        if AddClipboardFormatListener(hwnd) == 0 {
            return;
        }
        let mut msg: Msg = std::mem::zeroed();
        // GetMessageW returns 0 on WM_QUIT, -1 on error; otherwise it blocks
        // — the thread sleeps until the clipboard really changes. Instead of
        // TranslateMessage/DispatchMessage we call our trivial wndproc
        // directly: it only forwards WM_CLIPBOARDUPDATE into the channel.
        loop {
            let r = GetMessageW(&mut msg, 0, 0, 0);
            if r <= 0 {
                break;
            }
            clipboard_wndproc(msg.hwnd, msg.message, msg.wparam, msg.lparam);
        }
        RemoveClipboardFormatListener(hwnd);
    });
    rx
}

const CF_UNICODETEXT: u32 = 13;
const CF_TEXT: u32 = 1;
const CF_DIB: u32 = 8;
const GMEM_MOVEABLE: u32 = 0x0002;

#[link(name = "user32")]
extern "system" {
    fn OpenClipboard(hWndNewOwner: isize) -> i32;
    fn CloseClipboard() -> i32;
    fn IsClipboardFormatAvailable(uFormat: u32) -> i32;
    fn GetClipboardData(uFormat: u32) -> isize;
    fn SetClipboardData(uFormat: u32, hMem: isize) -> isize;
    fn EmptyClipboard() -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn GlobalLock(hMem: isize) -> isize;
    fn GlobalUnlock(hMem: isize) -> i32;
    fn GlobalAlloc(uFlags: u32, dwBytes: usize) -> isize;
    fn GlobalFree(hMem: isize) -> isize;
}

/// Try to open the clipboard for up to ~1 s — other apps (and our own UI)
/// sometimes hold it briefly. Bailing out instantly on contention used to
/// make writes/captures fail and lose real copies; a wider retry window
/// mirrors what Windows' own clipboard history does.
unsafe fn open_clipboard_with_retry() -> bool {
    for _ in 0..50 {
        if OpenClipboard(0) != 0 {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    false
}

/// Read text from the clipboard. Prefers CF_UNICODETEXT (modern UTF-16);
/// falls back to CF_TEXT (ANSI) so copies from legacy apps, Excel cells and
/// dialogs are not lost when the UTF-16 format is missing.
pub fn read_text() -> Option<String> {
    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 && IsClipboardFormatAvailable(CF_TEXT) == 0 {
            return None;
        }
        if !open_clipboard_with_retry() {
            return None;
        }
        let mut result = None;
        if IsClipboardFormatAvailable(CF_UNICODETEXT) != 0 {
            let handle = GetClipboardData(CF_UNICODETEXT);
            if handle != 0 {
                let ptr = GlobalLock(handle) as *const u16;
                if !ptr.is_null() {
                    let mut len = 0usize;
                    let cap = 100_000_000usize; // ~200 MB of UTF-16, sanity limit
                    while len < cap && *ptr.add(len) != 0 {
                        len += 1;
                    }
                    let slice = std::slice::from_raw_parts(ptr, len);
                    result = Some(String::from_utf16_lossy(slice));
                }
                GlobalUnlock(handle);
            }
        }
        if result.is_none() && IsClipboardFormatAvailable(CF_TEXT) != 0 {
            let handle = GetClipboardData(CF_TEXT);
            if handle != 0 {
                let ptr = GlobalLock(handle) as *const u8;
                if !ptr.is_null() {
                    let mut len = 0usize;
                    let cap = 100_000_000usize;
                    while len < cap && *ptr.add(len) != 0 {
                        len += 1;
                    }
                    let slice = std::slice::from_raw_parts(ptr, len);
                    result = Some(String::from_utf8_lossy(slice).into_owned());
                }
                GlobalUnlock(handle);
            }
        }
        CloseClipboard();
        result
    }
}

pub fn write_text(text: &str) -> bool {
    let mut wide: Vec<u16> = OsStr::new(text).encode_wide().collect();
    wide.push(0);
    unsafe {
        if !open_clipboard_with_retry() {
            return false;
        }
        EmptyClipboard();
        let byte_len = wide.len() * 2;
        let handle = GlobalAlloc(GMEM_MOVEABLE, byte_len);
        let mut ok = false;
        if handle != 0 {
            let ptr = GlobalLock(handle) as *mut u16;
            if !ptr.is_null() {
                for (i, c) in wide.iter().enumerate() {
                    *ptr.add(i) = *c;
                }
                GlobalUnlock(handle);
                ok = SetClipboardData(CF_UNICODETEXT, handle) != 0;
            }
            if !ok {
                GlobalFree(handle);
            }
        }
        CloseClipboard();
        ok
    }
}

// ---- images on clipboard ----

#[repr(C)]
#[derive(Clone, Copy)]
struct BitmapInfoHeader {
    bi_size: u32,
    bi_width: i32,
    bi_height: i32,
    bi_planes: u16,
    bi_bit_count: u16,
    bi_compression: u32,
    bi_size_image: u32,
    bi_x_pels_per_meter: i32,
    bi_y_pels_per_meter: i32,
    bi_clr_used: u32,
    bi_clr_important: u32,
}

/// Read an image from the clipboard (CF_DIB) as (width, height, RGBA bytes).
pub fn read_image() -> Option<(u32, u32, Vec<u8>)> {
    unsafe {
        if IsClipboardFormatAvailable(CF_DIB) == 0 {
            return None;
        }
        if !open_clipboard_with_retry() {
            return None;
        }
        let handle = GetClipboardData(CF_DIB);
        let mut result = None;
        if handle != 0 {
            let ptr = GlobalLock(handle) as *const u8;
            if !ptr.is_null() {
                result = parse_dib(ptr);
            }
            GlobalUnlock(handle);
        }
        CloseClipboard();
        result
    }
}

unsafe fn parse_dib(ptr: *const u8) -> Option<(u32, u32, Vec<u8>)> {
    let header = std::ptr::read_unaligned(ptr as *const BitmapInfoHeader);
    if header.bi_size < 40 || header.bi_width <= 0 || header.bi_height == 0 {
        return None;
    }
    let width = header.bi_width as u32;
    let height = header.bi_height.unsigned_abs();
    let bottom_up = header.bi_height > 0;
    if header.bi_compression != 0 {
        return None;
    }
    let bit_count = header.bi_bit_count;
    if bit_count != 24 && bit_count != 32 {
        return None;
    }
    let offset = header.bi_size as usize;
    let bpp = (bit_count / 8) as usize;
    let stride = (width as usize * bpp + 3) & !3;
    let total = stride * height as usize;
    let data = std::slice::from_raw_parts(ptr.add(offset), total);

    let mut rgba = vec![0u8; (width as usize) * (height as usize) * 4];
    for dst_y in 0..height as usize {
        let src_y = if bottom_up {
            height as usize - 1 - dst_y
        } else {
            dst_y
        };
        let src_row = stride * src_y;
        let dst_row = width as usize * 4 * dst_y;
        for x in 0..width as usize {
            let src = src_row + x * bpp;
            let b = data[src];
            let g = data[src + 1];
            let r = data[src + 2];
            let a = if bpp == 4 { data[src + 3] } else { 255u8 };
            let dst = dst_row + x * 4;
            rgba[dst] = r;
            rgba[dst + 1] = g;
            rgba[dst + 2] = b;
            rgba[dst + 3] = a;
        }
    }
    Some((width, height, rgba))
}

fn build_dib(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    let header = BitmapInfoHeader {
        bi_size: 40,
        bi_width: width as i32,
        bi_height: height as i32,
        bi_planes: 1,
        bi_bit_count: 32,
        bi_compression: 0,
        bi_size_image: 0,
        bi_x_pels_per_meter: 0,
        bi_y_pels_per_meter: 0,
        bi_clr_used: 0,
        bi_clr_important: 0,
    };
    let mut out = Vec::with_capacity(40 + rgba.len());
    // Serialize BITMAPINFOHEADER field by field (40 bytes, little-endian).
    out.extend_from_slice(&header.bi_size.to_le_bytes());
    out.extend_from_slice(&header.bi_width.to_le_bytes());
    out.extend_from_slice(&header.bi_height.to_le_bytes());
    out.extend_from_slice(&header.bi_planes.to_le_bytes());
    out.extend_from_slice(&header.bi_bit_count.to_le_bytes());
    out.extend_from_slice(&header.bi_compression.to_le_bytes());
    out.extend_from_slice(&header.bi_size_image.to_le_bytes());
    out.extend_from_slice(&header.bi_x_pels_per_meter.to_le_bytes());
    out.extend_from_slice(&header.bi_y_pels_per_meter.to_le_bytes());
    out.extend_from_slice(&header.bi_clr_used.to_le_bytes());
    out.extend_from_slice(&header.bi_clr_important.to_le_bytes());
    // rgba rows are top-down; CF_DIB wants bottom-up.
    let w = width as usize;
    let h = height as usize;
    for y in (0..h).rev() {
        for x in 0..w {
            let i = (y * w + x) * 4;
            out.push(rgba[i + 2]);
            out.push(rgba[i + 1]);
            out.push(rgba[i]);
            out.push(rgba[i + 3]);
        }
    }
    out
}

/// Write RGBA image data to the clipboard as CF_DIB.
pub fn write_image(width: u32, height: u32, rgba: &[u8]) -> bool {
    unsafe {
        if !open_clipboard_with_retry() {
            return false;
        }
        EmptyClipboard();
        let dib = build_dib(width, height, rgba);
        let handle = GlobalAlloc(GMEM_MOVEABLE, dib.len());
        let mut ok = false;
        if handle != 0 {
            let ptr = GlobalLock(handle) as *mut u8;
            if !ptr.is_null() {
                std::ptr::copy_nonoverlapping(dib.as_ptr(), ptr, dib.len());
                GlobalUnlock(handle);
                ok = SetClipboardData(CF_DIB, handle) != 0;
            }
            if !ok {
                GlobalFree(handle);
            }
        }
        CloseClipboard();
        ok
    }
}

// ---- files on clipboard (CF_HDROP) ----

const CF_HDROP: u32 = 15;

#[link(name = "shell32")]
extern "system" {
    fn DragQueryFileW(hDrop: isize, iFile: u32, lpszFile: *mut u16, cch: u32) -> u32;
}

/// Read the list of file paths from the clipboard (Explorer "Copy").
/// Returns None when the clipboard does not hold files.
pub fn read_files() -> Option<Vec<String>> {
    unsafe {
        if IsClipboardFormatAvailable(CF_HDROP) == 0 {
            return None;
        }
        if !open_clipboard_with_retry() {
            return None;
        }
        let handle = GetClipboardData(CF_HDROP);
        let mut files = Vec::new();
        if handle != 0 {
            let count = DragQueryFileW(handle, 0xFFFF_FFFF, std::ptr::null_mut(), 0);
            for i in 0..count {
                let len = DragQueryFileW(handle, i, std::ptr::null_mut(), 0);
                if len == 0 {
                    continue;
                }
                let mut buf = vec![0u16; (len + 1) as usize];
                let n = DragQueryFileW(handle, i, buf.as_mut_ptr(), len + 1);
                if n > 0 {
                    buf.truncate(n as usize);
                    files.push(String::from_utf16_lossy(&buf));
                }
            }
        }
        CloseClipboard();
        if files.is_empty() {
            None
        } else {
            Some(files)
        }
    }
}

#[repr(C)]
struct DropFiles {
    p_files: u32,
    pt_x: i32,
    pt_y: i32,
    f_nc: i32,
    f_wide: i32,
}

/// Put a list of file paths onto the clipboard as CF_HDROP (Explorer paste).
pub fn write_files(paths: &[String]) -> bool {
    if paths.is_empty() {
        return false;
    }
    let mut list: Vec<u16> = Vec::new();
    for p in paths {
        list.extend(OsStr::new(p).encode_wide());
        list.push(0);
    }
    list.push(0);
    let header = std::mem::size_of::<DropFiles>();
    let total = header + list.len() * 2;
    unsafe {
        if !open_clipboard_with_retry() {
            return false;
        }
        EmptyClipboard();
        let handle = GlobalAlloc(GMEM_MOVEABLE, total);
        let mut ok = false;
        if handle != 0 {
            let ptr = GlobalLock(handle) as *mut u8;
            if !ptr.is_null() {
                let df = DropFiles {
                    p_files: header as u32,
                    pt_x: 0,
                    pt_y: 0,
                    f_nc: 0,
                    f_wide: 1,
                };
                std::ptr::write_unaligned(ptr as *mut DropFiles, df);
                std::ptr::copy_nonoverlapping(list.as_ptr(), ptr.add(header) as *mut u16, list.len());
                GlobalUnlock(handle);
                ok = SetClipboardData(CF_HDROP, handle) != 0;
            }
            if !ok {
                GlobalFree(handle);
            }
        }
        CloseClipboard();
        ok
    }
}

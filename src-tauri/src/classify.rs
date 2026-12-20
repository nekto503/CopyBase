use serde::{Deserialize, Serialize};

/// Content kind of a history entry, auto-detected on save.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    Text,
    Link,
    Code,
    Command,
    Email,
    Ip,
    Image,
    File,
    Color,
    Other,
}

impl EntryKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            EntryKind::Text => "text",
            EntryKind::Link => "link",
            EntryKind::Code => "code",
            EntryKind::Command => "command",
            EntryKind::Email => "email",
            EntryKind::Ip => "ip",
            EntryKind::Image => "image",
            EntryKind::File => "file",
            EntryKind::Color => "color",
            EntryKind::Other => "other",
        }
    }

    pub fn from_db(s: &str) -> EntryKind {
        match s {
            "link" => EntryKind::Link,
            "code" => EntryKind::Code,
            "command" => EntryKind::Command,
            "email" => EntryKind::Email,
            "ip" => EntryKind::Ip,
            "image" => EntryKind::Image,
            "file" => EntryKind::File,
            "color" => EntryKind::Color,
            "other" => EntryKind::Other,
            _ => EntryKind::Text,
        }
    }

    /// User-visible Russian label.
    pub fn label(&self) -> &'static str {
        match self {
            EntryKind::Text => "Текст",
            EntryKind::Link => "Ссылка",
            EntryKind::Code => "Код",
            EntryKind::Command => "Команда",
            EntryKind::Email => "Email",
            EntryKind::Ip => "IP-адрес",
            EntryKind::Image => "Изображение",
            EntryKind::File => "Файлы",
            EntryKind::Color => "Цвет",
            EntryKind::Other => "Другое",
        }
    }
}

/// Heuristic classification of clipboard text (runs fully locally).
/// When in doubt the result is PlainText, per spec.
pub fn classify(text: &str) -> EntryKind {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return EntryKind::Other;
    }

    // A single URL (optionally with surrounding whitespace / markdown wrapper).
    if is_link(trimmed) {
        return EntryKind::Link;
    }

    let lines: Vec<&str> = trimmed.lines().collect();
    let is_single = lines.len() == 1;

    // Terminal command check FIRST: prompts with commands may also look like
    // code (brackets, flags). A prompt line is a command, not code.
    if is_command(trimmed) && !is_link(trimmed) {
        return EntryKind::Command;
    }

    if is_single {
        if is_email(trimmed) {
            return EntryKind::Email;
        }
        if is_ipv4(trimmed) {
            return EntryKind::Ip;
        }
        if is_hex_color(trimmed) {
            return EntryKind::Color;
        }
    }

    if is_code(trimmed) {
        return EntryKind::Code;
    }

    EntryKind::Text
}

fn is_link(s: &str) -> bool {
    let s = s.trim();
    let lower = s.to_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return true;
    }
    if let Some(rest) = lower.strip_prefix("www.") {
        let host_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
        let host = &rest[..host_end];
        return host.contains('.') && !host.contains(' ') && host.len() >= 3;
    }
    false
}

fn is_email(s: &str) -> bool {
    let s = s.trim();
    let parts: Vec<&str> = s.split('@').collect();
    if parts.len() != 2 {
        return false;
    }
    let (local, domain) = (parts[0], parts[1]);
    let valid_chars = |c: char| c.is_alphanumeric() || "._-+".contains(c);
    !local.is_empty()
        && local.chars().all(valid_chars)
        && domain.contains('.')
        && domain.split('.').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
}

fn is_ipv4(s: &str) -> bool {
    let s = s.trim();
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    parts
        .iter()
        .all(|p| p.len() <= 3 && !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) && {
            let n: u32 = p.parse().unwrap_or(999);
            n <= 255
        })
}

fn is_hex_color(s: &str) -> bool {
    let s = s.trim();
    let hex = s.strip_prefix('#').unwrap_or(s);
    (hex.len() == 3 || hex.len() == 6) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

/// Commands: terminal lines with prompts, known CLI tools, pipes/redirects.
/// Handles what users actually copy from terminals:
///   "PS C:\Users\User> npm install -g typescript"
///   "user@host:~$ docker ps", "C:\> dir", "$ git status", "> npm run dev"
fn is_command(s: &str) -> bool {
    const TOOLS: &[&str] = &[
        "npm", "yarn", "pnpm", "bun", "node", "deno", "git", "cargo", "rustc", "docker",
        "kubectl", "helm", "terraform", "ansible", "python", "python3", "pip", "pip3", "go",
        "make", "cmake", "gcc", "g++", "clang", "msbuild", "dotnet", "gradle", "mvn", "java",
        "javac", "php", "composer", "ruby", "gem", "perl", "lua", "rustup", "volta", "nvm",
        "ls", "cd", "pwd", "mkdir", "rmdir", "rm", "del", "cp", "copy", "mv", "move", "cat",
        "type", "echo", "grep", "rg", "find", "findstr", "curl", "wget", " Invoke-WebRequest",
        "ssh", "scp", "sftp", "ping", "ip", "ipconfig", "ifconfig", "netstat", "nslookup",
        "tracert", "arp", "net", "dir", "cls", "clear", "whoami", "hostname", "uname", "env",
        "export", "set", "alias", "chmod", "chown", "ln", "touch", "head", "tail", "less",
        "more", "sort", "uniq", "wc", "tee", "xargs", "which", "where", "sudo", "su", "apt",
        "apt-get", "dnf", "yum", "pacman", "zypper", "apk", "brew", "choco", "winget",
        "scoop", "wsl", "powershell", "pwsh", "cmd", "bat", "sh", "bash", "zsh", "fish",
        "systemctl", "journalctl", "service", "crontab", "tar", "zip", "unzip", "7z", "ps",
        "kill", "killall", "taskkill", "tasklist", "start", "open", "code", "nano", "vim",
        "vi", "emacs", "sed", "awk", "date", "cal", "bc", "man", "help", "history",
    ];

    let trimmed = s.trim();
    if trimmed.is_empty() {
        return false;
    }

    // Strip a leading shell prompt, possibly repeated across wrapped lines:
    //   PS C:\...>  |  user@host:~$  |  $  |  #  |  C:\>  |  >  |  %
    let mut body = trimmed;
    for prefix_pat in ["PS ", "PS>"] {
        if body.starts_with(prefix_pat) {
            body = strip_prompt_once(body);
            break;
        }
    }
    // Generic: remove prompt markers at line starts.
    let mut cleaned_lines: Vec<String> = Vec::new();
    for line in body.lines() {
        let mut l = line.trim_start();
        // Windows "C:\Users\U> cmd" style prompt.
        if l.contains('>') && is_drive_path_prompt(l) {
            l = l.split_once('>').map(|x| x.1).unwrap_or(l);
        }
        // "user@host:~/path$" prompt.
        if l.contains('$') && l.contains('@') && l.split_whitespace().next().map(|w| w.contains('@')).unwrap_or(false) && l.find('$').unwrap_or(0) < 24 {
            l = l.split_once('$').map(|x| x.1).unwrap_or(l);
        }
        if l.starts_with('$') || l.starts_with('#') || l.starts_with('%') || l.starts_with('>') {
            l = l[1..].trim_start();
        }
        cleaned_lines.push(l.to_string());
    }
    let joined = cleaned_lines.join("\n");
    let first_word = cleaned_lines
        .iter()
        .flat_map(|l| l.split_whitespace())
        .find(|w| !w.is_empty())
        .unwrap_or("");
    let first_word = first_word.strip_suffix(".exe").unwrap_or(first_word);
    let first_word = first_word.trim_matches(|c: char| c.is_ascii_punctuation());

    // Known tool as the first word of the (prompt-stripped) line.
    if !first_word.is_empty() && TOOLS.contains(&first_word) {
        return true;
    }
    // Windows drive prompt like "C:\> dir" — drive letter alone is a command context.
    if trimmed.len() >= 2 && is_drive_path_prompt(trimmed) {
        return true;
    }
    // Strong shell syntax: pipes or redirects with an executable-looking first word.
    let has_pipe = trimmed.contains('|') || trimmed.contains("&&") || trimmed.contains("||");
    let has_redirect = trimmed.contains('>') || trimmed.contains(">>");
    if (has_pipe || has_redirect) && !first_word.is_empty() && first_word.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_' || c == '.') {
        return true;
    }
    // Flag-style options hanging off the first word: "git commit -m", "tar -xzf".
    if cleaned_lines.iter().any(|l| {
        let words: Vec<&str> = l.split_whitespace().collect();
        words.len() >= 2 && (words[1].starts_with('-') || words[1].starts_with('/'))
    }) && !first_word.is_empty()
        && first_word.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_')
    {
        return !joined.contains(". ") || joined.lines().count() <= 2;
    }
    false
}

/// "C:\Users\X>" / "D:\" style drive prompts.
fn is_drive_path_prompt(l: &str) -> bool {
    let b = l.as_bytes();
    b.len() >= 3
        && b[0].is_ascii_alphabetic()
        && (b[1] == b':' || b[1] == b':')
        && (b[2] == b'\\' || b[2] == b'/')
        && l.contains('>')
}

fn strip_prompt_once(body: &str) -> &str {
    match body.split_once('>') {
        Some((_, rest)) => rest.trim_start(),
        None => body,
    }
}

/// Code detection by structural / syntactic markers.
fn is_code(s: &str) -> bool {
    let lines: Vec<&str> = s.lines().collect();
    if lines.len() < 2 {
        return false; // single-liners are rarely "code" for this heuristic
    }
    let mut score = 0u32;

    // Indentation on continuation lines is a strong signal.
    if lines.iter().skip(1).any(|l| l.starts_with("    ") || l.starts_with('\t')) {
        score += 2;
    }
    // Balanced-looking brackets across lines.
    let open = s.matches('{').count() + s.matches('(').count();
    let close = s.matches('}').count() + s.matches(')').count();
    if open >= 2 && open == close {
        score += 2;
    }
    // Common tokens.
    for token in [
        "const ", "let ", "var ", "function", "=>", "def ", "class ", "public ", "private ",
        "return ", "import ", "from ", "console.log", "printf", "println", "std::", "#include",
        "fn ", "if (", "for (", "while (", "&&", "||", "==", "!=",
    ] {
        if s.contains(token) {
            score += 1;
        }
    }
    // CSS-like.
    if lines.iter().any(|l| l.trim_end().ends_with('{'))
        && s.contains(':')
        && s.contains(';')
    {
        score += 2;
    }
    // HTML tags.
    if s.matches("</").count() >= 1 && s.matches('<').count() >= 2 {
        score += 2;
    }
    // SQL-ish.
    if lines.iter().any(|l| {
        let up = l.trim().to_uppercase();
        up.starts_with("SELECT ") || up.starts_with("INSERT ") || up.starts_with("UPDATE ") || up.starts_with("CREATE ")
    }) {
        score += 3;
    }
    // Single-line code (git URLs, JSON, file paths with code extensions).
    if lines.len() == 1 {
        if s.starts_with("git@") && s.contains("git") && s.contains(':') {
            return true; // git clone URL
        }
        if s.trim_start().starts_with('{') && s.trim_end().ends_with('}') && s.contains("\":\"") {
            return true; // JSON object
        }
    }
    score >= 4
}

/// Sensitive-data heuristics: one-time codes, password-manager copy, card numbers.
/// Returns a reason string when the text looks confidential.
pub fn sensitive_reason(text: &str) -> Option<&'static str> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    // One-time / verification codes: "123456", 4-8 digits, possibly labeled.
    let labeled = t.to_lowercase();
    if labeled.contains("код") || labeled.contains("code") || labeled.contains("otp") || labeled.contains("verification") {
        let digits: String = t.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<String>();
        let _ = digits;
        let all_digit_runs: Vec<&str> = t.split(|c: char| !c.is_ascii_digit())
            .filter(|p| !p.is_empty())
            .collect();
        if all_digit_runs.iter().any(|r| (4..=8).contains(&r.len()) && r.len() == r.chars().count()) {
            return Some("возможно, одноразовый код");
        }
    }
    // Long random tokens (password managers often copy 20+ char secrets).
    // Heuristic is deliberately strict to avoid eating normal links, keys or
    // phrases: a token is NOT a secret when it looks like a URL, has spaces,
    // contains Cyrillic, or is a recognizable long key (starts with a known
    // public prefix like eyJ / sk- / ghp_ / AKIA / -----BEGIN). Most real
    // passwords do not start with these.
    let compact = t.replace(char::is_whitespace, "");
    let lower = compact.to_lowercase();
    let has_cyrillic = t.chars().any(|c| ('\u{0410}'..='\u{044F}').contains(&c));
    let is_obviously_public =
        lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("eyj") // JWT
        || lower.starts_with("sk-") // OpenAI-style
        || lower.starts_with("ghp_") || lower.starts_with("gho_") || lower.starts_with("github_pat_")
        || lower.starts_with("akia")
        || lower.starts_with("-----begin")
        || lower.contains('/') && lower.contains('.') && !t.contains(' '); // path/URL-ish
    if compact.len() >= 20
        && !is_obviously_public
        && !has_cyrillic
        && t.split_whitespace().count() <= 1
        && compact.chars().any(|c| !c.is_ascii_alphanumeric())
        && compact.chars().any(|c| c.is_ascii_digit())
        && compact.chars().any(|c| c.is_ascii_uppercase())
        && compact.chars().any(|c| c.is_ascii_lowercase())
    {
        return Some("возможно, пароль или токен");
    }
    None
}

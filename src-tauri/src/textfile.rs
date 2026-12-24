//! Text files in whatever encoding and line endings they came with. The editor works on plain
//! UTF-8 with `\n`; saving puts the file's own encoding, byte order mark and line endings back.

use chardetng::EncodingDetector;
use encoding_rs::{Encoding, UTF_8, UTF_16BE, UTF_16LE};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Eol {
    Lf,
    CrLf,
    Cr,
}

/// How a file stores its text.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Format {
    encoding: &'static Encoding,
    bom: bool,
    eol: Eol,
}

impl Default for Format {
    fn default() -> Self {
        Self { encoding: UTF_8, bom: false, eol: Eol::Lf }
    }
}

/// A format as the window shows and picks it: `encoding` is a WHATWG name ("UTF-8",
/// "windows-1251"), `eol` is "lf", "crlf" or "cr".
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct FormatInfo {
    pub encoding: String,
    pub bom: bool,
    pub eol: String,
}

impl Format {
    pub fn is_utf8(&self) -> bool {
        self.encoding == UTF_8
    }

    pub fn info(&self) -> FormatInfo {
        let eol = match self.eol {
            Eol::Lf => "lf",
            Eol::CrLf => "crlf",
            Eol::Cr => "cr",
        };
        FormatInfo { encoding: self.encoding.name().into(), bom: self.bom, eol: eol.into() }
    }

    pub fn from_info(info: &FormatInfo) -> Result<Self, String> {
        let encoding = Encoding::for_label(info.encoding.as_bytes()).ok_or_else(|| format!("Unknown encoding {}.", info.encoding))?;
        let eol = match info.eol.as_str() {
            "lf" => Eol::Lf,
            "crlf" => Eol::CrLf,
            "cr" => Eol::Cr,
            other => return Err(format!("Unknown line ending {other}.")),
        };
        // Only Unicode has a byte order mark, and UTF-16 is only told apart by one.
        let utf16 = encoding == UTF_16LE || encoding == UTF_16BE;
        let bom = utf16 || (info.bom && encoding == UTF_8);
        Ok(Self { encoding, bom, eol })
    }
}

const NOT_TEXT: &str = "This isn't a text file, so Jotsy can't open it.";

/// The text of a file and how it was stored. `known` is the format the file had when it was last
/// read or written: an old single-byte encoding can only be guessed, and the guess must not
/// change halfway through editing.
pub fn decode(bytes: &[u8], known: Option<Format>) -> Result<(String, Format), String> {
    let (encoding, bom, text) = if let Some((encoding, len)) = Encoding::for_bom(bytes) {
        (encoding, true, strict(encoding, &bytes[len..])?)
    } else if let Ok(text) = std::str::from_utf8(bytes) {
        // Plain ASCII fits every encoding: keep the one the file had.
        let encoding = known
            .filter(|k| !k.bom && text.is_ascii() && k.encoding.is_ascii_compatible())
            .map_or(UTF_8, |k| k.encoding);
        (encoding, false, text.to_string())
    } else if bytes.contains(&0) {
        return Err(NOT_TEXT.into());
    } else {
        let encoding = known.filter(|k| !k.bom && k.encoding != UTF_8).map_or_else(|| guess(bytes), |k| k.encoding);
        (encoding, false, strict(encoding, bytes)?)
    };
    // An empty or one-line file says nothing about line endings: keep what it had.
    let eol = eol_of(&text).or(known.map(|k| k.eol)).unwrap_or(Eol::Lf);
    let text = if text.contains('\r') { text.replace("\r\n", "\n").replace('\r', "\n") } else { text };
    Ok((text, Format { encoding, bom, eol }))
}

/// The text of a file read as `label` (a WHATWG encoding name), when the guess was wrong.
/// Fails if the bytes aren't text in that encoding, so a file can't be misread into damage.
pub fn decode_as(bytes: &[u8], label: &str, known: Option<Format>) -> Result<(String, Format), String> {
    let encoding = Encoding::for_label(label.as_bytes()).ok_or_else(|| format!("Unknown encoding {label}."))?;
    let (bom, body) = match Encoding::for_bom(bytes) {
        Some((found, len)) if found == encoding => (true, &bytes[len..]),
        _ => (false, bytes),
    };
    let text = strict(encoding, body).map_err(|_| format!("This file isn't {}.", encoding.name()))?;
    let eol = eol_of(&text).or(known.map(|k| k.eol)).unwrap_or(Eol::Lf);
    let text = if text.contains('\r') { text.replace("\r\n", "\n").replace('\r', "\n") } else { text };
    Ok((text, Format { encoding, bom, eol }))
}

/// A line to tell encodings apart by: the first with non-ASCII letters, else the first with
/// text, cut to about 40 characters.
pub fn sample(text: &str) -> String {
    let lines = || text.lines().map(str::trim).filter(|l| !l.is_empty());
    let line = lines().find(|l| !l.is_ascii()).or_else(|| lines().next()).unwrap_or("");
    let start = line.find(|c: char| !c.is_ascii()).map_or(0, |i| line[..i].rfind(' ').map_or(0, |s| s + 1));
    let cut: String = line[start..].chars().take(40).collect();
    if cut.chars().count() < line[start..].chars().count() { format!("{cut}…") } else { cut }
}

/// The bytes to save `text` as. Fails if the file's encoding has no such character.
pub fn encode(text: &str, format: Format) -> Result<Vec<u8>, String> {
    let text = match format.eol {
        Eol::Lf => text.to_string(),
        Eol::CrLf => text.replace('\n', "\r\n"),
        Eol::Cr => text.replace('\n', "\r"),
    };
    let mark = if format.bom { "\u{feff}" } else { "" };
    raw_encode(&format!("{mark}{text}"), format.encoding).ok_or_else(|| {
        format!(
            "Not saved: this file is in {}, which has no “{}”. Remove it, or use Save as… to make a UTF-8 file.",
            format.encoding.name(),
            missing(&text, format.encoding)
        )
    })
}

/// The bytes for `text` stored the new way `format`, when the user switches a file to it.
pub fn convert(text: &str, format: Format) -> Result<Vec<u8>, String> {
    encode(text, format).map_err(|_| {
        format!("Can't switch to {}: it has no “{}”. Remove that first.", format.encoding.name(), missing(text, format.encoding))
    })
}

fn missing(text: &str, encoding: &'static Encoding) -> char {
    text.chars().find(|c| raw_encode(&c.to_string(), encoding).is_none()).unwrap_or('?')
}

fn raw_encode(text: &str, encoding: &'static Encoding) -> Option<Vec<u8>> {
    // encoding_rs only writes the encodings web forms use, so UTF-16 is done here.
    if encoding == UTF_16LE {
        return Some(text.encode_utf16().flat_map(u16::to_le_bytes).collect());
    }
    if encoding == UTF_16BE {
        return Some(text.encode_utf16().flat_map(u16::to_be_bytes).collect());
    }
    let (bytes, _, unmappable) = encoding.encode(text);
    (!unmappable).then(|| bytes.into_owned())
}

/// Decodes only what would be saved back byte for byte, so opening a file can't damage it.
fn strict(encoding: &'static Encoding, bytes: &[u8]) -> Result<String, String> {
    encoding
        .decode_without_bom_handling_and_without_replacement(bytes)
        .filter(|text| raw_encode(text, encoding).is_some_and(|b| b == bytes))
        .map(|text| text.into_owned())
        .ok_or_else(|| NOT_TEXT.into())
}

fn guess(bytes: &[u8]) -> &'static Encoding {
    let mut detector = EncodingDetector::new();
    detector.feed(bytes, true);
    detector.guess(None, false)
}

/// The line ending used most; None without any line break.
fn eol_of(text: &str) -> Option<Eol> {
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count() - crlf;
    let cr = text.matches('\r').count() - crlf;
    if crlf + lf + cr == 0 {
        None
    } else if crlf >= lf && crlf >= cr {
        Some(Eol::CrLf)
    } else if lf >= cr {
        Some(Eol::Lf)
    } else {
        Some(Eol::Cr)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use encoding_rs::{IBM866, WINDOWS_1251, WINDOWS_1252};

    const UK: &str = "# Привіт, це тестовий файл: їжак, ґанок, Європа\r\nprint('так')\r\n";

    fn cp(encoding: &'static Encoding, text: &str) -> Vec<u8> {
        raw_encode(text, encoding).unwrap()
    }

    fn round_trip(bytes: &[u8]) -> (String, Format) {
        let (text, format) = decode(bytes, None).unwrap();
        assert!(!text.contains('\r') && !text.starts_with('\u{feff}'));
        assert_eq!(encode(&text, format).unwrap(), bytes);
        (text, format)
    }

    #[test]
    fn keeps_line_endings() {
        assert_eq!(round_trip(b"a\nb\n").1.eol, Eol::Lf);
        assert_eq!(round_trip(b"a\r\nb\r\n").1.eol, Eol::CrLf);
        assert_eq!(round_trip(b"a\rb\r").1.eol, Eol::Cr);
        assert_eq!(round_trip(b"").1, Format::default());
    }

    #[test]
    fn keeps_encodings() {
        let lf = UK.replace("\r\n", "\n");
        for encoding in [UTF_8, WINDOWS_1251] {
            let (text, format) = round_trip(&cp(encoding, UK));
            assert_eq!((text.as_str(), format.encoding), (lf.as_str(), encoding));
        }
        // What Windows consoles and .bat files use.
        let bat = "@echo off\necho Привет, файл успешно сохранён\n";
        let (text, format) = round_trip(&cp(IBM866, bat));
        assert_eq!((text.as_str(), format.encoding), (bat, IBM866));
        for encoding in [UTF_8, UTF_16LE, UTF_16BE] {
            let (text, format) = round_trip(&cp(encoding, &format!("\u{feff}{UK}")));
            assert_eq!((text.as_str(), format.encoding, format.bom), (lf.as_str(), encoding, true));
        }
        assert_eq!(round_trip(&cp(WINDOWS_1252, "Un café très élégant à Paris\n")).0, "Un café très élégant à Paris\n");
    }

    #[test]
    fn a_known_format_survives_edits() {
        let (_, format) = decode(&cp(WINDOWS_1251, UK), None).unwrap();
        // Everything that told the format apart is gone, then one letter comes back.
        assert_eq!(decode(b"abc", Some(format)).unwrap().1, format);
        assert_eq!(decode(b"", Some(format)).unwrap().1, format);
        assert_eq!(decode(&cp(WINDOWS_1251, "ї"), Some(format)).unwrap().0, "ї");
        // Converted to UTF-8 by another program.
        assert_eq!(decode(UK.as_bytes(), Some(format)).unwrap().1.encoding, UTF_8);
    }

    #[test]
    fn never_writes_a_character_the_encoding_lacks() {
        let (_, format) = decode(&cp(WINDOWS_1251, UK), None).unwrap();
        assert!(encode("a → b", format).unwrap_err().contains("“→”"));
    }

    #[test]
    fn switches_formats() {
        let (text, format) = decode(UK.as_bytes(), None).unwrap();
        assert_eq!(format.info(), FormatInfo { encoding: "UTF-8".into(), bom: false, eol: "crlf".into() });
        let lf = Format::from_info(&FormatInfo { eol: "lf".into(), ..format.info() }).unwrap();
        assert_eq!(convert(&text, lf).unwrap(), UK.replace("\r\n", "\n").as_bytes());
        let cp1251 = Format::from_info(&FormatInfo { encoding: "windows-1251".into(), bom: true, eol: "crlf".into() }).unwrap();
        assert!(!cp1251.bom);
        assert_eq!(convert(&text, cp1251).unwrap(), cp(WINDOWS_1251, UK));
        let utf16 = Format::from_info(&FormatInfo { encoding: "UTF-16LE".into(), bom: false, eol: "lf".into() }).unwrap();
        assert!(utf16.bom);
        assert_eq!(decode(&convert(&text, utf16).unwrap(), None).unwrap(), (text.clone(), utf16));
        assert!(convert("a → b", cp1251).unwrap_err().starts_with("Can't switch to windows-1251"));
        assert!(Format::from_info(&FormatInfo { encoding: "nope".into(), bom: false, eol: "lf".into() }).is_err());
    }

    #[test]
    fn reads_as_another_encoding() {
        let bytes = cp(WINDOWS_1251, UK);
        let (_, guessed) = decode(&bytes, None).unwrap();
        let (text, format) = decode_as(&bytes, "windows-1251", Some(guessed)).unwrap();
        assert_eq!((text.as_str(), format.encoding, format.eol), (UK.replace("\r\n", "\n").as_str(), WINDOWS_1251, Eol::CrLf));
        assert_eq!(encode(&text, format).unwrap(), bytes);
        assert!(decode_as(&bytes, "UTF-8", None).unwrap_err().contains("isn't UTF-8"));
        let (koi, _) = decode_as(&bytes, "KOI8-U", None).unwrap();
        assert_ne!(koi, text);
        let utf8_bom = [b"\xef\xbb\xbf".as_slice(), UK.as_bytes()].concat();
        assert!(decode_as(&utf8_bom, "UTF-8", None).unwrap().1.bom);
    }

    #[test]
    fn samples_the_telling_line() {
        assert_eq!(sample("import os\n\n# Привіт, світ\n"), "Привіт, світ");
        assert_eq!(sample("x = 'abc'  # готово\n"), "готово");
        assert_eq!(sample("\n  plain text\n"), "plain text");
        assert_eq!(sample(&format!("# {}", "ї".repeat(50))), format!("{}…", "ї".repeat(40)));
    }

    #[test]
    fn refuses_binary_files() {
        assert!(decode(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\xff", None).is_err());
        assert!(decode(b"\xff\xfea\0b", None).is_err());
    }
}

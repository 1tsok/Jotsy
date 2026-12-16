//! Text files in whatever encoding and line endings they came with. The editor works on plain
//! UTF-8 with `\n`; saving puts the file's own encoding, byte order mark and line endings back.

use chardetng::EncodingDetector;
use encoding_rs::{Encoding, UTF_8, UTF_16BE, UTF_16LE};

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

/// The bytes to save `text` as. Fails if the file's encoding has no such character.
pub fn encode(text: &str, format: Format) -> Result<Vec<u8>, String> {
    let text = match format.eol {
        Eol::Lf => text.to_string(),
        Eol::CrLf => text.replace('\n', "\r\n"),
        Eol::Cr => text.replace('\n', "\r"),
    };
    let mark = if format.bom { "\u{feff}" } else { "" };
    raw_encode(&format!("{mark}{text}"), format.encoding).ok_or_else(|| {
        let bad = text.chars().find(|c| raw_encode(&c.to_string(), format.encoding).is_none()).unwrap_or('?');
        format!(
            "Not saved: this file is in {}, which has no “{bad}”. Remove it, or use Save as… to make a UTF-8 file.",
            format.encoding.name()
        )
    })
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
    fn refuses_binary_files() {
        assert!(decode(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\xff", None).is_err());
        assert!(decode(b"\xff\xfea\0b", None).is_err());
    }
}

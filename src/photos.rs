//! Photos that browsers can't show: HEIC from phones, and the RAW files of cameras. Everything here reads untrusted bytes.

use std::io::{self, ErrorKind};

use image::{DynamicImage, RgbaImage, metadata::Orientation};

/// Larger files are no photo that this can open.
pub const LARGEST_FILE: u64 = 250_000_000;
const MOST_PIXELS: u64 = 220_000_000;

pub enum Photo<'a> {
    /// Already upright, with standard colors.
    Ready(DynamicImage),
    /// The JPEG that the camera put into its file, and how the camera was held.
    Inside(&'a [u8], Orientation),
}

/// Whether these first bytes belong to a photo for `open`.
pub fn is_photo(start: &[u8]) -> bool {
    is_heic(start) || is_raw(start)
}

fn is_heic(start: &[u8]) -> bool {
    start.get(4..8) == Some(b"ftyp")
        && matches!(start.get(8..12), Some(b"heic" | b"heix" | b"heim" | b"heis" | b"hevc" | b"mif1" | b"msf1"))
}

fn is_raw(start: &[u8]) -> bool {
    start.get(4..12) == Some(b"ftypcrx ")
        || start.starts_with(b"FUJIFILMCCD-RAW")
        || [&b"II*\0"[..], b"MM\0*", b"IIRO", b"IIRS", b"MMOR", b"IIU\0"].iter().any(|own| start.starts_with(own))
}

/// Fails with `Unsupported` for what it can't read. `side` is the longest side that is asked for.
pub fn open(bytes: &[u8], side: u32) -> io::Result<Photo<'_>> {
    let odd = || io::Error::from(ErrorKind::Unsupported);
    if !is_heic(bytes) {
        return largest_jpeg(bytes).map(|jpeg| Photo::Inside(jpeg, held(bytes))).ok_or_else(odd);
    }
    // Tiles go straight into the small picture, so a photo of 48 megapixels never lies in memory as a whole.
    let limits = heifer::Options::new().with_max_threads(2).with_max_pixels(MOST_PIXELS / 2);
    let wanted =
        heifer::PreviewOptions::new(side, side).with_decode_options(limits).with_max_canvas_pixels(MOST_PIXELS);
    let photo = heifer::decode_preview_rgba8(bytes, &wanted).map_err(|_| odd())?;
    let photo = RgbaImage::from_raw(photo.width, photo.height, photo.data).ok_or_else(odd)?;
    Ok(Photo::Ready(DynamicImage::ImageRgba8(photo)))
}

/// Cameras put one or more finished JPEG pictures into a RAW file. The largest one is what they showed on their screen.
fn largest_jpeg(bytes: &[u8]) -> Option<&[u8]> {
    let mut best = (0, None);
    let mut at = 0;
    while let Some(found) = bytes[at..].windows(3).position(|three| three == [0xff, 0xd8, 0xff]) {
        at += found;
        if let Some(area) = area(&bytes[at..]).filter(|area| *area > best.0) {
            best = (area, Some(&bytes[at..]));
        }
        at += 3;
    }
    best.1
}

/// Width times height of the JPEG that starts here. None for the lossless kind, which holds the data of the sensor.
fn area(jpeg: &[u8]) -> Option<u64> {
    let mut at = 2;
    loop {
        let [0xff, marker, high, low] = *jpeg.get(at..at + 4)? else { return None };
        match marker {
            0xc0..=0xc2 => {
                let size = jpeg.get(at + 5..at + 9)?;
                let [height, width] = [[size[0], size[1]], [size[2], size[3]]].map(u16::from_be_bytes);
                return Some(u64::from(height) * u64::from(width));
            }
            0xc4 | 0xdb | 0xdd | 0xe0..=0xef | 0xfe => {
                let length = usize::from(u16::from_be_bytes([high, low]));
                at += 2 + length.max(2);
            }
            _ => return None,
        }
    }
}

/// How the camera was held, from the first list of tags in the file.
fn held(bytes: &[u8]) -> Orientation {
    // Canon's newer files keep that list in a box of its own.
    let start = &bytes[..bytes.len().min(1 << 16)];
    let list = if start.get(4..8) == Some(b"ftyp") {
        start.windows(4).position(|name| name == b"CMT1").map_or(&[][..], |at| &bytes[at + 4..])
    } else {
        bytes
    };
    orientation(list).and_then(Orientation::from_exif).unwrap_or(Orientation::NoTransforms)
}

fn orientation(tiff: &[u8]) -> Option<u8> {
    let little = match tiff.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let short = |at: usize| {
        let two = tiff.get(at..at.checked_add(2)?)?.try_into().ok()?;
        Some(if little { u16::from_le_bytes(two) } else { u16::from_be_bytes(two) })
    };
    let four: [u8; 4] = tiff.get(4..8)?.try_into().ok()?;
    let first = if little { u32::from_le_bytes(four) } else { u32::from_be_bytes(four) } as usize;
    let count = usize::from(short(first)?);
    let tag = (0..count).map(|n| first + 2 + n * 12).find(|at| short(*at) == Some(0x0112))?;
    short(tag + 8).and_then(|value| u8::try_from(value).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jpeg(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = io::Cursor::new(Vec::new());
        DynamicImage::new_rgb8(width, height).write_to(&mut bytes, image::ImageFormat::Jpeg).unwrap();
        bytes.into_inner()
    }

    /// A list with one tag, the way the camera was held, and two pictures behind it.
    fn raw() -> Vec<u8> {
        let mut bytes = b"II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0".to_vec();
        bytes.extend(jpeg(16, 8));
        bytes.extend([0xff, 0xd8, 0xff, 0xc3, 0, 11, 8, 0xff, 0xff, 0xff, 0xff, 1, 0, 0, 0]);
        bytes.extend(jpeg(64, 48));
        bytes
    }

    #[test]
    fn the_largest_picture_in_a_raw_file_is_found() {
        let bytes = raw();
        assert!(is_photo(&bytes));
        let Ok(Photo::Inside(found, held)) = open(&bytes, 480) else { panic!("nothing found") };
        let picture = image::load_from_memory(found).unwrap();
        assert_eq!((picture.width(), picture.height(), held), (64, 48, Orientation::Rotate90));
    }

    #[test]
    fn damaged_photos_are_refused_and_never_stop_the_program() {
        let bytes = raw();
        for end in 0..bytes.len() {
            let _ = open(&bytes[..end], 480);
        }
        for at in 0..bytes.len() {
            let mut broken = bytes.clone();
            broken[at] ^= 0xff;
            let _ = open(&broken, 480);
        }
        for text in [
            &b""[..],
            b"\0\0\0\x18ftypheic",
            b"\0\0\0\x18ftypheic\0\0\0\0mif1heic\0\0\0\x10meta\0\0\0\0",
            b"\0\0\0\x18ftypcrx CMT1",
        ] {
            assert!(open(text, 480).is_err());
        }
    }
}

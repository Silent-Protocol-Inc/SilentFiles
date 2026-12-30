//! Small copies of pictures, so that a page full of photos does not load every original. They lie next to the other data, in
//! folders named like the paths of their originals, and leave with them.

use std::{
    fs,
    io::{self, BufRead, BufReader, Cursor, ErrorKind, Read, Seek},
    path::{Path, PathBuf},
    time::SystemTime,
};

use image::{
    DynamicImage, ImageDecoder, ImageEncoder, ImageReader, Limits,
    codecs::{jpeg::JpegEncoder, png::PngEncoder},
    metadata::Orientation,
};

use crate::{
    photos::{self, LARGEST_FILE, Photo, is_photo},
    storage::OpenFile,
};

/// The sizes a page can ask for: the longest side in pixels. The last one is for photos that a browser can't show itself.
const SIZES: [u32; 4] = [240, 480, 960, 3840];
/// Larger pictures are not opened. This holds a photo of 100 megapixels.
const LARGEST_SIDE: u32 = 20_000;
const MEMORY: u64 = 400_000_000;
/// Of all copies together. Then the older half goes; they are made again when somebody looks.
const ALL_BYTES: u64 = 1_000_000_000;

pub struct Stills {
    folder: PathBuf,
}

pub struct Still {
    pub bytes: Vec<u8>,
    pub kind: &'static str,
}

impl Stills {
    pub fn open(data: &Path) -> io::Result<Self> {
        let folder = data.join("stills");
        fs::create_dir_all(&folder)?;
        Ok(Self { folder })
    }

    /// `path` is a clean path inside the served folder. Fails with `Unsupported` for what is no picture it knows.
    pub fn of(&self, path: &str, original: OpenFile, side: u32) -> io::Result<Still> {
        let side = SIZES.into_iter().find(|size| *size >= side).unwrap_or(SIZES[3]);
        let own = self.folder.join(path);
        let version: String =
            original.version.chars().filter(|one| one.is_ascii_alphanumeric() || *one == '-').collect();
        let place = |ending| own.join(format!("{side}-{version}.{ending}"));
        for (ending, kind) in [("jpg", "image/jpeg"), ("png", "image/png")] {
            if let Ok(bytes) = fs::read(place(ending)) {
                return Ok(Still { bytes, kind });
            }
        }
        let (still, ending) = shrink(original.file, side)?;
        // It can be shown without being kept, for example when the disk is full.
        if let Err(problem) = keep(&own, side, &place(ending), &still.bytes) {
            tracing::warn!("could not keep a small copy of {path:?}: {problem}");
        }
        Ok(still)
    }

    /// The item is gone or lies somewhere else. Its copies go, and those of everything inside it.
    pub fn forget(&self, path: &str) {
        if path.is_empty() {
            return;
        }
        if let Err(problem) = fs::remove_dir_all(self.folder.join(path))
            && problem.kind() != ErrorKind::NotFound
        {
            tracing::warn!("could not remove the small copies of {path:?}: {problem}");
        }
    }

    /// Keeps all copies together under their limit.
    pub fn trim(&self) -> io::Result<()> {
        let mut all = Vec::new();
        let mut folders = vec![self.folder.clone()];
        while let Some(folder) = folders.pop() {
            for entry in fs::read_dir(folder)?.flatten() {
                let meta = entry.metadata()?;
                if meta.is_dir() {
                    folders.push(entry.path());
                } else {
                    all.push((meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), meta.len(), entry.path()));
                }
            }
        }
        let mut sum: u64 = all.iter().map(|(_, size, _)| size).sum();
        if sum <= ALL_BYTES {
            return Ok(());
        }
        all.sort();
        for (_, size, place) in all {
            if sum <= ALL_BYTES / 2 {
                break;
            }
            fs::remove_file(place)?;
            sum -= size;
        }
        Ok(())
    }
}

/// Copies of an older version make room for the new one.
fn keep(own: &Path, side: u32, place: &Path, bytes: &[u8]) -> io::Result<()> {
    fs::create_dir_all(own)?;
    let same_side = format!("{side}-");
    for old in fs::read_dir(own)?.flatten() {
        if old.file_name().to_string_lossy().starts_with(&same_side) && old.file_type()?.is_file() {
            fs::remove_file(old.path())?;
        }
    }
    // Under another name first, so that nobody reads half a picture.
    let draft = own.join(format!("draft-{}", crate::auth::random_hex(8)));
    fs::write(&draft, bytes).and_then(|()| fs::rename(&draft, place)).inspect_err(|_| drop(fs::remove_file(&draft)))
}

fn shrink(file: fs::File, side: u32) -> io::Result<(Still, &'static str)> {
    let mut file = BufReader::new(file);
    if !is_photo(file.fill_buf()?) {
        return shrink_plain(file, side, Orientation::NoTransforms);
    }
    let mut bytes = Vec::new();
    file.take(LARGEST_FILE).read_to_end(&mut bytes)?;
    match photos::open(&bytes, side)? {
        Photo::Ready(photo) => encode(&photo, None),
        Photo::Inside(jpeg, held) => shrink_plain(Cursor::new(jpeg), side, held),
    }
}

/// `held` turns a picture that says nothing about it itself.
fn shrink_plain(file: impl BufRead + Seek, side: u32, held: Orientation) -> io::Result<(Still, &'static str)> {
    let odd = |_| io::Error::from(ErrorKind::Unsupported);
    let mut limits = Limits::default();
    (limits.max_image_width, limits.max_image_height) = (Some(LARGEST_SIDE), Some(LARGEST_SIDE));
    limits.max_alloc = Some(MEMORY);
    // What it is comes from its first bytes, not from its name.
    let mut reader = ImageReader::new(file).with_guessed_format()?;
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(odd)?;
    // Phones store photos as the sensor lay and say how to turn them. Their colors need the profile.
    let turned = decoder.orientation().map_err(odd)?;
    let colors = decoder.icc_profile().ok().flatten();
    let mut picture = DynamicImage::from_decoder(decoder).map_err(odd)?;
    if picture.width().max(picture.height()) > side {
        picture = picture.thumbnail(side, side);
    }
    picture.apply_orientation(if turned == Orientation::NoTransforms { held } else { turned });
    encode(&picture, colors)
}

fn encode(picture: &DynamicImage, colors: Option<Vec<u8>>) -> io::Result<(Still, &'static str)> {
    let odd = |_| io::Error::from(ErrorKind::Unsupported);
    let mut bytes = Cursor::new(Vec::new());
    let clear = picture.color().has_alpha() && picture.to_rgba8().pixels().any(|pixel| pixel[3] < 255);
    if clear {
        let mut encoder = PngEncoder::new(&mut bytes);
        if let Some(colors) = colors {
            let _ = encoder.set_icc_profile(colors); // Without it the colors are a little off.
        }
        picture.to_rgba8().write_with_encoder(encoder).map_err(odd)?;
        return Ok((Still { bytes: bytes.into_inner(), kind: "image/png" }, "png"));
    }
    let mut encoder = JpegEncoder::new_with_quality(&mut bytes, 82);
    if let Some(colors) = colors {
        let _ = encoder.set_icc_profile(colors);
    }
    picture.to_rgb8().write_with_encoder(encoder).map_err(odd)?;
    Ok((Still { bytes: bytes.into_inner(), kind: "image/jpeg" }, "jpg"))
}

#[cfg(test)]
mod tests {
    use image::{GenericImageView, Rgb, RgbImage, Rgba, RgbaImage};

    use super::*;

    fn opened(place: &Path, version: &str) -> OpenFile {
        let file = fs::File::open(place).unwrap();
        OpenFile { size: file.metadata().unwrap().len(), file, version: version.into() }
    }

    #[test]
    fn copies_are_small_kept_and_forgotten() {
        let tmp = tempfile::tempdir().unwrap();
        let stills = Stills::open(tmp.path()).unwrap();
        let photo = tmp.path().join("photo.png");
        RgbImage::from_pixel(1200, 600, Rgb([200, 40, 40])).save(&photo).unwrap();
        let still = stills.of("trip/photo.png", opened(&photo, "\"1-2-3\""), 200).unwrap();
        let small = image::load_from_memory(&still.bytes).unwrap();
        assert_eq!((still.kind, small.dimensions()), ("image/jpeg", (240, 120)));

        // The second time it comes from the disk: the original could be anything.
        let other = tmp.path().join("other");
        fs::write(&other, "no picture").unwrap();
        assert_eq!(stills.of("trip/photo.png", opened(&other, "\"1-2-3\""), 200).unwrap().bytes, still.bytes);
        let problem = stills.of("trip/photo.png", opened(&other, "\"4\""), 200).err().unwrap();
        assert_eq!(problem.kind(), ErrorKind::Unsupported);

        // A new version takes the place of the old one.
        stills.of("trip/photo.png", opened(&photo, "\"5\""), 200).unwrap();
        assert_eq!(fs::read_dir(tmp.path().join("stills/trip/photo.png")).unwrap().count(), 1);
        stills.trim().unwrap();
        stills.forget("trip");
        assert!(!tmp.path().join("stills/trip").exists() && tmp.path().join("stills").exists());
    }

    #[test]
    fn clear_pictures_stay_clear_and_small_ones_keep_their_size() {
        let tmp = tempfile::tempdir().unwrap();
        let place = tmp.path().join("mark.png");
        RgbaImage::from_pixel(50, 20, Rgba([0, 0, 0, 0])).save(&place).unwrap();
        let still = Stills::open(tmp.path()).unwrap().of("mark.png", opened(&place, "1"), 480).unwrap();
        assert_eq!((still.kind, image::load_from_memory(&still.bytes).unwrap().dimensions()), ("image/png", (50, 20)));
    }
}

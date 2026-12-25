//! Turns every failure into a sentence that says what went wrong, for the page and the activity list.

use std::{
    fmt::Display,
    io::{self, ErrorKind},
};

/// An error with its own explanation.
pub fn problem(kind: ErrorKind, reason: impl Display) -> io::Error {
    io::Error::new(kind, reason.to_string())
}

/// For something that was asked for but makes no sense.
pub fn refuse(reason: impl Display) -> io::Error {
    problem(ErrorKind::InvalidInput, reason)
}

pub fn explain(error: &io::Error) -> String {
    if let Some(own) = error.get_ref() {
        return own.to_string();
    }
    let reason = match error.kind() {
        ErrorKind::NotFound => "This is no longer here. It may have been moved or deleted.",
        ErrorKind::NotADirectory => "Part of this path is a file, not a folder.",
        ErrorKind::IsADirectory => "This is a folder, not a file.",
        ErrorKind::PermissionDenied => {
            "The user that runs SilentFiles has no permission for this. Check the owner and permissions of the item and its folder."
        }
        ErrorKind::ReadOnlyFilesystem => "This disk is read-only.",
        ErrorKind::AlreadyExists => "That name is already taken here. Choose another one.",
        ErrorKind::StorageFull => "The disk is full. Free some space, then try again.",
        ErrorKind::QuotaExceeded => "The storage quota is used up. Free some space, then try again.",
        ErrorKind::FileTooLarge => "This disk does not take files this large.",
        ErrorKind::InvalidFilename => "This name is too long, or has characters this disk does not take.",
        ErrorKind::InvalidInput => "That name or place can't be used. Try another one.",
        ErrorKind::CrossesDevices => {
            "This is on another disk, so it can't be moved. Copy it, then delete the original."
        }
        ErrorKind::ResourceBusy | ErrorKind::ExecutableFileBusy => "Another program is using this right now.",
        ErrorKind::UnexpectedEof => "The file ends too early. It is incomplete or damaged.",
        _ => return format!("The system reported: {error}."),
    };
    reason.into()
}

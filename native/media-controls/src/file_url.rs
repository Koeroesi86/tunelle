//! The Windows path of a `file:` URL, as `StorageFile` takes no URL

fn decode(text: &str) -> Option<String> {
    let mut parts = text.split('%');
    let mut bytes = parts.next()?.as_bytes().to_vec();
    for part in parts {
        bytes.push(u8::from_str_radix(part.get(..2)?, 16).ok()?);
        bytes.extend_from_slice(&part.as_bytes()[2..]);
    }
    String::from_utf8(bytes).ok()
}

pub fn windows_path(url: &str) -> Option<String> {
    let rest = url.strip_prefix("file://")?;
    let (host, path) = rest.split_at(rest.find('/')?);
    let path = decode(path)?.replace('/', "\\");
    if host.is_empty() {
        return path.strip_prefix('\\').map(str::to_owned);
    }
    Some(format!("\\\\{host}{path}"))
}

#[cfg(test)]
mod tests {
    use super::windows_path;

    #[test]
    fn gives_the_path_of_a_drive() {
        assert_eq!(
            windows_path("file:///C:/Users/Zo%C3%AB/cover%201%23.png").as_deref(),
            Some("C:\\Users\\Zoë\\cover 1#.png")
        );
    }

    #[test]
    fn gives_the_path_of_a_share() {
        assert_eq!(
            windows_path("file://server/share/cover.png").as_deref(),
            Some("\\\\server\\share\\cover.png")
        );
    }

    #[test]
    fn refuses_what_is_no_file_url() {
        assert_eq!(windows_path("https://example.com/cover.png"), None);
        assert_eq!(windows_path("file:///C:/cover%2"), None);
        assert_eq!(windows_path("file:///C:/cover%FF.png"), None);
    }
}

/// Strip only the transport prefix confirmed by the actual sender identity.
pub fn group_body<'a>(body: &'a str, conversation: &str, sender: &str) -> &'a str {
    if sender.is_empty() || !conversation.ends_with("@chatroom") { return body; }
    for ending in [":\r\n", ":\n"] {
        if let Some(rest) = body.strip_prefix(&format!("{sender}{ending}")) { return rest; }
    }
    body
}

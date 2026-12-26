from typing import Any


def truncate_tool_output(text: str, *, max_chars: int = 6000) -> str:
    """Head-and-tail truncation preserving both beginning context and trailing details."""
    if len(text) <= max_chars:
        return text
    head_len = int(max_chars * 0.65)
    tail_len = max_chars - head_len
    omitted = len(text) - max_chars
    return f"{text[:head_len]}\n\n...[已截断 {omitted} 字符]...\n\n{text[-tail_len:]}"


def _message_char_size(msg: dict[str, Any]) -> int:
    total = len(str(msg.get("content") or ""))
    tool_calls = msg.get("tool_calls")
    if isinstance(tool_calls, list):
        total += sum(len(str(tc)) for tc in tool_calls)
    return total


def _group_atomic_turns(messages: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """Group assistant(tool_calls) with all immediately following role='tool' messages."""
    groups: list[list[dict[str, Any]]] = []
    idx = 0
    total = len(messages)
    while idx < total:
        msg = messages[idx]
        if msg.get("role") == "assistant" and msg.get("tool_calls"):
            group = [msg]
            idx += 1
            while idx < total and messages[idx].get("role") == "tool":
                group.append(messages[idx])
                idx += 1
            groups.append(group)
            continue
        groups.append([msg])
        idx += 1
    return groups


def trim_messages_atomically(
    messages: list[dict[str, Any]],
    *,
    max_chars: int = 28000,
) -> list[dict[str, Any]]:
    """Sliding-window budget trim that never splits assistant(tool_calls) from its tool replies."""
    if not messages:
        return []
    system_msgs = [m for m in messages if m.get("role") == "system"]
    body_msgs = [m for m in messages if m.get("role") != "system"]
    budget = max(4000, max_chars - sum(_message_char_size(m) for m in system_msgs))

    groups = _group_atomic_turns(body_msgs)
    kept_reversed: list[list[dict[str, Any]]] = []
    used = 0
    for group in reversed(groups):
        group_size = sum(_message_char_size(m) for m in group)
        if kept_reversed and used + group_size > budget:
            break
        kept_reversed.append(group)
        used += group_size

    flattened = [msg for grp in reversed(kept_reversed) for msg in grp]
    return [*system_msgs, *flattened]

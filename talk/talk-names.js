// Names in words (#559): a Member, Radio or Channel name goes into the words as {name}, and
// the page draws it in a <bdi>, so a name written right to left, or with direction marks
// in it, can't reorder the words around it. talk.html and the Portal both draw names this way.
//
//   named`Remove ${radio.name}?`   // ["Remove ", { name: "Shed" }, "?"]
//   plain(parts)                   // "Remove Shed?"
//   fill(element, parts)           // Remove <bdi>Shed</bdi>?

/** The words and names a template makes: every value in it is a name. */
export function named(strings, ...names) {
  return strings.flatMap((s, i) => (i < names.length ? [s, { name: String(names[i]) }] : [s])).filter((p) => p !== "");
}

/** Names joined with commas, as parts: "a, b, c", or with `last` before the last, "a, b and c". */
export function nameList(names, last = ", ") {
  return names.flatMap((n, i) => (i === 0 ? [{ name: n }] : [i === names.length - 1 ? last : ", ", { name: n }]));
}

/** Parts (or a plain string) as plain words: for a title, a label or a test. */
export function plain(parts) {
  if (parts == null) return "";
  if (typeof parts === "string") return parts;
  return parts.map((p) => (typeof p === "string" ? p : p.name)).join("");
}

/** Parts (or a plain string) as nodes for the page: the words as text, each name in a <bdi>. */
export function drawn(parts, doc = globalThis.document) {
  if (parts == null) return [];
  if (typeof parts === "string") return [parts];
  return parts.map((p) => {
    if (typeof p === "string") return p;
    const b = doc.createElement("bdi");
    b.textContent = p.name;
    return b;
  });
}

/** Puts the parts in `element`, in place of what it had. */
export function fill(element, parts) {
  element.replaceChildren(...drawn(parts, element.ownerDocument));
}

// What a key does to text that is in no field yet: keys that were pressed while a cell could not be
// opened are done to its text as the field would have done them.
import { isMac } from "./commands";

/** Text with its caret, or with what is selected in it: from `anchor` to `focus`, where the caret is. */
export interface TypedText { value: string; anchor: number; focus: number }

export const noText: TypedText = { value: "", anchor: 0, focus: 0 };

/** `text` in the place of what is selected. */
export function putText({ value, anchor, focus }: TypedText, text: string): TypedText {
  const from = Math.min(anchor, focus), at = from + text.length;
  return { value: value.slice(0, from) + text + value.slice(Math.max(anchor, focus)), anchor: at, focus: at };
}

/** Where the characters of `text` begin, as a person counts them. */
function starts(text: string): number[] {
  if (typeof Intl.Segmenter === "function") return [...new Intl.Segmenter().segment(text)].map((s) => s.index);
  let at = 0;
  return [...text].map((c) => { const from = at; at += c.length; return from; });
}

/** The text after the key; null when it is not known here what the field would make of it. */
export function editText(t: TypedText, e: KeyboardEvent): TypedText | null {
  const { value, anchor, focus } = t, mac = isMac(), from = Math.min(anchor, focus), to = Math.max(anchor, focus);
  if (e.isComposing) return null;
  if (e.key.length === 1 && ((!e.metaKey && !e.ctrlKey) || e.getModifierState("AltGraph"))) return putText(t, e.key);
  const mod = mac ? e.metaKey && !e.ctrlKey && !e.altKey : e.ctrlKey && !e.metaKey && !e.altKey;
  const word = mac ? e.altKey && !e.ctrlKey && !e.metaKey : mod;
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
  if (mod && !e.shiftKey && e.key.toLowerCase() === "a") return { value, anchor: 0, focus: value.length };
  const back = e.key === "Backspace" || e.key === "ArrowLeft", takes = e.key === "Backspace" || e.key === "Delete";
  let next: number | null = null;
  if (/^(Home|End|ArrowUp|ArrowDown)$/.test(e.key)) {
    // One line only: in more of them it depends on how they are drawn.
    if (!plain || value.includes("\n")) return null;
    // On a Mac, Home and End move the caret of a field in some browsers and only scroll in others.
    if (mac && /^(Home|End)$/.test(e.key) && !/ Chrome\//.test(navigator.userAgent)) return null;
    next = e.key === "Home" || e.key === "ArrowUp" ? 0 : value.length;
  } else if (takes || e.key === "ArrowLeft" || e.key === "ArrowRight") {
    if (takes && from !== to && (plain || word || mod)) return putText(t, "");
    if (plain) {
      if (!takes && !e.shiftKey && from !== to) next = back ? from : to;
      else next = back ? starts(value.slice(0, focus)).at(-1) ?? 0 : focus + (starts(value.slice(focus))[1] ?? value.length - focus);
    } else if (word) {
      // What a word is differs between browsers where there is more than letters, digits and spaces.
      if (/[^\p{L}\p{M}\p{N} ]/u.test(value)) return null;
      const rest = back ? value.slice(0, focus) : value.slice(focus);
      const step = rest.match(back ? /[^ ]* *$/ : mac ? /^ *[^ ]*/ : /^[^ ]* */)![0].length;
      next = back ? focus - step : focus + step;
    } else if (mod && mac && !value.includes("\n")) next = back ? 0 : value.length;
  }
  if (next === null) return null;
  if (takes) return putText({ value, anchor: focus, focus: next }, "");
  return { value, anchor: e.shiftKey ? anchor : next, focus: next };
}

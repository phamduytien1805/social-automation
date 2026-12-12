/**
 * Replace [start, end) of a textarea with `text` the way typing would: through `execCommand("insertText")` so the
 * browser's undo stack and a controlled React onChange both see a normal edit. Falls back to `setRangeText` plus a
 * bubbling `input` event where execCommand is unavailable. Never used while an IME composition is active.
 * The caret ends up right after the inserted text.
 */
export function replaceRange(ta: HTMLTextAreaElement, start: number, end: number, text: string): void {
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(start, end);
  let done = false;
  try {
    done = document.execCommand("insertText", false, text);
  } catch {
    done = false;
  }
  if (!done) {
    ta.setRangeText(text, start, end, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

/**
 * Marks the root with the last input: `data-input="keyboard"` or `"pointer"`.
 * styles.css drops motion while it is "keyboard", so Enter, Escape, Tab and
 * Delete never wait on an animation. Modifier keys alone do not count, so a
 * Cmd-click stays a pointer action.
 */
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

export function trackInputMode(root: HTMLElement = document.documentElement) {
  const set = (mode: "keyboard" | "pointer") => {
    if (root.dataset.input !== mode) root.dataset.input = mode;
  };
  const onKey = (e: KeyboardEvent) => {
    if (!MODIFIERS.has(e.key)) set("keyboard");
  };
  const onPointer = () => set("pointer");
  // Capture phase: the mode is set before any handler opens or closes something.
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onPointer, true);
  return () => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onPointer, true);
  };
}

import { toast } from "@amit-kap/glaze/components/toast";

/** Copies text, falling back to a hidden textarea where the webview refuses the clipboard API. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // fall back below
  }
  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  el.style.position = "fixed";
  el.style.opacity = "0";
  document.body.appendChild(el);
  el.select();
  try {
    document.execCommand("copy");
  } finally {
    el.remove();
  }
}

/** An alert toast with a Copy button that copies its title and message. */
export function errorToast(title: string, error?: unknown): void {
  const description = error === undefined ? undefined : String(error);
  const text = description ? `${title}\n${description}` : title;
  toast.add({
    title,
    description,
    timeout: 10000,
    actionProps: {
      children: "Copy",
      onClick: () => {
        copyText(text)
          .then(() => toast.add({ title: "Copied" }))
          .catch(() => undefined);
      },
    },
  });
}

/** Says so when a backlog commit is on `main` but not on GitHub yet; quiet otherwise. */
export function pushNotice(landed: { message: string; pushed: boolean; pushError: string | null }): void {
  if (landed.pushed) return;
  errorToast(`${landed.message}: not pushed`, landed.pushError ?? undefined);
}

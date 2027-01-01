let box = null;

export function say(message) {
  if (!message || typeof document?.createElement !== "function" || !document.body?.appendChild) return;
  if (!box) {
    box = document.createElement("div");
    box.className = "sr-only";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    document.body.appendChild(box);
  }
  box.textContent = "";
  setTimeout(() => {
    if (box) box.textContent = message;
  }, 20);
}

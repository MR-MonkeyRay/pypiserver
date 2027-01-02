import { t } from "../lib/i18n.js";

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

// Bound concurrent requests and yield even when every response is cached.
export function releaseQueue(showFiles, onDone) {
  const pending = new Set();
  let workers = 0;
  async function drain() {
    workers++;
    while (pending.size) {
      const item = pending.values().next().value;
      pending.delete(item);
      const controller = new AbortController();
      item.controller = controller;
      await showFiles(item, controller.signal);
      if (item.controller === controller) item.controller = null;
      onDone();
      if (pending.size) await nextFrame();
    }
    workers--;
  }

  function enqueue(item) {
    item.box.className = "ver-files ver-files-status";
    item.box.dataset.message = "loading";
    item.box.textContent = t("loading");
    pending.add(item);
    if (workers < 3) drain();
  }

  return { enqueue, pending };
}

import { copyText } from "../components/clipboard.js";
import FileName from "../components/FileName.js";
import { iconCheck, iconChevronUp, iconDownload, iconLink, iconX } from "../components/icons.js";
import { weigh } from "../lib/api.js";
import { appendParts } from "../lib/dom.js";
import { bytes } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { say } from "../lib/say.js";
import { ref, watchEffect } from "../lib/state.js";
import { cancel, choose, chosen, forget, heavy, saveArchive, saveEach, task, total } from "./selection.js";

export function createDownloadTray(mainInner) {
  const drawerOpen = ref(false);
  const linksCopied = ref(false);
  let copyTimer = null;

  const anchor = document.createElement("div");
  anchor.className = "dl-tray-anchor";

  const tray = document.createElement("section");
  tray.className = "dl-tray";

  const drawer = document.createElement("div");
  drawer.className = "dl-tray-drawer";
  drawer.hidden = true;
  const drawerList = document.createElement("div");
  drawerList.className = "dl-drawer-list";
  const drawerFoot = document.createElement("div");
  drawerFoot.className = "dl-drawer-foot";

  const btnEach = document.createElement("button");
  btnEach.type = "button";
  btnEach.className = "btn-ghost";
  btnEach.addEventListener("click", () => saveEach([...chosen.values()]));

  const btnLinks = document.createElement("button");
  btnLinks.type = "button";
  btnLinks.className = "btn-ghost";
  btnLinks.addEventListener("click", async () => {
    const urls = [...chosen.values()].map((f) => f.href).join("\n");
    if (await copyText(urls)) {
      linksCopied.value = true;
      say(t("copiedLinks"));
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { linksCopied.value = false; }, 1600);
    }
  });

  drawerFoot.append(btnEach, btnLinks);
  drawer.append(drawerList, drawerFoot);

  const noteEl = document.createElement("p");
  noteEl.className = "dl-tray-note";
  noteEl.hidden = true;

  const bar = document.createElement("div");
  bar.className = "dl-tray-bar";

  const barLeft = document.createElement("div");
  barLeft.className = "dl-bar-left";
  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "dl-icon-btn";
  clearBtn.innerHTML = iconX(15);
  clearBtn.addEventListener("click", () => {
    cancel();
    chosen.clear();
    forget();
    drawerOpen.value = false;
    say(t("dropped"));
  });

  const summaryBtn = document.createElement("button");
  summaryBtn.type = "button";
  summaryBtn.className = "dl-summary-btn";
  summaryBtn.addEventListener("click", () => {
    drawerOpen.value = !drawerOpen.value;
  });

  barLeft.append(clearBtn, summaryBtn);

  const barRight = document.createElement("div");
  barRight.className = "dl-bar-right";
  const actionBtn = document.createElement("button");
  actionBtn.type = "button";
  actionBtn.className = "dl-save-btn";
  actionBtn.addEventListener("click", () => {
    if (task.running) {
      cancel();
      return;
    }
    const list = [...chosen.values()];
    const sum = total(list);
    const useEach = list.length === 1 || heavy(list, sum) || task.note === "tooBig";
    if (useEach) saveEach(list);
    else saveArchive(list);
  });
  barRight.appendChild(actionBtn);

  bar.append(barLeft, barRight);
  tray.append(drawer, noteEl, bar);
  anchor.appendChild(tray);

  watchEffect(() => {
    const files = [...chosen.values()];
    tray.setAttribute("aria-label", t("tray"));
    const hasFiles = files.length > 0;
    anchor.classList.toggle("visible", hasFiles);
    mainInner?.classList.toggle("has-tray", hasFiles);
    if (!hasFiles) {
      drawer.hidden = true;
      return;
    }

    const sum = total(files);
    const isHeavy = files.length === 1 || heavy(files, sum) || task.note === "tooBig";
    const isTrouble = ["signInToGet", "broken", "tooBig", "noneSaved", "someSaved"].includes(task.note);

    clearBtn.title = t("drop");
    clearBtn.setAttribute("aria-label", t("drop"));

    summaryBtn.setAttribute("aria-expanded", String(drawerOpen.value));
    summaryBtn.innerHTML =
      `<span class="tabular">${t("selectedCount", files.length)}</span>` +
      (sum != null ? `<span class="dl-total-bytes mono">${bytes(sum)}</span>` : "") +
      iconChevronUp(14);

    if (task.running) {
      actionBtn.innerHTML =
        `<span class="dl-progress-fill" style="transform:scaleX(${task.share})"></span>` +
        `<span style="position:relative" class="tabular">${t("stop")} ${task.label}</span>`;
    } else {
      const labelKey = files.length === 1 ? "download" : isHeavy ? "each" : isTrouble ? "retry" : "archive";
      actionBtn.innerHTML = `${iconDownload(14)}<span>${t(labelKey)}</span>`;
    }

    if (task.note) {
      noteEl.hidden = false;
      noteEl.textContent = task.message;
      noteEl.classList.toggle("error", isTrouble);
    } else {
      noteEl.hidden = true;
    }

    drawer.hidden = !drawerOpen.value;
    if (drawerOpen.value) {
      drawerList.textContent = "";
      for (const file of files) {
        const row = document.createElement("div");
        row.className = "dl-drawer-item";
        const nameSpan = document.createElement("span");
        nameSpan.className = "mono";
        nameSpan.style.minWidth = "0";
        nameSpan.style.overflowWrap = "anywhere";
        appendParts(nameSpan, FileName({ name: file.name }));

        const right = document.createElement("span");
        right.style.display = "inline-flex";
        right.style.alignItems = "center";
        right.style.gap = "8px";
        right.style.flex = "none";

        const sz = weigh(file).size;
        if (sz != null) {
          const s = document.createElement("span");
          s.className = "mono cell-muted";
          s.textContent = bytes(sz);
          right.appendChild(s);
        }

        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "btn-ghost";
        rm.style.height = "24px";
        rm.style.padding = "0 6px";
        rm.disabled = task.running;
        rm.title = t("remove");
        rm.setAttribute("aria-label", t("removeWhat", file.name));
        rm.innerHTML = iconX(13);
        rm.addEventListener("click", () => choose([file], false));
        right.appendChild(rm);

        row.append(nameSpan, right);
        drawerList.appendChild(row);
      }

      btnEach.disabled = task.running;
      btnEach.innerHTML = `${iconDownload(13)}<span>${t("each")}</span>`;
      btnLinks.innerHTML = `${linksCopied.value ? iconCheck(13) : iconLink(13)}<span>${t(linksCopied.value ? "copied" : "copyLinks")}</span>`;
    }
  });

  return anchor;
}

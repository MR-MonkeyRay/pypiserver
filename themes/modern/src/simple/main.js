import { createAppShell } from "../components/AppShell.js";
import { mountDirectoryView } from "../components/DirectoryView.js";
import { project } from "../lib/site.js";
import { start } from "../lib/start.js";
import { mountPackageView } from "./PackageView.js";

const links = [...document.querySelectorAll("#links a")];

start((stage) => {
  if (project) {
    const ctx = createAppShell({ initialNames: [] });
    mountPackageView(ctx, links);
    stage.appendChild(ctx.shell);
  } else {
    const names = links.map((a) => a.textContent.trim()).filter(Boolean);
    const ctx = createAppShell({ initialNames: names });
    mountDirectoryView(ctx);
    stage.appendChild(ctx.shell);
  }
});

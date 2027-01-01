import { createAppShell } from "../components/AppShell.js";
import { mountDirectoryView } from "../components/DirectoryView.js";
import { start } from "../lib/start.js";

start((stage) => {
  const ctx = createAppShell({ initialNames: [] });
  mountDirectoryView(ctx);
  stage.appendChild(ctx.shell);
});

import { resolveFooterConfig } from "../lib/site.js";
import { iconGithub } from "./icons.js";

export function createSiteFooter() {
  const footer = document.createElement("footer");
  footer.className = "site-footer";

  const copySpan = document.createElement("span");
  copySpan.className = "footer-copy";

  const meta = document.createElement("div");
  meta.className = "footer-meta";

  const ghLink = document.createElement("a");
  ghLink.className = "footer-gh";
  ghLink.target = "_blank";
  ghLink.rel = "noopener noreferrer";
  ghLink.innerHTML = `${iconGithub(14)}<span>GitHub</span>`;

  const dot = document.createElement("span");
  dot.className = "footer-dot";
  dot.textContent = "·";

  const verSpan = document.createElement("span");
  verSpan.className = "footer-ver mono";

  meta.append(ghLink, dot, verSpan);
  footer.append(copySpan, meta);

  const syncFooter = () => {
    const { copyrightText, versionText, githubUrl } = resolveFooterConfig();
    copySpan.textContent = copyrightText;
    verSpan.textContent = versionText;
    if (githubUrl) {
      ghLink.href = githubUrl;
      ghLink.style.display = "";
      dot.style.display = "";
    } else {
      ghLink.style.display = "none";
      dot.style.display = "none";
    }
  };

  syncFooter();
  window.addEventListener("pypi:config-change", syncFooter);

  return { footer, syncFooter };
}

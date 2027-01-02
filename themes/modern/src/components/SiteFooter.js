import { node } from "../lib/dom.js";
import { resolveFooterConfig } from "../lib/site.js";
import { iconGithub } from "./icons.js";

export function createSiteFooter() {
  const footer = node("footer", "site-footer");

  const copySpan = node("span", "footer-copy");

  const meta = node("div", "footer-meta");

  const ghLink = node("a", "footer-gh");
  ghLink.target = "_blank";
  ghLink.rel = "noopener noreferrer";
  ghLink.innerHTML = `${iconGithub(14)}<span>GitHub</span>`;

  const dot = node("span", "footer-dot");
  dot.textContent = "·";

  const verSpan = node("span", "footer-ver mono");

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

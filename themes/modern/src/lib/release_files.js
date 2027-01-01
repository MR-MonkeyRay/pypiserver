import { markRaw } from "./state.js";
import { t } from "./i18n.js";
import { normal, project } from "./site.js";

export const versionLabel = (version) => (version === "其他文件" ? t("otherFiles") : version);

export const parseReleaseLink = (link) => {
  const name = link.textContent.trim();
  const archive = name.replace(/\.asc$/i, "");
  const [extension] = archive.match(/\.(whl|egg|zip|tgz|tbz2|exe|msi|rpm|deb|tar(\.\w+)?)$/i) || [""];
  const stem = archive.slice(0, archive.length - extension.length);
  const [, algorithm, hash] = (link.hash || "").match(/^#(\w+)=([0-9a-f]+)$/i) || [];
  const file = { name, href: link.href, url: link.href.split("#")[0], algorithm, hash };
  let version = "";
  for (let at = 1; at < stem.length && !version; at += 1) {
    if (/[-_.]/.test(stem[at]) && normal(stem.slice(0, at)) === project) version = stem.slice(at + 1);
  }
  if (/egg/i.test(extension)) version = version.replace(/-py\d.*$/, "");
  version ||= "其他文件";
  let release = version;
  if (/whl/i.test(extension)) {
    const parts = version.split("-");
    if (parts.length >= 4) {
      const [py, abi, plat] = parts.splice(-3);
      version = parts.join("-");
      release = parts[0];
      if (archive === name) {
        return { ...file, version, release, py, abi, plat, kind: "wheel" };
      }
    }
  }
  const isSource = archive === name && /^\.(zip|tgz|tbz2|tar)/i.test(extension);
  return { ...file, version, release, isSignature: archive !== name, kind: isSource ? "source" : "other" };
};

export const stable = (version) => {
  const main = String(version).split("+")[0].replace(/^\d+!/, "");
  return !/(?:\d|[._-])(?:a|b|c|rc|alpha|beta|pre|preview|dev)\d*(?=$|[._-])/i.test(main);
};

export const groupVersions = (links, mapFile = parseReleaseLink) => {
  const versions = new Map();
  for (let i = links.length - 1; i >= 0; i -= 1) {
    const file = markRaw(mapFile(links[i]));
    let bucket = versions.get(file.version);
    if (!bucket) {
      bucket = [];
      versions.set(file.version, bucket);
    }
    bucket.unshift(file);
  }
  const priority = (f) => (f.plat === "any" ? 0 : f.kind === "wheel" ? 1 : f.kind === "source" ? 2 : 3);
  for (const list of versions.values()) list.sort((a, b) => priority(a) - priority(b));
  return versions;
};

export const readVersions = (links) => groupVersions(links, parseReleaseLink);

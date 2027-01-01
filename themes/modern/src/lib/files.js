/* Reading the names of package files. */
import { markRaw } from "vue";
import { language, t } from "./i18n.js";
import { normal, project } from "./site.js";

const machine = (tag) => {
  if (/arm64|aarch64/.test(tag)) return "ARM64";
  if (/x86_64|amd64/.test(tag)) return "x86-64";
  if (/universal2/.test(tag)) return t("universal");
  if (/i[36]86|win32/.test(tag)) return t("bits32");
  return tag.replace(/^.*?linux(_\d+_\d+|\d+)?_/, "");
};
const platform = (tags) => {
  const [tag] = tags.split("."); // Several tags name the same system.
  if (tag === "any") return t("anyPlatform");
  if (/^win/.test(tag)) return `Windows ${machine(tag)}`;
  if (/^macosx_\d+_\d+/.test(tag)) {
    const [, major, minor] = tag.match(/macosx_(\d+)_(\d+)/);
    return `macOS ${major === "10" ? `10.${minor}` : major}+ ${/arm64$/.test(tag) ? t("apple") : /x86_64$/.test(tag) ? "Intel" : t("universal")}`;
  }
  if (/^ios/.test(tag)) return `iOS ${t(/simulator$/.test(tag) ? "simulator" : "device")} ${machine(tag)}`;
  if (/^android/.test(tag)) return `Android ${machine(tag)}`;
  if (/musllinux/.test(tag)) return t("detail", `Linux ${machine(tag)}`, "musl");
  if (/linux/.test(tag)) return `Linux ${machine(tag)}`;
  return tag;
};
const python = (tag, abi) => {
  if (tag === "py2.py3") return t("python23");
  const names = { py: "Python", cp: "CPython", pp: "PyPy" };
  const kind = tag.match(/^[a-z]+/)?.[0];
  const labels = tag.split(".").map((part) => {
    const [, major, minor] = part.match(/^[a-z]+(\d)(\d*)$/) || [];
    return minor ? `${major}.${minor}` : major || part;
  });
  const label = `${names[kind] || kind || ""} ${labels.join(" / ")}`.trim();
  return /abi3/.test(abi) ? `${label}+` : /^cp\d+t$/.test(abi) ? t("noGil", label) : label;
};
/** The platform without its lowest system version, so that builds line up. */
const family = (tag) => platform(tag).replace(/ [\d.]+\+/, "");

// Keep the legacy key in links even when the visitor changes language.
export const versionLabel = (version) => version === "其他文件" ? t("otherFiles") : version;

const readFile = (link) => {
  const name = link.textContent.trim(), archive = name.replace(/\.asc$/i, "");
  const [extension] = archive.match(/\.(whl|egg|zip|tgz|tbz2|exe|msi|rpm|deb|tar(\.\w+)?)$/i) || [""];
  const stem = archive.slice(0, archive.length - extension.length);
  const [, algorithm, hash] = link.hash.match(/^#(\w+)=([0-9a-f]+)$/i) || [];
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
        const label = python(py, abi);
        return { ...file, version, release, py, abi, plat, kind: "wheel", python: label, about: t("about", platform(plat), label) };
      }
    }
  }
  const source = archive === name && /^\.(zip|tgz|tbz2|tar)/i.test(extension);
  return { ...file, version, release, kind: source ? "source" : "other", about: t(source ? "source" : archive !== name ? "signature" : "installer") };
};

/** Whether a version has no PEP 440 pre-release marker. */
export const stable = (version) => {
  const main = String(version).split("+")[0].replace(/^\d+!/, "");
  return !/(?:\d|[._-])(?:a|b|c|rc|alpha|beta|pre|preview|dev)\d*(?=$|[._-])/i.test(main);
};

/** Pick a representative download, ignoring detached signatures. */
export const typical = (names) => {
  const usable = names.filter((name) => !/\.asc$/i.test(name));
  const choices = usable.length ? usable : names;
  return choices.find((name) => /-any\.whl$/i.test(name))
    || choices.find((name) => !/\.(whl|egg|exe|msi)$/i.test(name))
    || choices[0];
};

/** Version -> files, newest version first, wheels for any platform on top. */
export const readVersions = (links) => {
  const versions = new Map();
  for (const link of [...links].reverse()) { // The server lists oldest first.
    const file = markRaw(readFile(link));
    if (!versions.has(file.version)) versions.set(file.version, []);
    versions.get(file.version).unshift(file);
  }
  const priority = (file) => file.plat === "any" ? 0 : file.kind === "wheel" ? 1 : file.kind === "source" ? 2 : 3;
  for (const files of versions.values()) files.sort((one, two) => priority(one) - priority(two));
  return versions;
};

/** The system of the visitor, as far as the browser tells. */
const system = () => {
  const name = navigator.userAgentData?.platform || navigator.platform || "";
  if (/^win/i.test(name)) return "Windows x86-64";
  if (/^mac/i.test(name)) return `macOS ${t("apple")}`;
  if (/^linux/i.test(name)) return /aarch|arm/i.test(name) ? "Linux ARM64" : "Linux x86-64";
  return "";
};

/** Many builds of one version: platforms down, Python versions across. */
export const arrange = (files) => {
  const builds = files.filter((file) => file.kind === "wheel" && file.plat !== "any");
  if (builds.length < 4) return null;
  const rank = (file) => {
    const [, kind = "", major = "0", minor = "0"] = file.py.split(".").pop().match(/^([a-z]+)(\d)(\d*)$/) || [];
    return (kind === "pp" ? 1e5 : 0) + Number(major) * 1000 + Number(minor || 0) * 10 + (/t$/.test(file.abi) ? 1 : 0);
  };
  const rows = new Map(), columns = new Map(), free = t("noGil", "");
  for (const file of builds.toSorted((one, two) => rank(one) - rank(two))) {
    const full = file.python, column = full.replace(/^(CPython|Python) /, "").replace(free, "t");
    columns.set(column, full);
    const own = family(file.plat);
    let row = own;
    // Two builds for one place differ in the system version they need.
    while (rows.get(row)?.has(column)) {
      const least = file.plat.match(/linux_?\d+_\d+|\d+_\d+/)?.[0].replace(/^\D+/, "").replace("_", ".");
      row = row === own ? t("detail", own, least || t("otherBuild")) : `${row} `;
    }
    if (!rows.has(row)) rows.set(row, new Map());
    rows.get(row).set(column, file);
  }
  const mine = system(), here = rows.has(mine) ? mine : "";
  const best = here && [...rows.get(here).values()].filter((file) => /^cp3\d+$/.test(file.py) && !/t$/.test(file.abi)).at(-1);
  // The visitor's own system first, then the common ones.
  const common = [here || "Windows", "Windows", "macOS", "Linux", ""];
  const turn = (kind) => common.findIndex((name) => kind.startsWith(name));
  const kinds = [...rows.keys()].sort((one, two) => turn(one) - turn(two) || one.localeCompare(two, language.value));
  const usual = (kind) => (here && kind.startsWith(here)) || /^(Windows (x86-64|ARM64)|macOS .*|Linux (x86-64|ARM64))$/.test(kind);
  return {
    best: best || null,
    others: files.filter((file) => !builds.includes(file)),
    columns: [...columns].map(([name, full]) => ({ name, full })),
    // Most people need one of a few systems: fold the rare ones away.
    rows: kinds.map((kind) => ({ kind, cells: rows.get(kind), files: [...rows.get(kind).values()], rare: kinds.length > 8 && !usual(kind) })),
  };
};

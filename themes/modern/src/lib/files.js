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
  const libc = tag.match(/^(many|musl)linux_(\d+)_(\d+)_/);
  if (libc) return t("detail", `Linux ${machine(tag)}`, `${libc[1] === "many" ? "glibc" : "musl"} ${libc[2]}.${libc[3]}+`);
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

// An OS name alone tells us neither the processor nor the Linux C library.
const matchesPlatform = (tag, { platform, arch }) => {
  if (platform === "windows") return tag === ({ x86_64: "win_amd64", arm64: "win_arm64", x86: "win32" })[arch];
  if (platform === "macos" && (arch === "arm64" || arch === "x86_64")) {
    const cpu = tag.match(/^macosx_\d+_\d+_(arm64|x86_64|universal2)$/)?.[1];
    return cpu === arch || cpu === "universal2";
  }
  const cpu = ({ x86_64: "x86_64", arm64: "aarch64", x86: "i686" })[arch];
  if (!cpu) return false;
  if (platform === "linux") {
    if (cpu !== "aarch64" && tag.match(/^manylinux(?:1|2010)_(.+)$/)?.[1] === cpu) return true;
    return tag.match(/^manylinux(?:2014|_2_\d+)_(.+)$/)?.[1] === cpu;
  }
  if (platform === "musllinux") return tag.match(/^musllinux_1_\d+_(.+)$/)?.[1] === cpu;
  return false;
};

// A minor version cannot establish a patch-level requirement. Only recommend
// when the entire selected series satisfies the known Requires-Python bounds.
const allowsPython = (range, minor) => range.split(",").every((part) => {
  const bound = part.trim().match(/^(>=|<=|==|!=|~=|>|<)\s*(\d+)(?:\.(\d+|\*))?(?:\.(\d+|\*))?$/);
  if (!bound) return false;
  const [, op, major, lower = "0", patch] = bound;
  if (lower === "*") return op === "==" ? major === "3" : op === "!=" && major !== "3";
  const delta = 3 - Number(major) || minor - Number(lower);
  if (op === "!=") return delta !== 0;
  if (op === "==") return !delta && patch === "*";
  if (op === "<" || op === "<=") return delta < 0;
  if (op === "~=" && (Number(major) !== 3 || (patch && delta))) return false;
  return delta > 0 || (!delta && op !== ">" && !Number(patch));
});

// Only a generic Python 3 tag is useful before a minor version is chosen.
const pythonRank = (tag, abi, minor) => {
  if (tag === "py3" && abi === "none") return 1;
  if (minor === null) return 0;
  if (abi === "none") return tag === `py3${minor}` || tag === `cp3${minor}` ? 2 : 0;
  if (!/^cp3[1-9]\d*$/.test(tag)) return 0;
  const version = Number(tag.slice(3));
  if (abi === "abi3") return version >= 2 && version <= minor ? 3 : 0;
  // Before 3.8 standard CPython builds included the pymalloc flag.
  return version === minor && abi === (minor < 8 ? `${tag}m` : tag) ? 4 : 0;
};

/** Prefer a portable wheel; compressed Python and platform tags are alternatives. */
export const recommend = (files, target, requires = "") => {
  const minor = /^3\.\d+$/.test(target.python) ? Number(target.python.slice(2)) : null;
  if (minor !== null && requires && !allowsPython(requires, minor)) return null;
  let best = null, score = 0;
  for (const file of files) {
    if (file.kind !== "wheel") continue;
    const any = file.plat === "any";
    if (any ? file.abi !== "none" : !file.plat.split(".").some((tag) => matchesPlatform(tag, target))) continue;
    for (const tag of file.py.split(".")) {
      const rank = pythonRank(tag, file.abi, minor);
      if (!rank) continue;
      if (any && tag === "py3") return file;
      const priority = any ? 5 : rank;
      if (priority > score) {
        best = file;
        score = priority;
      }
    }
  }
  return best;
};

/** Many builds of one version: platforms down, Python versions across. */
export const arrange = (files, best) => {
  const builds = files.filter((file) => file.kind === "wheel" && file.plat !== "any");
  if (builds.length < 4) return null;
  const rank = (file) => {
    const [, kind = "", major = "0", minor = "0"] = file.py.split(".").pop().match(/^([a-z]+)(\d)(\d*)$/) || [];
    return (kind === "pp" ? 1e5 : 0) + Number(major) * 1000 + Number(minor || 0) * 10 + (/t$/.test(file.abi) ? 1 : 0);
  };
  const rows = new Map(), columns = new Map(), free = t("noGil", "");
  let here = "";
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
    if (file === best) here = row;
  }
  const common = ["Windows", "macOS", "Linux", ""];
  const turn = (kind) => kind === here ? -1 : common.findIndex((name) => kind.startsWith(name));
  const kinds = [...rows.keys()].sort((one, two) => turn(one) - turn(two) || one.localeCompare(two, language.value));
  const usual = (kind) => kind === kinds[0] || /^(Windows (x86-64|ARM64)|macOS .*|Linux (x86-64|ARM64)(.*glibc.)?)$/.test(kind);
  return {
    best,
    others: files.filter((file) => file.kind !== "wheel" || file.plat === "any"),
    columns: [...columns].map(([name, full]) => ({ name, full })),
    // Most people need one of a few systems: fold the rare ones away.
    rows: kinds.map((kind) => ({ kind, cells: rows.get(kind), files: [...rows.get(kind).values()], rare: kinds.length > 8 && !usual(kind) })),
  };
};

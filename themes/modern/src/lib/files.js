import { language, languages } from "./i18n.js";
import { groupVersions, parseReleaseLink, stable, versionLabel } from "./release_files.js";

export { stable, versionLabel };

const TAG_WORDS = {
  anyPlatform: ["任意平台", "任意平台", "Any platform"],
  universal: ["通用", "通用", "universal"],
  bits32: ["32 位", "32 位元", "32-bit"],
  apple: ["Apple 芯片", "Apple 晶片", "Apple silicon"],
  simulator: ["模拟器", "模擬器", "simulator"],
  device: ["设备", "裝置", "device"],
  python23: ["Python 2 和 3", "Python 2 和 3", "Python 2 and 3"],
  noGil: ["{0}（无 GIL）", "{0}（無 GIL）", "{0} (free-threaded)"],
  detail: ["{0}（{1}）", "{0}（{1}）", "{0} ({1})"],
  about: ["{0}，{1}", "{0}，{1}", "{0}, {1}"],
  otherBuild: ["另一构建", "另一建置", "other build"],
  source: ["源码包", "原始碼套件", "Source archive"],
  installer: ["安装程序或旧格式", "安裝程式或舊格式", "Installer or old format"],
  signature: ["数字签名", "數位簽章", "Digital signature"],
};

const tt = (key, ...vals) => {
  const idx = Math.max(0, languages.findIndex(({ code }) => code === language.value));
  const text = TAG_WORDS[key][idx];
  return vals.length ? text.replace(/\{(\d)\}/g, (_, at) => vals[at]) : text;
};

const machine = (tag) => {
  if (/arm64|aarch64/.test(tag)) return "ARM64";
  if (/x86_64|amd64/.test(tag)) return "x86-64";
  if (/universal2/.test(tag)) return tt("universal");
  if (/i[36]86|win32/.test(tag)) return tt("bits32");
  return tag.replace(/^.*?linux(_\d+_\d+|\d+)?_/, "");
};

const platform = (tags) => {
  const [tag] = tags.split(".");
  if (tag === "any") return tt("anyPlatform");
  if (/^win/.test(tag)) return `Windows ${machine(tag)}`;
  if (/^macosx_\d+_\d+/.test(tag)) {
    const [, major, minor] = tag.match(/macosx_(\d+)_(\d+)/);
    return `macOS ${major === "10" ? `10.${minor}` : major}+ ${/arm64$/.test(tag) ? tt("apple") : /x86_64$/.test(tag) ? "Intel" : tt("universal")}`;
  }
  if (/^ios/.test(tag)) return `iOS ${tt(/simulator$/.test(tag) ? "simulator" : "device")} ${machine(tag)}`;
  if (/^android/.test(tag)) return `Android ${machine(tag)}`;
  const libc = tag.match(/^(many|musl)linux_(\d+)_(\d+)_/);
  if (libc) return tt("detail", `Linux ${machine(tag)}`, `${libc[1] === "many" ? "glibc" : "musl"} ${libc[2]}.${libc[3]}+`);
  if (/linux/.test(tag)) return `Linux ${machine(tag)}`;
  return tag;
};

const python = (tag, abi) => {
  if (tag === "py2.py3") return tt("python23");
  const names = { py: "Python", cp: "CPython", pp: "PyPy" };
  const kind = tag.match(/^[a-z]+/)?.[0];
  const labels = tag.split(".").map((part) => {
    const [, major, minor] = part.match(/^[a-z]+(\d)(\d*)$/) || [];
    return minor ? `${major}.${minor}` : major || part;
  });
  const label = `${names[kind] || kind || ""} ${labels.join(" / ")}`.trim();
  return /abi3/.test(abi) ? `${label}+` : /^cp\d+t$/.test(abi) ? tt("noGil", label) : label;
};

const family = (tag) => platform(tag).replace(/ [\d.]+\+/, "");

const enrichFile = (link) => {
  const base = parseReleaseLink(link);
  if (base.kind === "wheel") {
    const label = python(base.py, base.abi);
    return { ...base, python: label, about: tt("about", platform(base.plat), label) };
  }
  const { isSignature, ...rest } = base;
  return { ...rest, about: tt(base.kind === "source" ? "source" : isSignature ? "signature" : "installer") };
};

export const typical = (names) => {
  const usable = names.filter((name) => !/\.asc$/i.test(name));
  const choices = usable.length ? usable : names;
  return choices.find((name) => /-any\.whl$/i.test(name))
    || choices.find((name) => !/\.(whl|egg|exe|msi)$/i.test(name))
    || choices[0];
};

export const readVersions = (links) => groupVersions(links, enrichFile);

const matchesPlatform = (tag, { platform: osName, arch }) => {
  if (osName === "windows") return tag === ({ x86_64: "win_amd64", arm64: "win_arm64", x86: "win32" })[arch];
  if (osName === "macos" && (arch === "arm64" || arch === "x86_64")) {
    const cpu = tag.match(/^macosx_\d+_\d+_(arm64|x86_64|universal2)$/)?.[1];
    return cpu === arch || cpu === "universal2";
  }
  const cpu = ({ x86_64: "x86_64", arm64: "aarch64", x86: "i686" })[arch];
  if (!cpu) return false;
  if (osName === "linux") {
    if (cpu !== "aarch64" && tag.match(/^manylinux(?:1|2010)_(.+)$/)?.[1] === cpu) return true;
    return tag.match(/^manylinux(?:2014|_2_\d+)_(.+)$/)?.[1] === cpu;
  }
  if (osName === "musllinux") return tag.match(/^musllinux_1_\d+_(.+)$/)?.[1] === cpu;
  return false;
};

const allowsPython = (range, minor) => range.split(",").every((part) => {
  const bound = part.trim().match(/^(>=|<=|==|!=|~=|\x3e|\x3c)\s*(\d+)(?:\.(\d+|\*))?(?:\.(\d+|\*))?$/);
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

const pythonRank = (tag, abi, minor) => {
  if (tag === "py3" && abi === "none") return 1;
  if (minor === null) return 0;
  if (abi === "none") return tag === `py3${minor}` || tag === `cp3${minor}` ? 2 : 0;
  if (!/^cp3[1-9]\d*$/.test(tag)) return 0;
  const version = Number(tag.slice(3));
  if (abi === "abi3") return version >= 2 && version <= minor ? 3 : 0;
  return version === minor && abi === (minor < 8 ? `${tag}m` : tag) ? 4 : 0;
};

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

export const arrange = (files, best) => {
  const builds = files.filter((file) => file.kind === "wheel" && file.plat !== "any");
  if (builds.length < 4) return null;
  const rank = (file) => {
    const [, kind = "", major = "0", minor = "0"] = file.py.split(".").pop().match(/^([a-z]+)(\d)(\d*)$/) || [];
    return (kind === "pp" ? 1e5 : 0) + Number(major) * 1000 + Number(minor || 0) * 10 + (/t$/.test(file.abi) ? 1 : 0);
  };
  const rows = new Map(), columns = new Map(), free = tt("noGil", "");
  let here = "";
  for (const file of [...builds].sort((one, two) => rank(one) - rank(two))) {
    const full = file.python, column = full.replace(/^(CPython|Python) /, "").replace(free, "t");
    columns.set(column, full);
    const own = family(file.plat);
    let row = own;
    while (rows.get(row)?.has(column)) {
      const least = file.plat.match(/linux_?\d+_\d+|\d+_\d+/)?.[0].replace(/^\D+/, "").replace("_", ".");
      row = row === own ? tt("detail", own, least || tt("otherBuild")) : `${row} `;
    }
    if (!rows.has(row)) rows.set(row, new Map());
    rows.get(row).set(column, file);
    if (file === best) here = row;
  }
  const common = ["Windows", "macOS", "Linux", ""];
  const turn = (kind) => (kind === here ? -1 : common.findIndex((name) => kind.startsWith(name)));
  const kinds = [...rows.keys()].sort((one, two) => turn(one) - turn(two) || one.localeCompare(two, language.value));
  const usual = (kind) => kind === kinds[0] || /^(Windows (x86-64|ARM64)|macOS .*|Linux (x86-64|ARM64)(.*glibc.)?)$/.test(kind);
  return {
    best,
    others: files.filter((file) => file.kind !== "wheel" || file.plat === "any"),
    columns: [...columns].map(([name, full]) => ({ name, full })),
    rows: kinds.map((kind) => ({ kind, cells: rows.get(kind), files: [...rows.get(kind).values()], rare: kinds.length > 8 && !usual(kind) })),
  };
};

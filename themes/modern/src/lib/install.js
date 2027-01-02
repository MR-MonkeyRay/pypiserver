export function installProblem(row) {
  if (row?.status === "yanked") return "releaseYanked";
  if (row?.unavailable || row?.status === "signature") return "signatureOnly";
  if (!row?.release || !/^[\da-z.!_+-]+$/i.test(row.release)) return "noInstall";
  return "";
}

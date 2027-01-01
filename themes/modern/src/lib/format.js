const units = ["B", "KB", "MB", "GB"];
export const bytes = (size) => {
  if (size == null) return "";
  const step = size && Math.min(3, Math.floor(Math.log2(size) / 10));
  return `${(size / 1024 ** step).toFixed(step ? 1 : 0)} ${units[step]}`;
};

const two = (number) => String(number).padStart(2, "0");
export const day = (date) => (date ? `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}` : "");

export const percent = (value) => {
  if (value == null) return "";
  const size = Math.abs(value);
  return size < 0.05 ? "0.0%" : `${value < 0 ? "−" : "+"}${size.toFixed(size < 100 ? 1 : 0)}%`;
};

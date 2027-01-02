export function publicUrl(href, base) {
  const url = new URL(href, base);
  url.username = url.password = url.search = "";
  if (!/^#\w+=[\da-f]+$/i.test(url.hash)) url.hash = "";
  return url;
}

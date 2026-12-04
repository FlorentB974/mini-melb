export function apiUrl(path) {
  const origin = document.querySelector('meta[name="mini-melb-api-origin"]')?.content;
  return origin ? new URL(path, origin).href : path;
}

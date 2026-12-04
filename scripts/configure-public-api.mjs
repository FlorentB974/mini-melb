import { readFile, writeFile } from 'node:fs/promises';

const originMeta = /(<meta name="mini-melb-api-origin" content=")[^"]*(">)/;

export function configurePublicApiOrigin(html, value) {
  const url = value ? URL.parse(value) : null;
  if (value && (url?.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)) {
    throw new Error('ATLAS_PUBLIC_API_ORIGIN must be an HTTPS origin');
  }
  if (!originMeta.test(html)) throw new Error('The map HTML is missing the public API origin field');
  return html.replace(originMeta, (_, start, end) => `${start}${url?.origin ?? ''}${end}`);
}

if (import.meta.main) {
  const filename = process.argv[2];
  const origin = process.env.ATLAS_PUBLIC_API_ORIGIN;
  if (!filename || !origin) throw new Error('An HTML path and ATLAS_PUBLIC_API_ORIGIN are required to publish');
  const html = await readFile(filename, 'utf8');
  await writeFile(filename, configurePublicApiOrigin(html, origin));
}

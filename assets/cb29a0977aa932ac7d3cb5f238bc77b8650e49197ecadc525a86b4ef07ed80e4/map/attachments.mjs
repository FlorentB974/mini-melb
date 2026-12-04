import { gunzipSync } from 'fflate';

export async function readJsonAttachment(response) {
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Some static hosts serve .json.gz as a file without HTTP content encoding.
  const json = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  return JSON.parse(new TextDecoder().decode(json));
}

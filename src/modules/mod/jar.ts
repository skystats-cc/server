/** A jar is a zip: it starts with "PK\x03\x04" (or "PK\x05\x06" if empty). */
export function looksLikeJar(buf: Buffer) {
  return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5);
}

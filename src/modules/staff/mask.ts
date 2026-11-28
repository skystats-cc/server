// Column values replaced with "•••": hashes, secrets and tokens are never shown, even to staff
const MASKED = /(^|_)(hash|secret|token|password)$|^code$/i;
export const isMaskedColumn = (c: string) => MASKED.test(c);

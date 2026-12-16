import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {readFileSync, writeFileSync, renameSync, rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const file = process.env.POS_CARD || fileURLToPath(new URL('./cartao.key', import.meta.url));
const ttl = 60 * 60;
const secret = () => {
  try {
    const value = readFileSync(file, 'utf8').trim();
    return /^v1:[\w-]{43}$/.test(value) ? Buffer.from(value.slice(3), 'base64url') : null;
  } catch { return null; }
};
const signature = (key, value) => createHmac('sha256', key).update(value).digest('base64url');
const seconds = () => Math.floor(Date.now() / 1000);

export function rotateCardKey() {
  const tmp = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, 'v1:' + randomBytes(32).toString('base64url'), {mode: 0o600, flag: 'wx'});
    renameSync(tmp, file);
  } finally { rmSync(tmp, {force: true}); }
}

export function disableCard() { rmSync(file, {force: true}); }

export function cardTicket() {
  const key = secret();
  if (!key) throw new Error('Cartão desativado. O DEV precisa habilitá-lo.');
  const value = `${seconds() + ttl}-${randomBytes(12).toString('hex')}`;
  return `${value}-${signature(key, value)}`;
}

export function validCardTicket(ticket) {
  const match = /^(\d{10,11}-[a-f0-9]{24})-([\w-]{43})$/.exec(ticket);
  if (!match) return false;
  const expires = Number(match[1].split('-', 1)[0]), now = seconds();
  if (expires <= now || expires > now + ttl) return false;
  const key = secret();
  return !!key && timingSafeEqual(Buffer.from(signature(key, match[1])), Buffer.from(match[2]));
}

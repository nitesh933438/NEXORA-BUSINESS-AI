import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';

function getKey(): Buffer {
  const raw = process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY || '';
  if (!/^[a-fA-F0-9]{64}$/.test(raw)) {
    throw new Error('WHATSAPP_TOKEN_ENCRYPTION_KEY must be a 32-byte (64-character hex) key.');
  }
  return Buffer.from(raw, 'hex');
}

export function encryptSecret(plainText: string): string {
  if (!plainText) throw new Error('Cannot encrypt an empty secret.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(value: string): string {
  if (!value.startsWith(PREFIX)) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Legacy plaintext WhatsApp token found. Re-save the WhatsApp configuration after setting the encryption key.');
    }
    return value;
  }

  const [, version, ivHex, tagHex, cipherHex] = value.split(':');
  if (version !== 'v1' || !ivHex || !tagHex || !cipherHex) {
    throw new Error('Unsupported or malformed encrypted secret.');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(cipherHex, 'hex')), decipher.final()]).toString('utf8');
}

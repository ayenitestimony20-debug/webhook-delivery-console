import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface EncryptedSecret {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
}

function decodeKey(encodedKey: string): Buffer {
  const key = Buffer.from(encodedKey, 'base64');
  if (key.length !== 32) {
    throw new Error('Endpoint secret encryption key must decode to exactly 32 bytes.');
  }
  return key;
}

export function encryptEndpointSecret(secret: string, encodedKey: string): EncryptedSecret {
  const key = decodeKey(encodedKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return { ciphertext, iv, authTag: cipher.getAuthTag() };
}

export function decryptEndpointSecret(value: EncryptedSecret, encodedKey: string): string {
  const key = decodeKey(encodedKey);
  const decipher = createDecipheriv('aes-256-gcm', key, value.iv);
  decipher.setAuthTag(value.authTag);
  const plaintext = Buffer.concat([decipher.update(value.ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}

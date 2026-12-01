/*
 * Encrypted secret store (the AI provider token).
 *
 * Values are encrypted with Electron's safeStorage (OS keychain / DPAPI /
 * libsecret) and written to <userData>/secrets.json. They are never sent to
 * the renderer, never written into repositories and only ever handed to
 * child processes through their environment (not argv, not logs).
 */
import * as fs from 'fs';
import * as path from 'path';

/** Encrypts and decrypts strings (Electron safeStorage, or a test double). */
export interface Cipher {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
}

/** Names of stored secrets. */
export type SecretName = 'aiToken';

/** Encrypted secret storage in the user data folder; values never leave the main process. */
export class Secrets {
  private readonly file: string;
  constructor(dir: string, private readonly cipher: Cipher) { this.file = path.join(dir, 'secrets.json'); }

  /** Read the secrets file. */
  private read(): Record<string, string> {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, string>; } catch { return {}; }
  }
  /** Write the secrets file. */
  private write(data: Record<string, string>): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(data), { mode: 0o600 });
    try { fs.chmodSync(this.file, 0o600); } catch { /* not supported */ }
  }

  /** Is encryption available on this system? */
  available(): boolean {
    try { return this.cipher.isEncryptionAvailable(); } catch { return false; }
  }

  /** Store (or with an empty value, remove) a secret. Refuses to store in plain text. */
  set(name: SecretName, value: string): void {
    const data = this.read();
    if (!value) delete data[name];
    else {
      if (!this.available()) throw new Error('Secure storage is not available on this system (no keychain / secret service), so the token was not saved. Alternatively put the key in OpenWiki\'s own ~/.openwiki/.env and leave the provider on "OpenWiki\'s own configuration".');
      data[name] = this.cipher.encryptString(value).toString('base64');
    }
    this.write(data);
  }

  /** Is a secret stored? */
  has(name: SecretName): boolean { return !!this.read()[name]; }

  /** Decrypted value, main process only. */
  get(name: SecretName): string | null {
    const v = this.read()[name];
    if (!v) return null;
    try { return this.cipher.decryptString(Buffer.from(v, 'base64')); } catch { return null; }
  }
}

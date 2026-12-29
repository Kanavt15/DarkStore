import { hash, verify } from '@node-rs/argon2';

/** Argon2id at the library defaults (19 MiB, 2 passes), which match OWASP's minimum. */
export const hashPassword = (password: string): Promise<string> => hash(password);

export const verifyPassword = (passwordHash: string, password: string): Promise<boolean> =>
  verify(passwordHash, password);

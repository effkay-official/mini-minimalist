import { z } from 'zod';

/**
 * Email is normalized to lowercase before storage, so a login must apply the
 * same transform or it could never match. `.pipe(z.email(...))` runs the
 * format check AFTER the trim/lowercase transform.
 */
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('Provide a valid email address.'));

// bcrypt only uses the first 72 BYTES of input; zod counts characters, so the
// limit is the closest safe multiple the validator can express.
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(72, 'Password must be at most 72 characters.');

export const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Name is required.')
    .max(100, 'Name must be at most 100 characters.'),
  email,
  password,
});

export const loginSchema = z.object({
  email,
  password,
});

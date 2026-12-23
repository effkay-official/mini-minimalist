import { z } from 'zod';
import { email, password, phone, optionalPhone, requiredText } from './common.validators.js';

const name = requiredText(100, 'Name must be at most 100 characters.');

export const registerSchema = z.object({
  name,
  email,
  password,
  // Optional at sign-up. A customer self-registering with no code becomes a
  // PROSPECT; the office verifies the contract before flipping them to ACTIVE.
  customerCode: z.string().trim().max(20).optional(),
  phone: optionalPhone,
});

/**
 * Staff sign-up. Separate from registerSchema because the role is a privilege
 * escalation if a client can pick it, and this endpoint is ADMIN-only - the
 * public register route above can never set a role.
 */
export const createStaffSchema = z.object({
  name,
  email,
  password,
  role: z.enum(['ADMIN', 'DISPATCHER', 'TECHNICIAN']),
  phone: optionalPhone,
  licenseNumber: z.string().trim().max(40).optional(),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required.').max(72),
});

export const updateUserSchema = z
  .object({
    name,
    phone: optionalPhone,
    role: z.enum(['ADMIN', 'DISPATCHER', 'TECHNICIAN', 'CUSTOMER']).optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']).optional(),
    licenseNumber: z.string().trim().max(40).optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'Provide at least one field to update.',
  });

export const listUsersSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  role: z.enum(['ADMIN', 'DISPATCHER', 'TECHNICIAN', 'CUSTOMER']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']).optional(),
  search: z.string().trim().min(2).max(120).optional(),
});

export { name, phone };

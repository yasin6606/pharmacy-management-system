import {z} from 'zod';
import {passwordSchema} from '../../../core/utils/passwordPolicy';

export const loginSchema = z.object({
  body: z.object({
    email: z.string().email('Invalid email format'),
    password: z.string().min(1, 'Password is required').max(128),
  }),
});

export const changePasswordSchema = z.object({
  body: z.object({
    currentPassword: z.string().min(1, 'Current password is required').max(128),
    newPassword: passwordSchema,
  }),
});

export type LoginInput = z.infer<typeof loginSchema>['body'];

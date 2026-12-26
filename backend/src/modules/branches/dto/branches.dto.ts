import { z } from 'zod';

export const createBranchSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, 'Branch name is required'),
    address: z.string().nullable().optional(),
    isWarehouse: z.boolean().default(false),
    hasFranchise: z.boolean().optional(),
  }),
});

export const updateBranchSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, 'Branch name is required').optional(),
    address: z.string().nullable().optional(),
    isWarehouse: z.boolean().optional(),
    hasFranchise: z.boolean().optional(),
  }),
  params: z.object({
    id: z.string().uuid('Invalid branch ID'),
  }),
});

export type CreateBranchInput = z.infer<typeof createBranchSchema>['body'];
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>['body'];

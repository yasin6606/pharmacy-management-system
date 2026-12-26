import {z} from 'zod';

const provider = z.string({required_error: 'Insurance provider is required'}).trim().min(1);

export const validateMemberSchema = z.object({
    body: z.object({
        provider,
        memberId: z.string().optional(),
        code: z.string().optional(),
        nationalId: z.string().optional(),
    }),
});

export const submitClaimSchema = z.object({
    body: z
        .object({
            provider,
            memberId: z.string().optional(),
            lines: z.array(z.object({}).passthrough()).optional(),
        })
        .passthrough(),
});

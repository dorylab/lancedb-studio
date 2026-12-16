import { defineContract, procedure } from '@getdory/app-backend/contract';
import { z } from 'zod';

const table = z.string().min(1).max(512);
const offset = z
    .number()
    .int()
    .min(0)
    .max(2 ** 31 - 1);
const row = z.record(z.string(), z.unknown());
const field = z.object({ name: z.string(), type: z.string(), nullable: z.boolean().optional() });
const version = z.object({ version: z.number(), timestamp: z.string(), total: z.string().nullable() });
const match = z.object({ rowId: z.string(), distance: z.number(), row });
export type Version = z.output<typeof version>;
export type Match = z.output<typeof match>;
export const contract = defineContract({
    listDatasets: procedure({ input: z.object({}), output: z.array(z.string()) }),
    getDatasetPage: procedure({
        input: z.object({ table, offset }),
        output: z.object({
            rows: z.array(row).max(50),
            nextOffset: z.number(),
            hasMore: z.boolean(),
            total: z.number().optional(),
            fields: z.array(field),
            binary: z.string().optional(),
            vector: z.string().optional(),
        }),
    }),
    getRecordDetails: procedure({ input: z.object({ table, offset, columns: z.array(z.string()).min(1).max(512) }), output: row }),
    findSimilar: procedure({ input: z.object({ table, offset }), output: z.array(match).max(10) }),
    getVersions: procedure({ input: z.object({ table }), output: z.array(version) }),
});

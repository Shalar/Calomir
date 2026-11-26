/**
 * Purpose: Runtime schema for the saved instance configuration file.
 * Responsibilities: Define and validate the shape of config.json.
 * Public APIs: instanceConfigSchema, InstanceConfig
 * Dependencies: zod
 * Notes: Setup completion is recorded in the database, not here, so a restored config file
 *        can't skip creating the first admin. `singleUser` is read in stage 2.
 */
import { z } from "zod";

export const instanceConfigSchema = z
  .object({
    version: z.literal(1),
    database: z.object({ url: z.string().min(1) }).strict().optional(),
    singleUser: z
      .object({
        enabled: z.boolean().default(false),
        acknowledgeRisk: z.boolean().default(false),
        allowedNetworks: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
    trustedProxies: z.array(z.string().min(1)).default([]),
  })
  .strict();

export type InstanceConfig = z.infer<typeof instanceConfigSchema>;

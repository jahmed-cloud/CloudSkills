import { z } from 'zod';
export const knowledgeSchema = z.object({
  id: z.string().trim().min(1).max(150),
  kind: z.enum(['pattern', 'module', 'standard']),
  title: z.string().trim().min(1).max(300),
  guidance: z.string().trim().min(1).max(5000),
  source: z.string().trim().min(1).max(500),
  version: z.string().trim().min(1).max(100),
}).strict();

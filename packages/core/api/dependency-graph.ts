import { z } from "zod";

// GET /api/issues/dependency-graph. Lenient like the other issue schemas: a
// newer or older server must not blank the whole page over one odd field.

export const DependencyNodeSchema = z
  .object({
    id: z.string().min(1),
    identifier: z.string().min(1),
    title: z.string().default("").catch(""),
    status: z.string().default("todo").catch("todo"),
    priority: z.string().default("none").catch("none"),
    assignee_type: z.string().nullable().default(null).catch(null),
    assignee_id: z.string().nullable().default(null).catch(null),
    project_id: z.string().nullable().default(null).catch(null),
    parent_issue_id: z.string().nullable().default(null).catch(null),
    stage: z.number().nullable().default(null).catch(null),
    closed: z.boolean().default(false).catch(false),
    hidden_blocker_count: z.number().int().nonnegative().default(0).catch(0),
  })
  .loose();

export const DependencyEdgeSchema = z
  .object({
    issue_id: z.string().min(1),
    blocker_issue_id: z.string().min(1),
    via: z.string().default("manual").catch("manual"),
  })
  .loose();

export const DependencyGraphSchema = z
  .object({
    nodes: z.array(DependencyNodeSchema).default([]),
    edges: z.array(DependencyEdgeSchema).default([]),
    truncated: z.boolean().default(false).catch(false),
  })
  .loose();

export type DependencyNode = z.infer<typeof DependencyNodeSchema>;
export type DependencyEdge = z.infer<typeof DependencyEdgeSchema>;
export type DependencyGraph = z.infer<typeof DependencyGraphSchema>;

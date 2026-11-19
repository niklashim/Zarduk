import { z } from "zod";
import type { Store } from "./store.js";
import {
  agentInstance,
  instanceDefinition,
  fail,
  newId,
} from "./organization.js";
import { containsSecrets } from "../../../packages/shared/src/secrets.js";
import type {
  InstructionDocument,
  InstructionRevision,
} from "../../../packages/shared/src/instructions.js";

const proposalSchema = z
  .object({
    baseTemplateId: z.string().min(1),
    markdown: z
      .string()
      .min(1)
      .max(50000)
      .refine((s) => s.trim().length > 0),
    reason: z.string().trim().min(1).max(1000),
    restoresRevisionId: z.string().optional(),
  })
  .strict();
export function instructionHistory(store: Store, instanceId: string) {
  return store
    .records<InstructionRevision>("instruction_revision")
    .filter((r) => r.instanceId === instanceId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function instructionDocument(
  store: Store,
  instanceId: string,
): Promise<InstructionDocument> {
  const { template } = agentInstance(store, instanceId, false);
  const effective = await instanceDefinition(store, instanceId);
  return {
    instanceId,
    templateId: template.id,
    version: template.version,
    markdown: template.instructions,
    effectiveInstructions: effective.instructions,
    projectAgentIds: effective.projectAgentIds || [],
    history: instructionHistory(store, instanceId),
  };
}
export function proposeInstructions(
  store: Store,
  instanceId: string,
  raw: unknown,
) {
  const input = proposalSchema.parse(raw);
  const { template } = agentInstance(store, instanceId, false);
  if (input.baseTemplateId !== template.id)
    fail(
      "Instructions changed since you opened the editor. Reload before proposing.",
      409,
    );
  if (containsSecrets(input.markdown + "\n" + input.reason))
    fail("Instructions must not contain secrets");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input.markdown))
    fail("Instructions contain unsupported control characters");
  if (input.markdown === template.instructions)
    fail("There are no instruction changes to review");
  if (input.restoresRevisionId) {
    const previous = instructionHistory(store, instanceId).find(
      (r) => r.id === input.restoresRevisionId && r.status === "approved",
    );
    if (!previous || previous.before !== input.markdown)
      fail(
        "Rollback must restore a previous approved revision's original instructions",
      );
  }
  const revision: InstructionRevision = {
    id: newId("revision"),
    instanceId,
    baseTemplateId: template.id,
    baseVersion: template.version,
    before: template.instructions,
    markdown: input.markdown,
    reason: input.reason,
    status: "pending",
    proposedBy: "local_owner",
    createdAt: new Date().toISOString(),
    ...(input.restoresRevisionId
      ? { restoresRevisionId: input.restoresRevisionId }
      : {}),
  };
  store.db.exec("BEGIN IMMEDIATE");
  try {
    store.saveRecord("instruction_revision", revision);
    store.event(
      null,
      "instructions.proposed",
      `local_owner proposed ${revision.id} for ${instanceId}: ${input.reason}`,
    );
    store.db.exec("COMMIT");
  } catch (e) {
    store.db.exec("ROLLBACK");
    throw e;
  }
  return revision;
}
export function decideInstructions(
  store: Store,
  instanceId: string,
  revisionId: string,
  raw: unknown,
) {
  const { approve } = z.object({ approve: z.boolean() }).strict().parse(raw);
  const original =
    instructionHistory(store, instanceId).find((r) => r.id === revisionId) ||
    fail("Revision not found", 404);
  // Retried decisions are idempotent. A conflicting decision never changes history.
  const desired = approve ? "approved" : "rejected";
  if (original.status === desired) return original;
  if (original.status !== "pending")
    fail("This proposal already has a decision", 409);
  const { instance, template } = agentInstance(store, instanceId, false);
  if (approve && template.id !== original.baseTemplateId)
    fail(
      "This proposal is stale. Create a new proposal from the current instructions.",
      409,
    );
  const now = new Date().toISOString();
  const revision: InstructionRevision = {
    ...original,
    status: desired,
    decidedAt: now,
    decidedBy: "local_owner",
  };
  store.db.exec("BEGIN IMMEDIATE");
  try {
    if (approve) {
      // Fork for this instance only. Other instances and task assignment snapshots stay bound to their versions.
      const id = newId("template");
      const version = `owner-${revision.id.slice(-12)}`;
      store.saveRecord("template", {
        ...template,
        id,
        version,
        instructions: original.markdown,
        createdAt: now,
      });
      store.saveRecord("instance", {
        ...instance,
        templateId: id,
        updatedAt: now,
      });
      revision.templateId = id;
      revision.version = version;
    }
    store.saveRecord("instruction_revision", revision);
    store.event(
      null,
      `instructions.${desired}`,
      `local_owner ${desired} ${revision.id} for ${instanceId}; future assignments only`,
    );
    store.db.exec("COMMIT");
  } catch (e) {
    store.db.exec("ROLLBACK");
    throw e;
  }
  return revision;
}

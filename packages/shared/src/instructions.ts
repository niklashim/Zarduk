export type InstructionRevision = {
  id: string;
  instanceId: string;
  baseTemplateId: string;
  baseVersion: string;
  before: string;
  markdown: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  proposedBy: "local_owner";
  createdAt: string;
  decidedBy?: "local_owner";
  decidedAt?: string;
  templateId?: string;
  version?: string;
  restoresRevisionId?: string;
};
export type InstructionDocument = {
  instanceId: string;
  templateId: string;
  version: string;
  markdown: string;
  effectiveInstructions: string;
  projectAgentIds: string[];
  history: InstructionRevision[];
};

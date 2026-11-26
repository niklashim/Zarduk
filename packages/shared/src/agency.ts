export const agencyCategories: Record<
  string,
  { label: string; purpose: string }
> = {
  local: {
    label: "Local (compact)",
    purpose:
      "Short profiles sized for local models, leaving the context window for your files.",
  },
  tiny: {
    label: "Tiny (very small models)",
    purpose:
      "Very short, step-by-step profiles for 0.5B–3B models with 4–8K context: chat, routing and read-only Ollama analysis.",
  },
  academic: {
    label: "Academic",
    purpose: "Research methods, teaching, and academic writing.",
  },
  design: {
    label: "Design",
    purpose: "User experience, interfaces, visual identity, and accessibility.",
  },
  engineering: {
    label: "Engineering",
    purpose: "Software, architecture, infrastructure, and developer tooling.",
  },
  finance: {
    label: "Finance",
    purpose: "Financial analysis, reporting, and planning.",
  },
  "game-development": {
    label: "Game Development",
    purpose: "Game systems, engines, worlds, and gameplay.",
  },
  gis: {
    label: "GIS",
    purpose: "Maps, geospatial data, and spatial analysis.",
  },
  healthcare: {
    label: "Healthcare",
    purpose: "Healthcare workflows, documentation, and domain analysis.",
  },
  marketing: {
    label: "Marketing",
    purpose: "Content, brand strategy, audiences, and growth.",
  },
  "paid-media": {
    label: "Paid Media",
    purpose: "Advertising campaigns, targeting, and performance analysis.",
  },
  product: {
    label: "Product",
    purpose: "Product strategy, discovery, prioritization, and roadmaps.",
  },
  "project-management": {
    label: "Project Management",
    purpose: "Planning, coordination, delivery, and studio operations.",
  },
  research: {
    label: "Research",
    purpose: "Investigation, evidence gathering, and synthesis.",
  },
  sales: {
    label: "Sales",
    purpose: "Sales strategy, accounts, outreach, and enablement.",
  },
  security: {
    label: "Security",
    purpose: "Security reviews, threat analysis, and defensive planning.",
  },
  "spatial-computing": {
    label: "Spatial Computing",
    purpose: "XR, immersive interfaces, and spatial experiences.",
  },
  specialized: {
    label: "Specialized",
    purpose: "Specialist workflows and industry-specific expertise.",
  },
  support: {
    label: "Support",
    purpose: "Customer support, documentation, reliability, and operations.",
  },
  testing: {
    label: "Testing",
    purpose: "Quality assurance, test strategy, performance, and validation.",
  },
};
export const agencyCategoryLabel = (category: string) =>
  agencyCategories[category]?.label || category;
import type { AgentTemplate, AgentInstance } from "./organization.js";
export function currentLibraryTemplates(
  templates: AgentTemplate[],
  instances: AgentInstance[],
) {
  const used = new Set(
    instances.filter((a) => !a.removedAt).map((a) => a.templateId),
  );
  const latest = new Map<string, AgentTemplate>();
  const key = (t: AgentTemplate) => `${t.source?.repository}/${t.source?.path}`;
  for (const t of templates)
    if (t.id.startsWith("agency_") && t.source) {
      const old = latest.get(key(t));
      if (!old || t.createdAt > old.createdAt) latest.set(key(t), t);
    }
  return templates.filter((t) =>
    t.retired
      ? false
      : t.version.startsWith("owner-")
        ? used.has(t.id)
        : !t.id.startsWith("agency_") ||
          !t.source ||
          latest.get(key(t))?.id === t.id,
  );
}
export type AgencyImportJob = {
  id: string;
  revision: string;
  state: "running" | "completed" | "partial" | "interrupted";
  total: number;
  processed: number;
  imported: number;
  existing: number;
  sanitized: number;
  failures: { path: string; error: string }[];
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

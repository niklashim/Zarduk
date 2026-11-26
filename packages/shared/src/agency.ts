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
const disciplineAccents: Record<string, string> = {
  local: "#8fb4e8",
  tiny: "#9fc7b0",
  academic: "#d6b37a",
  design: "#f093c6",
  engineering: "#efbc72",
  finance: "#86c98f",
  "game-development": "#71d6bd",
  gis: "#7fc4a4",
  healthcare: "#e89a9a",
  marketing: "#f2a36b",
  "paid-media": "#e6c35c",
  product: "#b7a4f0",
  "project-management": "#c5a0ff",
  research: "#8cc6e8",
  sales: "#f2d77d",
  security: "#e8857a",
  "spatial-computing": "#a0d8f0",
  specialized: "#c9b28f",
  support: "#9ad0c2",
  testing: "#8cbbf8",
};
/**
 * Accent for an agent, from its discipline rather than its stored legacy role.
 * Unknown disciplines get a stable colour from their name.
 */
export function disciplineAccent(
  agent: { baseRole?: string | null; discipline?: string | null },
  fallback = "#a786d6",
) {
  if (isCoordinator(agent)) return coordinatorAccent;
  const d = (agent.discipline || "").toLowerCase().replace(/\s+/g, "-");
  if (disciplineAccents[d]) return disciplineAccents[d];
  if (!d) return fallback;
  let hash = 0;
  for (const c of d) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return Object.values(disciplineAccents)[
    hash % Object.values(disciplineAccents).length
  ];
}
/** "Coordinator", or the discipline label ("Engineering", "Testing", …). */
export function agentRoleLabel(agent: {
  baseRole?: string | null;
  discipline?: string | null;
}) {
  if (isCoordinator(agent)) return "Coordinator";
  return agent.discipline
    ? agencyCategoryLabel(agent.discipline)
    : "Specialist";
}
import { coordinatorAccent, isCoordinator } from "./devs.js";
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

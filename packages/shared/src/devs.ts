/** Stable product roles. Project files, models and tools are deliberately separate. */
export const devIds = [
  "dev_manager",
  "dev_gameplay",
  "dev_world",
  "dev_character",
  "dev_qa",
  "dev_art",
  "dev_audio",
] as const;
export type DevId = (typeof devIds)[number];
export const devRoles: {
  id: DevId;
  name: string;
  specialty: string;
  accent: string;
  readOnly: boolean;
}[] = [
  {
    id: "dev_manager",
    name: "Project Manager",
    specialty: "Planning, routing, priorities and coordination",
    accent: "#c5a0ff",
    readOnly: true,
  },
  {
    id: "dev_gameplay",
    name: "Gameplay Dev",
    specialty: "GDScript, interactions, inventory, player systems and saves",
    accent: "#efbc72",
    readOnly: false,
  },
  {
    id: "dev_world",
    name: "World Dev",
    specialty: "Scenes, architecture, navigation and procedural environments",
    accent: "#71d6bd",
    readOnly: false,
  },
  {
    id: "dev_character",
    name: "Character Dev",
    specialty:
      "NPC behavior, dialogue, state machines and animation integration",
    accent: "#f093c6",
    readOnly: false,
  },
  {
    id: "dev_qa",
    name: "QA Dev",
    specialty: "Headless Godot validation, regression checks and reports",
    accent: "#8cbbf8",
    readOnly: true,
  },
  {
    id: "dev_art",
    name: "Art Dev",
    specialty: "Shaders, materials, sprite integration and asset pipelines",
    accent: "#be95f4",
    readOnly: false,
  },
  {
    id: "dev_audio",
    name: "Audio Dev",
    specialty: "Audio buses, triggers, ambience and sound integration",
    accent: "#f2d77d",
    readOnly: false,
  },
];
export const legacyDevMap: Record<string, DevId> = {
  room_gameplay: "dev_gameplay",
  room_world: "dev_world",
  room_characters: "dev_character",
  room_character: "dev_character",
  room_qa: "dev_qa",
  room_art_audio: "dev_art",
  room_art: "dev_art",
  room_audio: "dev_audio",
  room_release: "dev_manager",
  local_coder: "dev_gameplay",
};
export function canonicalDev(id?: string): DevId {
  return devIds.includes(id as DevId)
    ? (id as DevId)
    : legacyDevMap[id || ""] || "dev_gameplay";
}
export function projectRoles(id: string): DevId[] {
  return id === "room_art_audio"
    ? ["dev_art", "dev_audio"]
    : [canonicalDev(id)];
}

/**
 * What an agent does, independent of the archived Godot role it is stored
 * under. `baseRole` stays in saved data for compatibility (existing databases
 * hold these values), but outside the legacy Godot setup only one distinction
 * matters: coordinators plan and delegate, specialists execute.
 */
export type AgentKind = "coordinator" | "specialist";
/** Stored `baseRole` for each kind on new templates (legacy enum values). */
export const storedRoleFor: Record<AgentKind, DevId> = {
  coordinator: "dev_manager",
  specialist: "dev_gameplay",
};
type HasRole = { baseRole?: string | null } | null | undefined;
export function agentKind(agent: HasRole): AgentKind {
  return agent?.baseRole === "dev_manager" ? "coordinator" : "specialist";
}
export function isCoordinator(agent: HasRole) {
  return agentKind(agent) === "coordinator";
}
/** Accent shared by every coordinator, legacy or not. */
export const coordinatorAccent = "#c5a0ff";

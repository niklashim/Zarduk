import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
  AgentDefinition,
  Project,
} from "../../../packages/shared/src/types.js";

export async function discoverProjectAgents(
  project: Project,
): Promise<AgentDefinition[]> {
  const root = project.agentSource || project.path;
  let text: string;
  try {
    text = await readFile(path.join(root, "AGENTS.md"), "utf8");
  } catch {
    return [
      {
        id: "local_coder",
        description: "General sandbox coding",
        instructions:
          "Make only the requested sandbox changes. Do not spawn agents.",
        source: "Built-in fallback; no AGENTS.md found",
        discovered: false,
        readOnly: false,
      },
    ];
  }
  if (text.length > 100000) throw new Error("AGENTS.md exceeds 100 KB limit");
  const matches = [
    ...text.matchAll(
      /^\|\s*`?([a-z][a-z0-9_]{1,79})`?\s*\|\s*(.+?)\s*\|\s*$/gm,
    ),
  ];
  const agents: AgentDefinition[] = [];
  for (const match of matches.slice(0, 24)) {
    const [, id, description] = match;
    if (agents.some((a) => a.id === id)) continue;
    let instructions = description;
    const source = path.join(root, "agent_setup", "agents", `${id}.toml`);
    try {
      const toml = await readFile(source, "utf8");
      if (toml.length > 30000)
        throw new Error("Agent definition exceeds 30 KB");
      // Parse the deliberately narrow name/description/triple-quoted instruction
      // format. Never evaluate TOML or execute discovered configuration.
      instructions =
        toml
          .match(/developer_instructions\s*=\s*"""([\s\S]*?)"""/)?.[1]
          ?.trim() || description;
    } catch {
      /* Missing specialist file: retain the AGENTS.md table role. */
    }
    agents.push({
      id,
      description,
      instructions,
      source: `${root}/AGENTS.md → agent_setup/agents/${id}.toml`,
      discovered: true,
      readOnly:
        id === "room_qa" ||
        /no implementation edits|read.only/i.test(description),
    });
  }
  return agents.length
    ? agents
    : [
        {
          id: "local_coder",
          description: "Project coder",
          instructions: "Follow the project instructions. Do not spawn agents.",
          source: `${root}/AGENTS.md (no specialist table)`,
          discovered: false,
          readOnly: false,
        },
      ];
}

import { devRoles, projectRoles } from "../../../packages/shared/src/devs.js";
import { config } from "./config.js";
/**
 * The seven archived Godot roles as executor slots. Only the legacy Godot
 * setup (LEGACY_GODOT=true) maps a project's AGENTS.md specialist table and
 * agent_setup/agents/*.toml files onto them; other installs use AGENTS.md as
 * plain project guidance (see instanceDefinition) and saved agent profiles.
 */
export async function discoverAgents(
  project: Project,
): Promise<AgentDefinition[]> {
  const projectAgents = config.legacyGodot
    ? await discoverProjectAgents(project)
    : [];
  return devRoles.map((role) => {
    const matches = projectAgents.filter((a) =>
      projectRoles(a.id).includes(role.id),
    );
    return {
      id: role.id,
      name: role.name,
      specialty: role.specialty,
      accent: role.accent,
      description: role.specialty,
      readOnly: role.readOnly || matches.some((a) => a.readOnly),
      instructions: [
        role.specialty,
        ...matches.map(
          (a) => `Project configuration ${a.id}:\n${a.instructions}`,
        ),
      ].join("\n\n"),
      source: matches.length
        ? matches.map((a) => a.source).join("; ")
        : "Built-in canonical Dev role",
      discovered: matches.some((a) => a.discovered),
      projectAgentIds: matches.filter((a) => a.discovered).map((a) => a.id),
      capabilities: {
        coding: !role.readOnly,
        validation: role.id === "dev_qa",
        imageGeneration: false,
        audioGeneration: false,
      },
    };
  });
}

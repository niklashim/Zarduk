import type { DevId } from "./devs.js";

export const godotStudioTeam: { path: string; role: DevId }[] = [
  {
    path: "project-management/project-management-project-shepherd.md",
    role: "dev_manager",
  },
  { path: "game-development/game-designer.md", role: "dev_character" },
  {
    path: "game-development/godot/godot-gameplay-scripter.md",
    role: "dev_gameplay",
  },
  { path: "game-development/level-designer.md", role: "dev_world" },
  { path: "game-development/technical-artist.md", role: "dev_art" },
  { path: "design/design-ui-designer.md", role: "dev_art" },
  { path: "game-development/godot/godot-shader-developer.md", role: "dev_art" },
  { path: "game-development/game-audio-engineer.md", role: "dev_audio" },
  { path: "testing/testing-evidence-collector.md", role: "dev_qa" },
];

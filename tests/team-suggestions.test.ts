import { expect, it } from "vitest";
import { suggestTeam } from "../apps/server/src/team-suggestions.js";

it("suggests compact agents from a project's marker files", () => {
  expect(
    suggestTeam({
      files: ["package.json", "Dockerfile", "docs", "src"],
      dependencies: ["react", "express", "jsonwebtoken"],
      workflows: true,
    }),
  ).toEqual([
    { key: "frontend_developer", reason: "package.json uses react" },
    { key: "ui_designer", reason: "react user interface" },
    { key: "backend_developer", reason: "uses express" },
    { key: "devops_engineer", reason: "has dockerfile" },
    { key: "technical_writer", reason: "has a docs site or docs folder" },
    { key: "security_reviewer", reason: "handles authentication" },
  ]);
  expect(
    suggestTeam({
      files: ["go.mod", "main.go"],
      dependencies: [],
      workflows: false,
    }),
  ).toEqual([{ key: "backend_developer", reason: "Go module" }]);
  expect(
    suggestTeam({ files: ["notes.txt"], dependencies: [], workflows: false }),
  ).toEqual([]);
});

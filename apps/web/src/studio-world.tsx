import { ownsManagerActivity } from "../../../packages/shared/src/context.js";
import {
  departmentOf,
  instanceOf,
} from "../../../packages/shared/src/context.js";
import type { OpenCodeStatus } from "./opencode-connection.js";
import { AgentModelSelect } from "./agent-model-select.js";
import { taskStateLabel } from "./task-metrics.js";
import { LocalModelSelect } from "./local-model-select.js";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  ClipboardList,
  Clock3,
  Cloud,
  Cpu,
  FileCode2,
  MessageCircle,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type {
  AgentDefinition,
  Health,
  Snapshot,
  StudioEvent,
  Task,
} from "../../../packages/shared/src/types.js";
import {
  devRoles,
  canonicalDev,
  type DevId,
} from "../../../packages/shared/src/devs.js";
import {
  characterTarget,
  desks,
  devActivity,
  serverStations,
  officeHomes,
  cloudApprovalTargets,
} from "../../../packages/shared/src/world-state.js";
import { studioRequest } from "./director.js";
import {
  ApprovalRequest,
  CloudTaskControls,
  SpecialistPlan,
} from "./workflow.js";
import "./studio-world.css";

const colors: Record<string, string> = {
  idle: "#a9a0bd",
  draft: "#a9a0bd",
  queued: "#d6b071",
  waiting_dependency: "#dda266",
  awaiting_approval: "#efbc72",
  connecting: "#8cbbf8",
  running: "#73e1b0",
  preparing: "#8cbbf8",
  validating: "#83cafa",
  completed: "#87daa4",
  failed: "#f18a9d",
  interrupted: "#f18a9d",
  cancelled: "#aaa2bc",
  blocked: "#efbc72",
};
const stateLabel = (s: string) => s.replaceAll("_", " ");
function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}
function Elapsed({ task }: { task: Task }) {
  const now = useNow();
  if (!task.startedAt) return <span>Not started</span>;
  const secs = Math.max(
    0,
    Math.floor(
      ((task.finishedAt ? Date.parse(task.finishedAt) : now) -
        Date.parse(task.startedAt)) /
        1000,
    ),
  );
  return (
    <span>
      {Math.floor(secs / 60)}m {secs % 60}s
    </span>
  );
}
function Interactive({
  label,
  onClick,
  children,
  className = "",
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={label}
      className={`world-hotspot ${className}`}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <title>{label}</title>
      {children}
    </g>
  );
}
const sprite = [
  ".....hhhhhh.....",
  "....hhhhhhhh....",
  "...hhhhhhhhhh...",
  "...hssssssssh...",
  "..HhssessesshH..",
  "..HHssssssssHH..",
  "...hssssssssh...",
  "....ssssssss....",
  ".....ssssss.....",
  "....cccccccc....",
  "...cccccccccc...",
  "..ssccccccccss..",
  "..ssccccccccss..",
  "....ccppcc......",
  "....cccccc......",
  "....bbbbbb......",
  "....bbbbbb......",
  "....bb..bb......",
  "....bb..bb......",
  "...kkk..kkk.....",
];
const CharacterSprite = memo(function CharacterSprite({
  id,
  phase,
}: {
  id: DevId;
  phase: string;
}) {
  const role = devRoles.find((d) => d.id === id)!;
  const hair: Record<DevId, string> = {
    dev_manager: "#372738",
    dev_gameplay: "#694330",
    dev_world: "#509eaa",
    dev_character: "#ce69a5",
    dev_qa: "#df9b4b",
    dev_art: "#a693d5",
    dev_audio: "#4a354d",
  };
  const palette: Record<string, string> = {
    h: hair[id],
    s: id === "dev_audio" ? "#b97f64" : "#f1c291",
    e: "#362d40",
    c: role.accent,
    p: "#463355",
    b: "#3b354b",
    k: "#262334",
    H: "#5d4d73",
  };
  return (
    <g
      className={`pixel-person ${phase === "running" || phase === "validating" || phase === "preparing" ? "person-working" : phase === "idle" ? "person-idle" : phase === "completed" ? "person-success" : ""}`}
      transform="translate(-24 -60)"
    >
      {sprite.flatMap((line, y) =>
        [...line].map((p, x) =>
          p === "." ? null : (
            <rect
              key={`${x}-${y}`}
              x={x * 3}
              y={y * 3}
              width="3"
              height="3"
              fill={palette[p]}
            />
          ),
        ),
      )}
      {id === "dev_qa" && (
        <g fill="#604774">
          <rect x="14" y="12" width="9" height="9" />
          <rect x="26" y="12" width="9" height="9" />
          <rect x="23" y="15" width="3" height="3" />
        </g>
      )}
      {id === "dev_art" && (
        <g fill="#7a548e">
          <rect x="9" y="0" width="30" height="6" />
          <rect x="12" y="-3" width="21" height="3" />
        </g>
      )}
      {id === "dev_manager" && <path d="M19 32h10v5H19z" fill="#edca86" />}
      {["dev_world", "dev_audio", "dev_character"].includes(id) && (
        <g fill={role.accent}>
          <rect x="6" y="12" width="3" height="12" />
          <rect x="39" y="12" width="3" height="12" />
          <rect x="12" y="0" width="24" height="3" />
        </g>
      )}
    </g>
  );
});
function agentActivity(
  agent: AgentDefinition,
  tasks: Task[],
  now: number,
  managerActivity?: string | null,
) {
  const role = canonicalDev(agent.baseRole || agent.id);
  const own = tasks.map((t) => ({ ...t, agentId: role }));
  const activity = devActivity(role, own, now);
  const originalTask = activity.task
    ? tasks.find((t) => t.id === activity.task!.id)
    : undefined;
  if (ownsManagerActivity(agent.id, managerActivity))
    return {
      ...activity,
      state: managerActivity?.startsWith("local preparation")
        ? "preparing"
        : "running",
      task: originalTask,
    };
  return agent.enabled === false &&
    !["connecting", "running", "validating"].includes(activity.state)
    ? { ...activity, task: originalTask, state: "disabled" }
    : { ...activity, task: originalTask };
}
function DevActor({
  id,
  instance,
  activity,
  managerActivity,
  managerGateway,
  onClick,
  onRemove,
  home,
  approvalTarget,
}: {
  id: DevId;
  instance: AgentDefinition;
  activity: ReturnType<typeof agentActivity>;
  managerActivity?: string | null;
  managerGateway?: boolean;
  onClick: () => void;
  onRemove: () => void;
  home: { x: number; y: number };
  approvalTarget?: { x: number; y: number };
}) {
  const managerBusy = ownsManagerActivity(instance.id, managerActivity);
  const phase = managerBusy
    ? managerActivity?.startsWith("local preparation")
      ? "preparing"
      : "running"
    : instance.enabled === false &&
        !["connecting", "running", "validating"].includes(activity.state)
      ? "disabled"
      : activity.state;
  const task = activity.task;
  const moving = [
    "connecting",
    "running",
    "validating",
    "awaiting_approval",
    "preparing",
  ].includes(phase);
  const target = managerBusy
    ? managerGateway
      ? serverStations.opencode
      : serverStations.ollama
    : phase === "awaiting_approval" &&
        (task?.provider === "cloud" || task?.approvalType === "manager")
      ? approvalTarget || home
      : moving
        ? characterTarget(id, task, phase)
        : home;
  const [position, setPosition] = useState(home);
  const pos = useRef(home);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      pos.current = target;
      setPosition(target);
      return;
    }
    if (pos.current.x === target.x && pos.current.y === target.y) return;
    const start = performance.now(),
      from = pos.current;
    let frame = 0;
    function move(t: number) {
      const ratio = Math.min(1, (t - start) / 1100);
      const eased = ratio * ratio * (3 - 2 * ratio);
      const next = {
        x: from.x + (target.x - from.x) * eased,
        y: from.y + (target.y - from.y) * eased,
      };
      pos.current = next;
      setPosition(next);
      if (ratio < 1) frame = requestAnimationFrame(move);
    }
    frame = requestAnimationFrame(move);
    return () => cancelAnimationFrame(frame);
  }, [target.x, target.y]);
  const role = devRoles.find((d) => d.id === id)!;
  return (
    <g
      transform={`translate(${position.x} ${position.y})`}
      data-dev={instance.id}
      data-state={phase}
      data-target-x={target.x}
      data-target-y={target.y}
    >
      <Interactive
        label={`Inspect ${instance.id}`}
        onClick={onClick}
        className="dev-character"
      >
        <rect
          className="actor-hit"
          x="-66"
          y="-93"
          width="136"
          height="127"
          rx="6"
          fill="transparent"
        />
        <ellipse cx="1" cy="2" rx="27" ry="7" fill="#171322" opacity=".45" />
        <CharacterSprite id={id} phase={phase} />
        <g className="actor-name">
          <rect
            x="-65"
            y="-91"
            width="130"
            height="21"
            rx="3"
            fill="#241c35"
            stroke={role.accent}
            strokeWidth="2"
          />
          <text
            x="0"
            y="-77"
            textAnchor="middle"
            fill="#f5e9ff"
            fontSize="11"
            fontWeight="700"
          >
            {(instance.id === id ? id : instance.name || instance.id).slice(
              0,
              23,
            )}
          </text>
        </g>
        <rect
          x="-56"
          y="9"
          width="112"
          height="21"
          rx="3"
          fill="#241c35"
          stroke="#665070"
        />
        <rect
          x="-46"
          y="17"
          width="5"
          height="5"
          fill={colors[phase] || role.accent}
        />
        <text
          x="5"
          y="24"
          textAnchor="middle"
          fill={colors[phase] || "#d9c8e4"}
          fontSize="10"
        >
          {managerBusy ? "routing / planning" : stateLabel(phase)}
        </text>
        {[
          "queued",
          "waiting_dependency",
          "awaiting_approval",
          "failed",
          "interrupted",
        ].includes(phase) && (
          <g className="task-bubble">
            <path
              d="M26 -67h26v22H38l-8 8v-8h-4z"
              fill={colors[phase]}
              stroke="#32243c"
              strokeWidth="3"
            />
            <text
              x="39"
              y="-51"
              textAnchor="middle"
              fill="#2b2031"
              fontWeight="bold"
              fontSize="14"
            >
              {phase === "waiting_dependency"
                ? "…"
                : phase === "queued"
                  ? "＋"
                  : "!"}
            </text>
          </g>
        )}
      </Interactive>
      <g transform="translate(60 -94)">
        <Interactive
          label={`Remove ${instance.name} from room`}
          onClick={onRemove}
          className="world-agent-remove"
        >
          <rect
            x="-12"
            y="-12"
            width="24"
            height="24"
            rx="3"
            fill="#3c293f"
            stroke="#cc9cb8"
            strokeWidth="2"
          />
          <path d="M-4-4l8 8m0-8l-8 8" stroke="#f9d9e6" strokeWidth="2" />
          <title>Remove from room; task history is kept</title>
        </Interactive>
      </g>
    </g>
  );
}
function Desk({ id }: { id: DevId }) {
  const { x, y } = desks[id];
  const role = devRoles.find((d) => d.id === id)!;
  return (
    <g transform={`translate(${x - 64} ${y - 2})`}>
      <rect x="0" y="55" width="154" height="13" fill="#211b30" opacity=".45" />
      <rect x="13" y="10" width="8" height="51" fill="#493144" />
      <rect x="132" y="13" width="8" height="48" fill="#493144" />
      <rect x="20" y="19" width="116" height="9" fill="#664151" />
      <path
        d="M0 0h138l18 13H18z"
        fill="#b77c64"
        stroke="#4c3346"
        strokeWidth="3"
      />
      <path d="M18 13h138v10H18z" fill="#80505a" />
      <rect
        x="75"
        y="-47"
        width="56"
        height="42"
        fill="#29263d"
        stroke="#a294b5"
        strokeWidth="3"
      />
      <rect x="81" y="-41" width="44" height="30" fill="#252944" />
      <rect x="96" y="-5" width="8" height="9" fill="#322a43" />
      <rect x="88" y="2" width="26" height="4" fill="#322a43" />
      <text
        x="103"
        y="-21"
        fill={role.accent}
        fontSize="18"
        fontFamily="monospace"
        textAnchor="middle"
      >
        {id === "dev_qa"
          ? "✓"
          : id === "dev_manager"
            ? "♛"
            : id === "dev_audio"
              ? "♫"
              : id === "dev_art"
                ? "✦"
                : "‹/›"}
      </text>
      <rect x="58" y="5" width="35" height="5" fill="#493e56" />
      <rect x="116" y="4" width="17" height="9" fill="#454258" />
      <rect x="25" y="-6" width="11" height="15" fill={role.accent} />
      <rect
        x="36"
        y="-3"
        width="5"
        height="8"
        fill="none"
        stroke={role.accent}
        strokeWidth="3"
      />
      <rect x="21" y="9" width="22" height="3" fill="#765064" />
      {id === "dev_art" && (
        <g>
          <rect x="45" y="-12" width="18" height="17" fill="#e1b582" />
          {["#cf739e", "#7dc2be", "#efd082"].map((c, i) => (
            <rect key={c} x={47 + i * 5} y="-9" width="4" height="4" fill={c} />
          ))}
        </g>
      )}
      {id === "dev_audio" && (
        <g fill="#31293d">
          <rect x="56" y="-37" width="15" height="35" />
          <rect x="61" y="-30" width="5" height="5" fill="#a68dce" />
          <rect x="60" y="-17" width="7" height="9" fill="#151421" />
        </g>
      )}
    </g>
  );
}
function Scene({
  boardTasks,
  activities,
  agents,
  globalTasks,
  roomName,
  health,
  gateway,
  gatewayError,
  onDev,
  onRemove,
  onStation,
  onBoard,
  managerActivity,
  now,
}: {
  boardTasks: Task[];
  activities: Map<string, ReturnType<typeof agentActivity>>;
  globalTasks: Task[];
  agents: AgentDefinition[];
  roomName: string;
  health?: Health;
  gateway?: OpenCodeStatus;
  gatewayError: string;
  onDev: (id: string) => void;
  onRemove: (id: string) => void;
  onStation: (id: string) => void;
  onBoard: () => void;
  managerActivity?: string | null;
  now: number;
}) {
  const infrastructure = roomName === "DevOps & Infrastructure";
  const homes = officeHomes(agents);
  const approvalTargets = cloudApprovalTargets(
    agents
      .filter((a) => {
        const activity = activities.get(a.id)!;
        return (
          activity.state === "awaiting_approval" &&
          (activity.task?.provider === "cloud" ||
            activity.task?.approvalType === "manager")
        );
      })
      .map((a) => a.id),
    homes,
  );
  const managerGateway = health?.opencode.backend === "opencode-v2";
  const managerLocal =
    !managerActivity?.startsWith("codex routing") &&
    !managerActivity?.startsWith("codex manager chat") &&
    (!!managerActivity?.startsWith("local preparation") ||
      !!managerActivity?.startsWith("local epic review") ||
      !!managerActivity?.startsWith("local manager chat") ||
      !managerGateway ||
      gateway?.managerModel === "local" ||
      !!(gateway?.managerLocalFallback && gateway.managerCooldown.until > now));
  const coding =
    (managerGateway && !managerLocal && !!managerActivity) ||
    globalTasks.some(
      (t) =>
        ["connecting", "running"].includes(t.state) &&
        t.executionTool === "opencode",
    );
  const local =
    globalTasks.some(
      (t) =>
        ["connecting", "running"].includes(t.state) && t.provider === "local",
    ) ||
    (managerLocal &&
      !!managerActivity &&
      /planning|routing|preparation|manager chat|epic review/i.test(
        managerActivity,
      ));
  const cloudRunning = globalTasks.some(
    (t) =>
      t.provider === "cloud" && ["connecting", "running"].includes(t.state),
  );
  const pending = globalTasks.some(
    (t) => t.provider === "cloud" && t.state === "awaiting_approval",
  );
  return (
    <svg
      className="studio-scene"
      viewBox="0 120 1280 570"
      role="group"
      aria-label="Interactive pixel art office and model server room"
      shapeRendering="crispEdges"
    >
      <defs>
        <pattern
          id="world-bricks"
          width="52"
          height="28"
          patternUnits="userSpaceOnUse"
        >
          <rect
            width="52"
            height="28"
            fill={infrastructure ? "#405864" : "#674859"}
          />
          <path
            d="M0 0h52M0 14h52M26 0v14M0 14v14M52 14v14"
            stroke="#48354d"
            strokeWidth="2"
          />
          <path
            d="M2 3h21M28 17h19"
            stroke={infrastructure ? "#648a91" : "#845964"}
            opacity=".6"
          />
        </pattern>
        <pattern
          id="world-planks"
          width="62"
          height="32"
          patternUnits="userSpaceOnUse"
        >
          <rect width="62" height="32" fill="#99705e" />
          <path
            d="M0 0h62M0 16h62M31 0v16M0 16v16"
            stroke="#704e50"
            strokeWidth="2"
          />
          <path d="M5 5h18M36 21h15" stroke="#be9170" opacity=".5" />
        </pattern>
        <pattern
          id="world-tiles"
          width="58"
          height="38"
          patternUnits="userSpaceOnUse"
        >
          <rect width="58" height="38" fill="#45465f" />
          <rect x="2" y="2" width="54" height="34" fill="#4f506b" />
          <rect x="4" y="4" width="49" height="2" fill="#66617c" />
        </pattern>
        <pattern
          id="world-cold-brick"
          width="44"
          height="28"
          patternUnits="userSpaceOnUse"
        >
          <rect width="44" height="28" fill="#40324f" />
          <path
            d="M0 0h44M0 14h44M22 0v14M0 14v14"
            stroke="#252438"
            strokeWidth="2"
          />
        </pattern>
        <g id="world-plant">
          <rect x="9" y="35" width="26" height="7" fill="#d8a473" />
          <path
            d="M12 42h20l-4 22H16z"
            fill="#a67158"
            stroke="#4b3b43"
            strokeWidth="3"
          />
          <rect x="20" y="6" width="4" height="31" fill="#6b965e" />
          <path d="M20 28H9V18h10V8h9v11h10v10H27v8h-7z" fill="#608858" />
          <rect x="11" y="20" width="8" height="5" fill="#9bac64" />
          <rect x="26" y="12" width="6" height="6" fill="#90a461" />
          <rect x="25" y="29" width="11" height="5" fill="#3f624e" />
        </g>
        <g id="world-bookshelf">
          <rect
            width="87"
            height="132"
            fill="#4c3346"
            stroke="#af7b64"
            strokeWidth="4"
          />
          {[0, 1, 2].map((row) => (
            <g key={row} transform={`translate(8 ${9 + row * 40})`}>
              <rect width="69" height="31" fill="#2d283d" />
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <g key={i}>
                  <rect
                    x={i * 11}
                    y={i % 2 ? 3 : 7}
                    width="8"
                    height={i % 2 ? 25 : 21}
                    fill={
                      [
                        "#c29464",
                        "#8c758f",
                        "#a76c72",
                        "#8e9a74",
                        "#d0ad7b",
                        "#697d91",
                      ][i]
                    }
                  />
                  <rect
                    x={i * 11 + 2}
                    y="13"
                    width="4"
                    height="2"
                    fill="#e0c192"
                  />
                </g>
              ))}
            </g>
          ))}
        </g>
      </defs>
      {/* Cutaway architecture: every surface and furnishing is an independent vector object. */}
      <path
        d="M34 195L132 136H666l130 140v366H34z"
        fill="#1c172b"
        stroke="#161321"
        strokeWidth="12"
      />
      <path
        d="M44 214l86-60h524l130 137v66L656 298H130L44 348z"
        fill="url(#world-bricks)"
        stroke="#a0717b"
        strokeWidth="4"
      />
      <path
        d="M44 214l86-60v144l-86 50z"
        fill={infrastructure ? "#425867" : "#694c59"}
        stroke="#45334d"
        strokeWidth="4"
      />
      <path d="M44 348l86-50h526l128 59v278H44z" fill="url(#world-planks)" />
      <path
        d="M44 635h740v17H44z"
        fill="#5f4659"
        stroke="#352940"
        strokeWidth="4"
      />
      <path
        d="M37 204l89-64h537l133 143-14 13-127-137H131l-87 60z"
        fill="#665174"
        stroke="#3e304d"
        strokeWidth="4"
      />
      <path d="M131 163h521" stroke="#ac7774" strokeWidth="4" />
      <path
        d="M811 250l76-67h363v451H811z"
        fill="url(#world-cold-brick)"
        stroke="#6a557f"
        strokeWidth="5"
      />
      <path d="M811 381l76-56h363v309H811z" fill="url(#world-tiles)" />
      <path
        d="M802 245l82-78h378v18H890l-79 75z"
        fill="#625074"
        stroke="#352a46"
        strokeWidth="4"
      />
      <path
        d="M811 635h451v17H811z"
        fill="#39354e"
        stroke="#211c32"
        strokeWidth="4"
      />
      {/* Shared doorway and floor bridge. */}
      <path d="M778 329h35v257h-35z" fill="#292236" />
      <path d="M781 354h28v189h-28z" fill="#b78378" />
      <path d="M786 362h18v177h-18z" fill="#3e3043" />
      <path d="M779 551h40v80h-40z" fill="#6c5869" />
      <path d="M791 330v220M806 330v220" stroke="#b99a8c" strokeWidth="3" />
      <text x="797" y="469" textAnchor="middle" fill="#ffd59b" fontSize="22">
        ››
      </text>
      {/* Snowy city window. */}
      <g>
        <rect
          x="302"
          y="176"
          width="227"
          height="135"
          fill="#3b2d49"
          stroke="#bc8a78"
          strokeWidth="6"
        />
        <rect x="309" y="183" width="213" height="120" fill="#25294c" />
        <path
          d="M310 270h16v-30h19v17h23v-36h17v48h19v-30h22v16h27v-40h20v46h23v-23h24v65H310z"
          fill="#3e405c"
        />
        {Array.from({ length: 22 }, (_, i) => (
          <rect
            key={i}
            x={317 + ((i * 31) % 199)}
            y={238 + ((i * 17) % 49)}
            width="3"
            height="5"
            fill={i % 3 ? "#c6a274" : "#9dbbd6"}
          />
        ))}
        <path d="M310 295h212v8H310z" fill="#b7b4d3" />
        <path
          d="M365 183v120M420 183v120M475 183v120M309 242h213"
          stroke="#8f6971"
          strokeWidth="5"
        />
        <path d="M483 191h16v6h7v16h-16v-7h-7z" fill="#c0bbec" />
        {Array.from({ length: 17 }, (_, i) => (
          <rect
            className="world-snow"
            key={i}
            x={316 + ((i * 37) % 197)}
            y={190 + ((i * 19) % 99)}
            width={i % 3 ? 2 : 3}
            height={i % 3 ? 2 : 3}
            fill="#d2dbfb"
            style={{ animationDelay: `${-i * 0.4}s` }}
          />
        ))}
      </g>
      <use href="#world-bookshelf" x="173" y="178" />
      <use href="#world-bookshelf" x="62" y="361" transform="scale(.78)" />
      <rect
        x="125"
        y="177"
        width="39"
        height="115"
        fill="#39283a"
        stroke="#b1816c"
        strokeWidth="4"
      />
      <text x="145" y="198" textAnchor="middle" fill="#e5c097" fontSize="10">
        <tspan x="145">MAKE</tspan>
        <tspan x="145" dy="18">
          SMALL
        </tspan>
        <tspan x="145" dy="18">
          THINGS
        </tspan>
      </text>
      <rect x="138" y="255" width="15" height="23" fill="#825964" />
      <path
        d="M271 157v29M274 186h-6l-12 17h30z"
        stroke="#35273d"
        fill="#423047"
        strokeWidth="4"
      />
      <path d="M255 205h33" stroke="#efb881" strokeWidth="4" />
      <path d="M212 293l70-90 63 92z" fill="#e4a76f" opacity=".07" />
      {/* Plants, hanging vines, rug, lamp, floor objects. */}
      {[65, 274, 538, 712].map((x, i) => (
        <use
          key={x}
          href="#world-plant"
          x={x}
          y={i % 2 ? 286 : 520}
          transform={i === 3 ? "translate(0 -6)" : undefined}
        />
      ))}
      <g fill="#65875c">
        {Array.from({ length: 20 }, (_, i) => (
          <rect
            key={i}
            x={690 + (i % 3) * 10}
            y={166 + i * 6}
            width="12"
            height="10"
            fill={i % 3 ? "#69865a" : "#96a16c"}
          />
        ))}
      </g>
      <path
        d="M282 464h304l26 140H303z"
        fill="#655075"
        stroke="#c49376"
        strokeWidth="5"
      />
      <path
        d="M296 474h278l21 118H313z"
        fill="none"
        stroke="#9c718e"
        strokeWidth="3"
      />
      <path
        d="M410 513h70v9h12v40h-12v9h-70v-9h-12v-40h12z"
        fill="none"
        stroke="#cfad83"
        strokeWidth="4"
      />
      <text x="445" y="549" textAnchor="middle" fontSize="22" fill="#c9a98a">
        ✧
      </text>
      <path d="M734 302v123" stroke="#735765" strokeWidth="6" />
      <path
        d="M711 319l12-45h25l13 45z"
        fill="#edc27e"
        stroke="#76566b"
        strokeWidth="3"
      />
      <path d="M717 290h37" stroke="#ffe0a1" strokeWidth="3" />
      <rect x="721" y="424" width="30" height="6" fill="#66445a" />
      <g>
        <rect
          x="52"
          y="551"
          width="92"
          height="47"
          fill="#64536e"
          stroke="#342c48"
          strokeWidth="4"
        />
        <rect x="48" y="531" width="23" height="66" fill="#79637c" />
        <rect x="70" y="539" width="68" height="23" fill="#8d7489" />
        <path d="M77 544h30v-9h22v14h-9v9H86z" fill="#e6c6ba" />
        <rect x="90" y="540" width="3" height="3" fill="#715462" />
        <rect x="123" y="531" width="4" height="9" fill="#e6c6ba" />
      </g>
      <Interactive label="Inspect manager task board" onClick={onBoard}>
        <rect
          x="553"
          y="181"
          width="145"
          height="116"
          fill="#28263c"
          stroke="#a5808e"
          strokeWidth="4"
        />
        <text x="625" y="199" textAnchor="middle" fill="#dfc9e4" fontSize="10">
          PROJECT TASK BOARD
        </text>
        {boardTasks.slice(0, 4).map((t, i) => (
          <g key={t.id}>
            <rect
              x="565"
              y={211 + i * 19}
              width="6"
              height="6"
              fill={colors[t.state]}
            />
            <text x="579" y={218 + i * 19} fill="#d5bedc" fontSize="8">
              {t.title.slice(0, 19)}
            </text>
          </g>
        ))}
        {!boardTasks.length && (
          <text
            x="625"
            y="240"
            textAnchor="middle"
            fill="#9c88b6"
            fontSize="10"
          >
            All caught up.
          </text>
        )}
      </Interactive>
      {devRoles.map((d) => (
        <Desk key={d.id} id={d.id} />
      ))}
      {/* Real service stations, not fictional compute resources. */}
      <rect
        x="898"
        y="211"
        width="333"
        height="51"
        fill="#332743"
        stroke="#8a69a6"
        strokeWidth="3"
      />
      <text
        x="1064"
        y="232"
        textAnchor="middle"
        fill="#eadbff"
        fontSize="16"
        fontWeight="bold"
      >
        MODEL SERVER ROOM
      </text>
      <text x="1064" y="249" textAnchor="middle" fill="#b8a4cc" fontSize="10">
        Shared inference. Independent agents.
      </text>
      {[
        {
          id: "ollama",
          x: serverStations.ollama.x - 52,
          color: "#83db9f",
          title: "OLLAMA",
          sub: "LOCAL INFERENCE",
          active: local,
          status: !health
            ? "Checking…"
            : health.ollama.status === "online"
              ? "Available"
              : "Unavailable",
        },
        {
          id: "opencode",
          x: serverStations.opencode.x - 52,
          color: "#c291f4",
          title: "OPENCODE",
          sub: "CODEX + FREE MANAGER",
          active: coding || cloudRunning,
          status: gatewayError
            ? "Connection error"
            : cloudRunning
              ? "Running"
              : pending
                ? "Approval pending"
                : gateway?.ready
                  ? "Online"
                  : gateway
                    ? "Unavailable"
                    : "Checking…",
        },
      ].map((station) => (
        <Interactive
          key={station.id}
          label={`Inspect ${station.id} station`}
          onClick={() => onStation(station.id)}
          className={station.active ? "station-active" : ""}
        >
          <g transform={`translate(${station.x} 294)`}>
            <path
              d="M0 20l17-18h101l-16 18z"
              fill="#4a405e"
              stroke="#252135"
              strokeWidth="3"
            />
            <rect
              x="0"
              y="21"
              width="103"
              height="221"
              fill="#28263a"
              stroke="#6b5a7b"
              strokeWidth="3"
            />
            <path d="M103 21l15-19v221l-15 19z" fill="#383449" />
            <rect
              x="14"
              y="12"
              width="73"
              height="5"
              fill={station.color}
              opacity={station.active ? 1 : 0.45}
            />
            <rect x="9" y="33" width="85" height="94" fill="#211f32" />
            <text
              x="52"
              y="56"
              textAnchor="middle"
              fill={station.color}
              fontSize="25"
            >
              {station.id === "opencode" ? "‹/›" : "▣"}
            </text>
            <text
              x="52"
              y="78"
              textAnchor="middle"
              fill="#e4daf1"
              fontSize="12"
              fontWeight="bold"
            >
              {station.title}
            </text>
            <text
              x="52"
              y="95"
              textAnchor="middle"
              fill={station.color}
              fontSize="7"
            >
              {station.sub}
            </text>
            <text
              x="52"
              y="112"
              textAnchor="middle"
              fill="#b7a4cb"
              fontSize="8"
            >
              {station.status}
            </text>
            {[0, 1, 2, 3, 4].map((i) => (
              <g key={i}>
                <rect
                  x="12"
                  y={138 + i * 17}
                  width="78"
                  height="11"
                  fill="#181a29"
                  stroke="#524564"
                />
                <rect
                  className={station.active ? "server-led-live" : ""}
                  x="18"
                  y={142 + i * 17}
                  width="5"
                  height="3"
                  fill={station.color}
                />
                <rect
                  x="31"
                  y={142 + i * 17}
                  width="32"
                  height="2"
                  fill="#44445c"
                />
                <rect
                  x="72"
                  y={142 + i * 17}
                  width="11"
                  height="2"
                  fill={station.color}
                  opacity={station.active ? 1 : 0.3}
                />
              </g>
            ))}
            <rect
              x="10"
              y="229"
              width="82"
              height="6"
              fill={station.color}
              opacity={station.active ? 0.8 : 0.2}
            />
          </g>
        </Interactive>
      ))}
      {health?.ollama.model &&
        [health.ollama.model].map((model) => (
          <Interactive
            key={model}
            label={`Inspect model ${model}`}
            onClick={() => onStation(`model:${model}`)}
          >
            <rect
              x="860"
              y="555"
              width="190"
              height="48"
              fill="#28263b"
              stroke="#4e4561"
            />
            <rect
              x="870"
              y="565"
              width="5"
              height="5"
              fill={
                health.ollama.loaded?.some((m) => m.name === model)
                  ? "#88dfac"
                  : "#726785"
              }
            />
            <text x="882" y="571" fill="#c8b9dc" fontSize="9">
              {model}
            </text>
            <text x="882" y="590" fill="#8fac9a" fontSize="9">
              {health.ollama.loaded?.some((m) => m.name === model)
                ? "loaded"
                : health.ollama.models.includes(model)
                  ? "selected · not loaded"
                  : "selected · unavailable"}
            </text>
          </Interactive>
        ))}
      <g aria-label="OpenCode provider status">
        <rect
          x="1065"
          y="555"
          width="180"
          height="66"
          fill="#28263b"
          stroke="#4e4561"
        />
        <text x="1075" y="572" fill="#c8b9dc" fontSize="10">
          Codex ·{" "}
          {gatewayError
            ? "unavailable"
            : gateway
              ? gateway.connected
                ? "connected"
                : "sign-in needed"
              : "checking…"}
        </text>
        <text x="1075" y="591" fill="#c8b9dc" fontSize="9">
          {gatewayError
            ? "Connection error"
            : gateway?.managerModel === "local"
              ? "Manager · local Ollama"
              : gateway
                ? "Free manager · " +
                  (gateway.managerCooldown.until > now
                    ? gateway.managerLocalFallback
                      ? "Ollama fallback"
                      : "rate limited"
                    : gateway.freeModels.some(
                          (m) => m.id === gateway.managerModel,
                        )
                      ? "configured"
                      : "unavailable")
                : "Free manager · checking…"}
        </text>
        <text x="1075" y="608" fill="#9e8eaf" fontSize="8">
          {gatewayError
            ? "Unavailable"
            : gateway?.managerModel === "local"
              ? health?.ollama.model
              : gateway?.managerModel || "Checking…"}
        </text>
      </g>
      <path
        className={local ? "live-cable" : ""}
        d="M946 535v12H812v-6"
        fill="none"
        stroke={local ? "#90dcac" : "#496355"}
        strokeWidth="4"
      />
      <path
        className={coding || cloudRunning ? "live-cable" : ""}
        d="M1146 535v12H821"
        fill="none"
        stroke={coding || cloudRunning ? "#c194f2" : "#65536f"}
        strokeWidth="4"
      />
      <use href="#world-plant" x="1234" y="484" />
      <rect x="1210" y="270" width="26" height="4" fill="#6b597a" />
      <path d="M1230 191v66h-25" fill="none" stroke="#887695" strokeWidth="7" />
      <text x="65" y="674" fill="#9e7e9f" fontSize="9">
        ZARDUK · AGENT OFFICE
      </text>
      <text x="1250" y="674" textAnchor="end" fill="#8d7eaa" fontSize="9">
        SHARED MODEL ROOM
      </text>
      <text x="145" y="172" fill="#ddc4ed" fontSize="13">
        {roomName.toUpperCase()}
      </text>
      {agents.map((agent) => (
        <DevActor
          key={agent.id}
          id={canonicalDev(agent.baseRole || agent.id)}
          instance={agent}
          home={homes[agent.id]}
          approvalTarget={approvalTargets[agent.id]}
          activity={activities.get(agent.id)!}
          managerActivity={managerActivity}
          managerGateway={managerGateway && !managerLocal}
          onClick={() => onDev(agent.id)}
          onRemove={() => onRemove(agent.id)}
        />
      ))}
    </svg>
  );
}

export function StudioWorld({
  snapshot,
  health,
  agents,
  projectId,
  departmentId = "studio",
  onDepartment,
  onSkills,
  connected,
  onDirector,
  onTask,
  onChanged,
  onError,
}: {
  snapshot: Snapshot;
  health?: Health;
  agents: AgentDefinition[];
  projectId: string;
  departmentId?: string;
  onDepartment?: (id: string) => void;
  onSkills?: (instanceId?: string) => void;
  connected: boolean;
  onDirector: () => void;
  onTask: (id: string) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const globalTasks = useMemo(() => {
    const hidden = new Set(snapshot.clearedTaskIds);
    const projects = new Set(snapshot.projects.map((project) => project.id));
    return snapshot.tasks.filter(
      (task) => projects.has(task.projectId) && !hidden.has(task.id),
    );
  }, [snapshot.projects, snapshot.tasks, snapshot.clearedTaskIds]);
  const tasks = useMemo(
    () =>
      globalTasks.filter(
        (task) =>
          task.projectId === projectId && departmentOf(task) === departmentId,
      ),
    [globalTasks, projectId, departmentId],
  );
  const room = snapshot.organization?.departments.find(
    (d) => d.id === departmentId,
  );
  const managerActivity = snapshot.managerActivity;
  const now = useNow();
  const [gateway, setGateway] = useState<OpenCodeStatus>();
  const [gatewayError, setGatewayError] = useState("");
  useEffect(() => {
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const status = await studioRequest<OpenCodeStatus>("/opencode");
        if (!status.ready)
          throw Error("OpenCode backend is unavailable. Check Connectors.");
        if (!stale) {
          setGateway(status);
          setGatewayError("");
        }
      } catch (e) {
        if (!stale) {
          setGateway(undefined);
          setGatewayError((e as Error).message);
        }
      } finally {
        if (!stale) timer = setTimeout(() => void refresh(), 15000);
      }
    };
    void refresh();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, []);
  const [selection, setSelection] = useState<{
    kind: "dev" | "station" | "board" | "task";
    id: string;
  }>();
  const [boardView, setBoardView] = useState<
    "Current" | "Needs review" | "History"
  >("Current");
  const [fromBoard, setFromBoard] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const inspect = (kind: "dev" | "station" | "board" | "task", id: string) => {
    if (!selection) opener.current = document.activeElement;
    setFromBoard(kind === "task" && selection?.kind === "board");
    setSelection({ kind, id });
  };
  const openBoard = (view: typeof boardView) => {
    setBoardView(view);
    inspect("board", "room");
  };
  const closeInspector = () => {
    setSelection(undefined);
    const target = opener.current;
    if (target instanceof HTMLElement || target instanceof SVGElement)
      target.focus();
  };
  useEffect(() => {
    if (selection) closeButton.current?.focus({ preventScroll: true });
  }, [selection]);
  const grouped = useMemo(() => {
    const groups = new Map<string, Task[]>();
    for (const task of tasks) {
      const id = instanceOf(task);
      if (!id) continue;
      const group = groups.get(id);
      if (group) group.push(task);
      else groups.set(id, [task]);
    }
    return groups;
  }, [tasks]);
  const activities = new Map(
    agents.map((agent) => [
      agent.id,
      agentActivity(agent, grouped.get(agent.id) || [], now, managerActivity),
    ]),
  );
  const activity =
    selection?.kind === "dev" ? activities.get(selection.id) : undefined;
  const selectedTask =
    selection?.kind === "task"
      ? tasks.find((t) => t.id === selection.id)
      : activity?.task;
  const selectedDev =
    selection?.kind === "dev"
      ? agents.find((a) => a.id === selection.id)
      : undefined;
  useEffect(() => {
    setSelection(undefined);
    setBoardView("Current");
  }, [projectId, departmentId]);
  useEffect(() => {
    if (
      selection?.kind === "task" &&
      snapshot.clearedTaskIds?.includes(selection.id)
    )
      setSelection(undefined);
  }, [snapshot.clearedTaskIds, selection]);
  const current = tasks.filter(
    (t) =>
      [
        "queued",
        "waiting_dependency",
        "awaiting_approval",
        "blocked",
        "connecting",
        "running",
        "validating",
      ].includes(t.state) ||
      (t.state === "draft" && !!(t.epic || t.intake)),
  );
  const reviews = current.filter(
    (t) =>
      t.state === "awaiting_approval" || t.epic?.phase === "awaiting_owner",
  );
  const history = tasks.filter((t) =>
    ["completed", "failed", "cancelled", "interrupted"].includes(t.state),
  );
  const boardLists = {
    Current: current,
    "Needs review": reviews,
    History: history,
  };
  const action = async (path: string, body: unknown = {}) => {
    try {
      await studioRequest(path, body);
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    }
  };

  return (
    <div className="studio-world">
      <div className="world-heading">
        <div>
          <h1>Studio World</h1>
        </div>
        <button className="button primary" onClick={onDirector}>
          <MessageCircle size={15} />
          Create a task
        </button>
      </div>
      <div
        className={`world-connection ${connected ? "" : "disconnected"}`}
        role="status"
      >
        <span className={`dot ${connected ? "green" : "amber"}`} />
        {connected
          ? "Live events connected"
          : "Event stream disconnected — showing last known state; reconnecting"}
        <span>
          Workspace: {snapshot.projects.find((p) => p.id === projectId)?.name}
        </span>
      </div>
      <div className="world-room-controls">
        <label className="world-room-label">
          Office room{" "}
          <select
            aria-label="Studio World room"
            value={departmentId}
            onChange={(e) => onDepartment?.(e.target.value)}
          >
            {(snapshot.organization?.departments || [])
              .filter((d) => !d.disabled)
              .map((d) => (
                <option value={d.id} key={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
        </label>
        <button className="button" onClick={() => onSkills?.()}>
          Agent library
        </button>
        <button className="button" onClick={() => openBoard("Current")}>
          Task board · {current.length} current
        </button>
        {!!reviews.length && (
          <button
            className="button world-review-shortcut"
            onClick={() => openBoard("Needs review")}
          >
            Needs review · {reviews.length}
          </button>
        )}
      </div>
      <details className="world-help">
        <summary>Explore the office</summary>
        <p>
          Select an agent or their name below the map to see their work. Open
          the task board to review requests and results. Select a server station
          to check its connection. On smaller screens, swipe across the map to
          reach the stations.
        </p>
      </details>
      <div className="world-map-jumps" role="group" aria-label="Map shortcuts">
        <button
          className="button small"
          aria-controls="studio-office-map"
          onClick={() => stage.current?.scrollTo({ left: 0 })}
        >
          Office
        </button>
        <button
          className="button small"
          aria-controls="studio-office-map"
          onClick={() => {
            const map = stage.current;
            if (map) map.scrollTo({ left: map.scrollWidth });
          }}
        >
          Server room
        </button>
      </div>
      <div ref={stage} id="studio-office-map" className="world-stage">
        <Scene
          boardTasks={current}
          activities={activities}
          globalTasks={globalTasks}
          agents={agents}
          roomName={room?.name || "General Workspace"}
          health={health}
          gateway={gateway}
          gatewayError={gatewayError}
          now={now}
          managerActivity={managerActivity}
          onDev={(id) => inspect("dev", id)}
          onRemove={(id) => void action(`/org/instances/${id}/remove`)}
          onStation={(id) => inspect("station", id)}
          onBoard={() => openBoard("Current")}
        />
      </div>
      <div className="world-roster" aria-label="Accessible Dev controls">
        {agents.map((role) => {
          const a = activities.get(role.id)!;
          return (
            <button
              aria-label={`${role.name} details`}
              key={role.id}
              aria-pressed={
                selection?.kind === "dev" && selection.id === role.id
              }
              onClick={() => inspect("dev", role.id)}
              style={{ "--dev-accent": role.accent } as React.CSSProperties}
            >
              <span className="roster-dot" />
              <strong>{role.name}</strong>
              <small>{stateLabel(a.state)}</small>
            </button>
          );
        })}
      </div>
      {selection && (
        <aside
          className="world-inspector"
          aria-label="Studio World inspector"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.stopPropagation();
              closeInspector();
            }
          }}
        >
          <header>
            <div>
              <span className="eyebrow">
                {selection.kind === "dev"
                  ? "AGENT DETAILS"
                  : selection.kind === "station"
                    ? "INFRASTRUCTURE"
                    : selection.kind === "task"
                      ? "TASK DETAILS"
                      : "PROJECT TASK BOARD"}
              </span>
              <h2>
                {selectedDev?.name ||
                  selectedDev?.id ||
                  (selection.kind === "station"
                    ? selection.id.replace("model:", "")
                    : selection.kind === "task"
                      ? "Task inspector"
                      : "Room task board")}
              </h2>
            </div>
            <button
              className="icon-button"
              ref={closeButton}
              aria-label="Close Studio World inspector"
              onClick={closeInspector}
            >
              <X size={18} />
            </button>
          </header>
          <div className="inspector-scroll">
            {fromBoard && selectedTask && (
              <button
                className="text-button"
                onClick={() => openBoard(boardView)}
              >
                ← Back to task board
              </button>
            )}
            {selectedTask && <SpecialistPlan task={selectedTask} />}
            {selectedTask?.state === "awaiting_approval" && (
              <ApprovalRequest
                task={selectedTask}
                workspaceName={
                  snapshot.projects.find((p) => p.id === selectedTask.projectId)
                    ?.name || selectedTask.projectId
                }
                onChange={onChanged}
                onError={onError}
              />
            )}
            {selectedDev && (
              <>
                <p>{selectedDev.specialty || selectedDev.description}</p>
                <div className="inspector-status">
                  <span className={`badge ${activity?.state}`}>
                    {stateLabel(activity?.state || "idle")}
                  </span>
                  <span>
                    {selectedDev.preferredModel || "Studio default model"}
                  </span>
                </div>
                {snapshot.organization?.instances.find(
                  (a) => a.id === selectedDev.id,
                ) && (
                  <AgentModelSelect
                    key={selectedDev.id}
                    instance={snapshot.organization.instances.find(
                      (a) => a.id === selectedDev.id,
                    )!}
                    manager={selectedDev.baseRole === "dev_manager"}
                    health={health}
                    gateway={gateway}
                    onChanged={onChanged}
                    onError={onError}
                  />
                )}
                <details className="compact-details">
                  <summary>Agent configuration</summary>
                  <dl className="world-facts">
                    <dt>Canonical role</dt>
                    <dd>
                      {selectedDev.canonicalRole ||
                        selectedDev.baseRole ||
                        selectedDev.id}
                    </dd>
                    <dt>Project configuration</dt>
                    <dd>
                      {selectedDev.projectAgentIds?.join(", ") ||
                        "Built-in role"}
                    </dd>
                    <dt>Instance / role</dt>
                    <dd>
                      {selectedDev.id} ·{" "}
                      {selectedDev.canonicalRole || selectedDev.id}
                    </dd>
                    <dt>Skills</dt>
                    <dd>
                      {selectedDev.skillIds?.join(", ") || "None assigned"}
                    </dd>
                    <dt>Department</dt>
                    <dd>{room?.name || departmentId}</dd>
                    <dt>Preferred local model</dt>
                    <dd>{selectedDev.preferredModel || "Studio default"}</dd>
                    <dt>Status</dt>
                    <dd>
                      <span className={`badge ${activity?.state}`}>
                        {stateLabel(activity?.state || "idle")}
                      </span>
                      {activity?.assisting && " · QA assisting another Dev"}
                    </dd>
                  </dl>
                  <p className="inspector-source">{selectedDev.source}</p>
                </details>
                <button
                  className="button"
                  onClick={() => onSkills?.(selectedDev.id)}
                >
                  Edit instructions & skills
                </button>
                {(selectedDev.baseRole || selectedDev.id) === "dev_manager" && (
                  <button className="button primary" onClick={onDirector}>
                    <MessageCircle size={15} />
                    Open Director chat & task board
                  </button>
                )}
                {(selectedDev.baseRole || selectedDev.id) === "dev_art" && (
                  <p className="capability-note">
                    External image generation: unavailable. Code, shaders and
                    asset integration are supported through configured local
                    tools.
                  </p>
                )}
                {(selectedDev.baseRole || selectedDev.id) === "dev_audio" && (
                  <p className="capability-note">
                    Audio generation: unavailable. Audio buses, playback code
                    and existing asset integration can be assigned.
                  </p>
                )}
                {!selectedTask && <p className="subtle">No assigned task.</p>}
              </>
            )}
            {selection.kind === "station" && (
              <StationDetails
                id={selection.id}
                health={health}
                gateway={gateway}
                gatewayError={gatewayError}
                onModelChanged={onChanged}
                onError={onError}
                tasks={globalTasks}
                onTask={(id) =>
                  tasks.some((task) => task.id === id)
                    ? inspect("task", id)
                    : onTask(id)
                }
              />
            )}
            {selection.kind === "board" && (
              <>
                <div
                  className="world-board-filters"
                  role="group"
                  aria-label="Board view"
                >
                  {(["Current", "Needs review", "History"] as const).map(
                    (view) => (
                      <button
                        className="button small"
                        key={view}
                        aria-pressed={boardView === view}
                        onClick={() => setBoardView(view)}
                      >
                        {view} · {boardLists[view].length}
                      </button>
                    ),
                  )}
                </div>
                <div className="inspector-board">
                  {boardLists[boardView].map((t) => (
                    <button key={t.id} onClick={() => inspect("task", t.id)}>
                      <strong>{t.title}</strong>
                      <small>
                        {[
                          t.reference,
                          t.assignment?.instanceName ||
                            (t.epic ? "Project Manager" : undefined),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                      <span className={`badge ${t.state}`}>
                        {taskStateLabel(t)}
                      </span>
                    </button>
                  ))}
                  {!boardLists[boardView].length && (
                    <p>
                      {boardView === "History"
                        ? "No finished tasks in this room."
                        : boardView === "Needs review"
                          ? "Nothing is waiting for review."
                          : "No current work in this room."}
                    </p>
                  )}
                </div>
              </>
            )}
            {selectedTask?.epic && (
              <section>
                <h3>{selectedTask.title}</h3>
                <p>{taskStateLabel(selectedTask)}</p>
                {selectedTask.epic.summary && (
                  <p>{selectedTask.epic.summary}</p>
                )}
                <button
                  className="button"
                  onClick={() => onTask(selectedTask.id)}
                >
                  <ClipboardList size={14} /> Open epic board
                </button>
              </section>
            )}
            {selectedTask && !selectedTask.epic && (
              <>
                {selectedTask.state !== "awaiting_approval" && (
                  <>
                    <h3>{selectedTask.title}</h3>
                    <span className={`badge ${selectedTask.state}`}>
                      {stateLabel(selectedTask.state)}
                    </span>
                  </>
                )}
                {selectedTask.result && (
                  <section aria-label="Specialist report">
                    <h4>Specialist report</h4>
                    <pre className="inspector-log">{selectedTask.result}</pre>
                  </section>
                )}
                <details className="compact-details">
                  <summary>Execution details</summary>
                  <dl className="world-facts">
                    <dt>Task ID</dt>
                    <dd>{selectedTask.id}</dd>
                    <dt>Assigned agent</dt>
                    <dd>{selectedTask.agentId}</dd>
                    <dt>Project agent</dt>
                    <dd>
                      {selectedTask.projectAgentId ||
                        selectedTask.legacyAgentId ||
                        "Built-in"}
                    </dd>
                    <dt>Inference provider</dt>
                    <dd>{selectedTask.provider.toUpperCase()}</dd>
                    <dt>Model</dt>
                    <dd>{selectedTask.model}</dd>
                    <dt>Execution tool</dt>
                    <dd>{selectedTask.executionTool || "opencode"}</dd>
                    <dt>Elapsed</dt>
                    <dd>
                      <Elapsed task={selectedTask} />
                    </dd>
                    <dt>Priority</dt>
                    <dd>{selectedTask.priority ?? 50}</dd>
                    <dt>Approval</dt>
                    <dd>
                      {selectedTask.approvalDecision ||
                        selectedTask.approvalType ||
                        "No pending approval"}
                    </dd>
                  </dl>
                </details>
                {selectedTask.state !== "awaiting_approval" && (
                  <details className="compact-details">
                    <summary>Task instructions</summary>
                    <pre className="inspector-prompt">
                      {selectedTask.intake?.originalPrompt ||
                        selectedTask.prompt}
                    </pre>
                  </details>
                )}
                {!!selectedTask.dependencies?.length && (
                  <>
                    <h4>Dependencies</h4>
                    {selectedTask.dependencies?.length ? (
                      selectedTask.dependencies.map((id) => {
                        const dep = tasks.find((t) => t.id === id);
                        return (
                          <button
                            className="dependency-link"
                            key={id}
                            onClick={() => inspect("task", id)}
                          >
                            {dep?.title || id}
                            <span className={`badge ${dep?.state}`}>
                              {dep?.state || "missing"}
                            </span>
                          </button>
                        );
                      })
                    ) : (
                      <p className="subtle">No dependencies.</p>
                    )}
                  </>
                )}
                {selectedTask.error && (
                  <p className="error-text">{selectedTask.error}</p>
                )}
                {selectedTask.state !== "awaiting_approval" && (
                  <CloudTaskControls
                    task={selectedTask}
                    onChange={onChanged}
                    onError={onError}
                  />
                )}
                {!["completed", "failed", "cancelled", "interrupted"].includes(
                  selectedTask.state,
                ) &&
                  selectedTask.state !== "awaiting_approval" && (
                    <button
                      className="button danger"
                      onClick={() =>
                        void action(`/tasks/${selectedTask.id}/cancel`)
                      }
                    >
                      <Square size={13} />
                      Cancel task
                    </button>
                  )}
                {!selectedTask.epicId &&
                  ["failed", "cancelled", "interrupted"].includes(
                    selectedTask.state,
                  ) && (
                    <button
                      className="button"
                      onClick={() =>
                        void action(`/tasks/${selectedTask.id}/retry`)
                      }
                    >
                      Retry as new run
                    </button>
                  )}
                {["completed", "failed", "cancelled", "interrupted"].includes(
                  selectedTask.state,
                ) && (
                  <button
                    className="button"
                    title="Delete from history; logs retained. Restore from Tasks."
                    onClick={async () => {
                      try {
                        await studioRequest("/tasks/history/clear", {
                          taskIds: [selectedTask.id],
                        });
                        onChanged();
                      } catch (e) {
                        onError((e as Error).message);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                    Delete task
                  </button>
                )}
                <h4>Modified files</h4>
                {selectedTask.changes.length ? (
                  selectedTask.changes.map((f) => (
                    <div className="changed-file" key={f.path}>
                      <span className={`badge ${f.kind}`}>{f.kind}</span>
                      <code>{f.path}</code>
                    </div>
                  ))
                ) : (
                  <p className="subtle">
                    {selectedTask.finishedAt
                      ? "No changed files recorded."
                      : "Available after execution stops."}
                  </p>
                )}
                {selectedTask.changeError && (
                  <p className="error-text">{selectedTask.changeError}</p>
                )}
                {selectedTask.validation && (
                  <>
                    <h4>QA report</h4>
                    <p>
                      <span
                        className={`badge ${selectedTask.validation.state}`}
                      >
                        {selectedTask.validation.state}
                      </span>{" "}
                      · exit {selectedTask.validation.exitCode ?? "pending"}
                      <br />
                      {selectedTask.validation.scope}
                    </p>
                    <pre className="inspector-log">
                      {selectedTask.validation.output.replace(
                        /\x1b\[[0-?]*[ -/]*[@-~]/g,
                        "",
                      ) || "Waiting for engine output"}
                    </pre>
                  </>
                )}
                <TaskEvents
                  key={selectedTask.id}
                  taskId={selectedTask.id}
                  events={snapshot.events}
                />
                <button
                  className="button"
                  onClick={() => onTask(selectedTask.id)}
                >
                  <FileCode2 size={14} />
                  Open full run, diffs & review
                </button>
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
function TaskEvents({
  taskId,
  events,
}: {
  taskId: string;
  events: StudioEvent[];
}) {
  const [open, setOpen] = useState(false);
  const [logs, setLogs] = useState<StudioEvent[]>();
  const [error, setError] = useState("");
  const latest = open
    ? events.reduce(
        (last, event) =>
          event.taskId === taskId ? Math.max(last, event.id) : last,
        0,
      )
    : 0;
  useEffect(() => {
    if (!open) return;
    let current = true;
    void studioRequest<StudioEvent[]>(`/tasks/${taskId}/events`)
      .then((rows) => {
        if (current) {
          setLogs(rows);
          setError("");
        }
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [open, taskId, latest]);
  return (
    <details
      className="compact-details"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Recent task events</summary>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <pre className="inspector-log" aria-label="Dev recent logs">
          {logs
            ? logs
                .slice(-15)
                .map(
                  (e) =>
                    `[${new Date(e.createdAt).toLocaleTimeString()}] ${e.kind}\n${e.message}\n`,
                )
                .join("\n") || "No task events yet."
            : "Loading events…"}
        </pre>
      )}
    </details>
  );
}

function StationDetails({
  id,
  health,
  gateway,
  gatewayError,
  tasks,
  onTask,
  onModelChanged,
  onError,
}: {
  id: string;
  health?: Health;
  gateway?: OpenCodeStatus;
  gatewayError: string;
  tasks: Task[];
  onTask: (id: string) => void;
  onModelChanged: () => void;
  onError: (message: string) => void;
}) {
  const model = id.startsWith("model:") ? id.slice(6) : undefined;
  const loaded = model
    ? health?.ollama.loaded?.find((m) => m.name === model)
    : undefined;
  const active = tasks.filter(
    (t) =>
      ["connecting", "running", "validating"].includes(t.state) &&
      (model
        ? t.model === model
        : id === "opencode"
          ? t.executionTool === "opencode"
          : t.provider === "local"),
  );
  if (id === "opencode") {
    const manager = gateway?.freeModels.find(
      (m) => m.id === gateway.managerModel,
    );
    const limited =
      !!gateway &&
      gateway.managerModel !== "local" &&
      gateway.managerCooldown.until > Date.now();
    return (
      <section aria-label="OpenCode connection">
        <h3>OpenCode</h3>
        <dl className="world-facts">
          <dt>Backend</dt>
          <dd>
            {gatewayError
              ? "Unavailable"
              : gateway
                ? gateway.ready
                  ? "Online"
                  : "Unavailable"
                : "Checking…"}
          </dd>
          <dt>Version</dt>
          <dd>
            {gateway?.version || health?.opencode.version || "Unavailable"}
          </dd>
          <dt>Codex connection</dt>
          <dd>
            {gatewayError
              ? "Unavailable"
              : gateway
                ? gateway.connected
                  ? "Connected"
                  : "Sign-in required in OpenCode"
                : "Checking…"}
          </dd>
          <dt>Codex model</dt>
          <dd>{gateway?.subscriptionModel || "Unavailable"}</dd>
          <dt>Cloud execution</dt>
          <dd>
            {gateway?.enabled ? "Enabled · approval required" : "Disabled"}
          </dd>
          <dt>Manager model</dt>
          <dd>
            {gateway?.managerModel === "local"
              ? `Ollama · ${health?.ollama.model || "model unavailable"}`
              : manager?.name || gateway?.managerModel || "Checking…"}
          </dd>
          <dt>Manager status</dt>
          <dd>
            {gatewayError
              ? "Unavailable"
              : !gateway
                ? "Checking…"
                : limited
                  ? `Rate limited until ${new Date(gateway.managerCooldown.until).toLocaleString()}${gateway.managerLocalFallback ? " · Ollama fallback enabled" : ""}`
                  : gateway.managerModel === "local"
                    ? "Local Ollama"
                    : manager
                      ? "Free hosted model configured"
                      : "Selected free model unavailable"}
          </dd>
          <dt>Active tasks</dt>
          <dd>{active.length}</dd>
        </dl>
        <p className="subtle">
          Ollama runs local inference. OpenCode executes tasks using the
          selected local or hosted model. Cloud tasks require explicit approval.
        </p>
        {limited && (
          <p className="capability-note">
            {gateway?.managerLocalFallback
              ? `Manager fallback: local Ollama ${gateway.managerLocalModel || health?.ollama.model || "configured model"}. Task execution and approvals are unchanged.`
              : "Local fallback is disabled."}
          </p>
        )}
        {gatewayError && (
          <p role="alert" className="error-text">
            {gatewayError}
          </p>
        )}
        {active.map((task) => (
          <button
            className="dependency-link"
            key={task.id}
            onClick={() => onTask(task.id)}
          >
            {task.title}
            <span className={`badge ${task.state}`}>{task.state}</span>
          </button>
        ))}
      </section>
    );
  }
  return (
    <>
      {id === "ollama" && (
        <LocalModelSelect
          health={health}
          onChanged={onModelChanged}
          onError={onError}
        />
      )}
      <p>
        Installed and loaded states are discovered from the actual Ollama API.
      </p>
      <dl className="world-facts">
        <dt>Inference location</dt>
        <dd>LOCAL · Ollama</dd>
        <dt>Status</dt>
        <dd>
          {model
            ? loaded
              ? "Loaded"
              : health?.ollama.models.includes(model)
                ? "Installed, not loaded"
                : "Unavailable"
            : health?.ollama.status || "checking"}
        </dd>
        <dt>Version / model</dt>
        <dd>{model || health?.ollama.model || "Unavailable"}</dd>
        <dt>Context</dt>
        <dd>
          {loaded?.contextLength
            ? `${loaded.contextLength} tokens`
            : "Unavailable / model-dependent"}
        </dd>
        <dt>Model memory</dt>
        <dd>
          {loaded?.memoryBytes
            ? `${(loaded.memoryBytes / 1024 ** 3).toFixed(2)} GiB · reported by Ollama`
            : "Unavailable"}
        </dd>
        <dt>Active tasks</dt>
        <dd>{active.length}</dd>
      </dl>
      {(id === "ollama" || model) && health?.ollama.error && (
        <p className="error-text">{health.ollama.error}</p>
      )}
      {id === "ollama" &&
        health?.ollama.models.map((name) => {
          const row = health.ollama.loaded?.find((m) => m.name === name);
          return (
            <div className="station-model" key={name}>
              <strong>{name}</strong>
              <span>{row ? "Loaded" : "Installed"}</span>
              {row?.contextLength && (
                <small>
                  {row.contextLength} tokens ·{" "}
                  {row.runner || "runner unavailable"}
                </small>
              )}
            </div>
          );
        })}
      {active.map((task) => (
        <button
          className="dependency-link"
          key={task.id}
          onClick={() => onTask(task.id)}
        >
          {task.title}
          <span className={`badge ${task.state}`}>{task.state}</span>
        </button>
      ))}
    </>
  );
}

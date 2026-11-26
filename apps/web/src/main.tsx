import { ProjectPicker } from "./project-picker.js";
import { StudioCreator } from "./studio-creator.js";
import { LocalModelSelect } from "./local-model-select.js";
import { OrganizationWorkbench } from "./organization.js";
import { StudioAgents } from "./studio-agents.js";
import { taskDuration, taskTokens, taskStateLabel } from "./task-metrics.js";
import { EpicBackLink, EpicDetails, TaskComments } from "./epics.js";
import { RoomChat } from "./conversations.js";
import { ConnectionGuides } from "./connection-guides.js";
import {
  skillIssues,
  departmentOf,
} from "../../../packages/shared/src/context.js";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { localAgentTemplateId } from "../../../packages/shared/src/local-agents.js";
import { isCoordinator } from "../../../packages/shared/src/devs.js";
import { applyTheme, notifyOwner } from "./preferences.js";
import { SettingsPanel } from "./settings-panel.js";
import { ProfileSwapNotice } from "./profile-swap-notice.js";
import { HoverTips } from "./hover-tips.js";
import { SetupCheck } from "./setup-check.js";
import { ProjectGuidance } from "./project-guidance.js";
import { NotificationCenter, addNotification } from "./notification-center.js";

// Apply the saved theme before the first paint to avoid a colour flash.
applyTheme();
/** Display names where they differ from the internal page key. */
const pageLabel = (page: string) =>
  page === "Connectors" ? "Settings & Connectors" : page;
import { createRoot } from "react-dom/client";
import {
  Activity,
  Building2,
  ArrowDown,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Cloud,
  Code2,
  Cpu,
  Crown,
  FileCode2,
  FlaskConical,
  Folder,
  FolderGit2,
  GitBranch,
  House,
  Layers3,
  ListTodo,
  LoaderCircle,
  MessageCircle,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Square,
  SquareTerminal,
  Terminal,
  Users,
  Trash2,
  RotateCcw,
  X,
  Zap,
} from "lucide-react";
import type {
  ChatMessage,
  Health,
  Snapshot,
  StudioEvent,
  Task,
  ProjectDetails,
  StudioSettings,
  AgentDefinition,
} from "../../../packages/shared/src/types.js";
import { terminal as terminalStates } from "../../../packages/shared/src/types.js";
import "./style.css";
import { StudioWorld } from "./studio-world.js";
import {
  DirectorPlanner,
  DevModelSettings,
  studioRequest,
} from "./director.js";
import {
  RoutingPanel,
  AgentRoster,
  CloudTaskControls,
  QueueNotice,
  SpecialistPlan,
} from "./workflow.js";

type Page =
  | "Studio"
  | "Studio World"
  | "Room Chat"
  | "Agents"
  | "Tasks"
  | "Logs"
  | "Connectors";
const nav = [
  {
    name: "Studio",
    icon: House,
    tip: "Start a quick task or an epic, and see the current work in this room.",
  },
  {
    name: "Studio World",
    icon: Building2,
    tip: "The visual office: your agents at their desks, what they're working on, and what waits for you.",
  },
  {
    name: "Room Chat",
    icon: MessageCircle,
    tip: "Talk with the Project Manager and agents in this room. Tag @agent to hand someone work.",
  },
  {
    name: "Agents",
    icon: Users,
    tip: "Who is in this room (models, permissions, instructions) and the library of agents you can add.",
  },
  {
    name: "Tasks",
    icon: ListTodo,
    tip: "Every task and epic: plans, approvals, reports, changed files and reverts.",
  },
  {
    name: "Logs",
    icon: SquareTerminal,
    tip: "A live record of assignments, runs, errors and file changes.",
  },
  {
    name: "Connectors",
    icon: Settings2,
    tip: "Theme, notifications, project guidance (AGENTS.md), and connections to Ollama, OpenCode, Codex and Claude.",
  },
] as const;
const workFilterTips: Record<string, string> = {
  All: "Everything active in this room.",
  Running: "Tasks an agent is working on right now.",
  Queued: "Approved tasks waiting for the model or worker to be free.",
  "Needs review":
    "Plans, runs and epics waiting for your approval or sign-off.",
  Blocked:
    "Work that stopped and needs a decision: retry, resume or send feedback.",
};
const initial: Snapshot = { tasks: [], events: [], messages: [], projects: [] };
async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(
    `/api${url}`,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const value = await response.json();
  if (!response.ok)
    throw new Error(value.error || `Request failed (${response.status})`);
  return value;
}
const time = (value: string) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const bytes = (value: number) => `${(value / 1024 ** 3).toFixed(1)} GB`;
const workFilters = [
  "All",
  "Running",
  "Queued",
  "Needs review",
  "Blocked",
] as const;
type WorkFilter = (typeof workFilters)[number];
const emptyWork: Record<WorkFilter, string> = {
  All: "No current tasks",
  Running: "No tasks are running",
  Queued: "The execution queue is empty",
  "Needs review": "Nothing is waiting for review",
  Blocked: "No blocked tasks",
};
const active = (task: Task) =>
  ["connecting", "running", "validating"].includes(task.state);
function Dot({ ok, muted = false }: { ok?: boolean; muted?: boolean }) {
  return <span className={`dot ${muted ? "muted" : ok ? "green" : "amber"}`} />;
}
function Badge({ state, label }: { state: string; label?: string }) {
  return (
    <span className={`badge ${state}`}>
      {label || state.replaceAll("_", " ")}
    </span>
  );
}
function Panel({
  title,
  icon: Icon,
  extra,
  children,
  className = "",
}: {
  title: string;
  icon: typeof Cpu;
  extra?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-head">
        <h2>
          <Icon size={18} />
          {title}
        </h2>
        {extra}
      </header>
      {children}
    </section>
  );
}
function App() {
  const [workFilter, setWorkFilter] = useState<WorkFilter>("All");
  const [page, setPage] = useState<Page>("Studio");
  const [executionMode, setExecutionMode] = useState<"local" | "codex">(() => {
    const saved = localStorage.getItem("zarduk.executionMode");
    return saved === "codex" ? "codex" : "local";
  });
  useEffect(() => {
    localStorage.setItem("zarduk.executionMode", executionMode);
  }, [executionMode]);
  const preferredProvider = executionMode === "local" ? "local" : "cloud";
  const [providerNotice, setProviderNotice] = useState("");
  const chooseMode = (mode: "local" | "codex") => {
    setExecutionMode(mode);
    setProviderNotice("");
  };
  const [clearingHistory, setClearingHistory] = useState(false);
  const [changingAutoApproval, setChangingAutoApproval] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [state, setState] = useState<Snapshot>(initial);
  const [health, setHealth] = useState<Health>();
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [studioCreatorOpen, setStudioCreatorOpen] = useState(false);
  const [projectAccessBusy, setProjectAccessBusy] = useState(false);
  const [projectId, setProjectId] = useState("workspace");
  const [departmentId, setDepartmentId] = useState(
    () => localStorage.getItem("studio.department") || "studio",
  );
  const initialRoomLoaded = useRef(false);
  useEffect(() => {
    localStorage.setItem("studio.department", departmentId);
  }, [departmentId]);
  useEffect(() => {
    if (initialRoomLoaded.current || !state.organization) return;
    initialRoomLoaded.current = true;
    const d = state.organization.departments.find(
      (d) => d.id === departmentId && !d.disabled,
    );
    const target =
      d ||
      state.organization.departments.find(
        (d) => d.id === "studio" && !d.disabled,
      ) ||
      state.organization.departments.find((d) => !d.disabled);
    if (target) {
      setDepartmentId(target.id);
      setProjectId(target.projectId);
    }
  }, [state.organization, departmentId]);
  const [guideStep, setGuideStep] = useState<
    "agent" | "provider" | "approval" | "done"
  >(() => {
    const saved = localStorage.getItem("zarduk.startupGuide.v1");
    return saved === "done" || saved === "approval" || saved === "provider"
      ? saved
      : "agent";
  });
  useEffect(() => {
    localStorage.setItem("zarduk.startupGuide.v1", guideStep);
  }, [guideStep]);
  const [guidedLibrary, setGuidedLibrary] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryAgent, setLibraryAgent] = useState<string>();
  const [libraryTab, setLibraryTab] = useState<"team" | "templates">("team");
  const [allAgents, setAllAgents] = useState<AgentDefinition[]>([]);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [taskModal, setTaskModal] = useState(false);
  const [taskPrompt, setTaskPrompt] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [launching, setLaunching] = useState(false);
  const [selectedRun, setSelectedRun] = useState<string>();
  const [runEvents, setRunEvents] = useState<StudioEvent[]>([]);
  const [filter, setFilter] = useState("all");
  const [projectDetails, setProjectDetails] = useState<ProjectDetails>();
  const [registryAgents, setAgents] = useState<AgentDefinition[]>([]);
  const agents = registryAgents.filter(
    (a) => a.departmentId === departmentId && a.workspaceId === projectId,
  );
  const [taskAgent, setTaskAgent] = useState("");
  const registryScope = useRef("");
  useEffect(() => {
    const scope = `${departmentId}/${projectId}`;
    registryScope.current = scope;
    let current = true;
    setTaskAgent("");
    setAgents([]);
    api<AgentDefinition[]>(
      `/org/registry?departmentId=${departmentId}&projectId=${projectId}&includeDisabled=true`,
    )
      .then((value) => {
        if (current) setAgents(value);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [projectId, departmentId]);
  const [settings, setSettings] = useState<StudioSettings>();
  const bottom = useRef<HTMLDivElement>(null);
  const chatScroll = useRef<HTMLDivElement>(null);
  const followChat = useRef(true);
  // Background polls report failures in the banner but clear their own
  // message once the server answers again (user-facing errors stay put).
  const pollError = useRef("");
  const pollFailed = useCallback((e: unknown) => {
    pollError.current = (e as Error).message;
    setError(pollError.current);
  }, []);
  const pollRecovered = useCallback(() => {
    if (!pollError.current) return;
    const stale = pollError.current;
    pollError.current = "";
    setError((current) => (current === stale ? "" : current));
  }, []);
  const refresh = useCallback(async () => {
    try {
      const value = await api<Snapshot>("/state");
      setState(value);
      setLoading(false);
      pollRecovered();
    } catch (e) {
      pollFailed(e);
      setLoading(false);
    }
  }, [pollFailed, pollRecovered]);
  const refreshHealth = useCallback(async () => {
    try {
      setHealth(await api<Health>("/health"));
      pollRecovered();
    } catch (e) {
      pollFailed(e);
    }
  }, [pollFailed, pollRecovered]);
  useEffect(() => {
    void refresh();
    void refreshHealth();
    const poll = setInterval(() => {
      void refresh();
      void refreshHealth();
    }, 10000);
    const events = new EventSource("/api/events?replay=live");
    let debounce: ReturnType<typeof setTimeout>;
    events.addEventListener("connected", () => {
      setConnected(true);
      void refresh();
    });
    events.onerror = () => setConnected(false);
    events.addEventListener("update", (event) => {
      const value: StudioEvent = JSON.parse(event.data);
      if (value.kind === "provider.fallback") {
        setExecutionMode("local");
        setProviderNotice(
          "Cloud reached its usage limit. Local is now selected.",
        );
      }
      setState((old) => ({
        ...old,
        events: [...old.events.filter((e) => e.id !== value.id), value]
          .sort((a, b) => a.id - b.id)
          .slice(-500),
      }));
      clearTimeout(debounce);
      debounce = setTimeout(() => void refresh(), 150);
    });
    events.addEventListener("chat", (event) => {
      const value: ChatMessage = JSON.parse(event.data);
      setState((old) => ({
        ...old,
        messages: old.messages.some((m) => m.id === value.id)
          ? old.messages.map((m) => (m.id === value.id ? value : m))
          : [...old.messages, value],
      }));
    });
    return () => {
      clearTimeout(debounce);
      clearInterval(poll);
      events.close();
    };
  }, [refresh, refreshHealth]);
  useEffect(() => {
    if (followChat.current && chatScroll.current)
      chatScroll.current.scrollTop = chatScroll.current.scrollHeight;
  }, [state.messages, projectId, departmentId]);
  useEffect(() => {
    if (page === "Connectors")
      api<ProjectDetails>(`/projects/${projectId}`)
        .then(setProjectDetails)
        .catch((e) => setError(e.message));
    if (page === "Connectors")
      api<StudioSettings>("/settings")
        .then(setSettings)
        .catch((e) => setError(e.message));
  }, [page, projectId]);
  // Only refetch when the selected run itself logs something, and then only
  // the new rows: streamed output adds an event per line.
  const latestRunEventId = selectedRun
    ? state.events.findLast((e) => e.taskId === selectedRun)?.id
    : undefined;
  const runEventsLoaded = useRef<{ taskId: string; lastId: number }>(undefined);
  useEffect(() => {
    // A new selection (or history cleared under it) always starts from scratch.
    runEventsLoaded.current = undefined;
  }, [selectedRun]);
  useEffect(() => {
    if (!selectedRun) return;
    let current = true;
    const loaded = runEventsLoaded.current;
    const after = loaded?.taskId === selectedRun ? loaded.lastId : 0;
    if (after && latestRunEventId !== undefined && latestRunEventId <= after)
      return;
    void api<StudioEvent[]>(
      `/tasks/${selectedRun}/events${after ? `?after=${after}` : ""}`,
    )
      .then((events) => {
        if (!current) return;
        setRunEvents((old) =>
          after ? [...old.filter((e) => e.id <= after), ...events] : events,
        );
        runEventsLoaded.current = {
          taskId: selectedRun,
          lastId: events.at(-1)?.id ?? after,
        };
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [selectedRun, latestRunEventId]);
  useEffect(() => {
    if (!taskModal) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTaskModal(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [taskModal]);
  const messages = state.messages.filter(
    (m) => m.projectId === projectId && departmentOf(m) === departmentId,
  );
  const tasks = state.tasks.filter(
    (t) => t.projectId === projectId && departmentOf(t) === departmentId,
  );
  const archivedTasks = state.tasks.filter(
    (t) => !state.projects.some((p) => p.id === t.projectId),
  );
  const scopedHistory = showArchived
    ? state.tasks.filter(
        (t) =>
          tasks.some((current) => current.id === t.id) ||
          archivedTasks.some((old) => old.id === t.id),
      )
    : tasks;
  const clearedIds = new Set(state.clearedTaskIds || []);
  const historyTasks = scopedHistory.filter((t) => !clearedIds.has(t.id));
  const epicHistory = historyTasks.filter((t) => t.epic);
  const standaloneHistory = historyTasks.filter((t) => !t.epic && !t.epicId);
  const taskListHistory = [...epicHistory, ...standaloneHistory];
  const finishedHistory = historyTasks.filter((t) =>
    ["completed", "failed", "cancelled", "interrupted"].includes(t.state),
  );
  const hiddenHistory = scopedHistory.filter((t) => clearedIds.has(t.id));
  const changeHistory = async (restore = false, onlyIds?: string[]) => {
    const ids = (restore ? hiddenHistory : finishedHistory)
      .filter((t) => !onlyIds || onlyIds.includes(t.id))
      .map((t) => t.id);
    if (!ids.length || clearingHistory) return;
    setClearingHistory(true);
    try {
      for (let i = 0; i < ids.length; i += 1000)
        await api(`/tasks/history/${restore ? "restore" : "clear"}`, {
          taskIds: ids.slice(i, i + 1000),
        });
      if (!restore && selectedRun && ids.includes(selectedRun))
        setSelectedRun(undefined);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setClearingHistory(false);
    }
  };
  const running = tasks.filter(active);
  const currentRoom = state.organization?.departments.find(
    (room) => room.id === departmentId && !room.disabled,
  );
  const roomMembers =
    state.organization?.instances.filter(
      (a) => a.departmentId === departmentId && !a.removedAt && a.enabled,
    ) || [];
  const roomSpecialists = roomMembers.filter((a) => {
    const t = state.organization?.templates.find((t) => t.id === a.templateId);
    return !t || !isCoordinator(t);
  });
  // "Project Manager, Developer and 7 more": a sentence, not the whole roster.
  const teamSummary = (() => {
    const names = [
      ...roomMembers.filter((a) => !roomSpecialists.includes(a)),
      ...roomSpecialists,
    ].map((a) => a.name);
    const unique = [...new Set(names)];
    if (unique.length <= 3)
      return unique.join(", ").replace(/, ([^,]*)$/, " and $1");
    return `${unique.slice(0, 2).join(", ")} and ${unique.length - 2} more`;
  })();
  const [addingStarterTeam, setAddingStarterTeam] = useState(false);
  const [confirmRevert, setConfirmRevert] = useState<string>();
  // A swap suggestion reopened from the notification history, shown for its
  // own mode without changing the header's Local/Cloud choice.
  const [swapReview, setSwapReview] = useState<{
    roomId: string;
    mode: "local" | "cloud";
  }>();
  useEffect(() => setSwapReview(undefined), [executionMode]);
  const addStarterTeam = async () => {
    if (!currentRoom) return;
    setAddingStarterTeam(true);
    try {
      for (const [key, name] of [
        ["developer", "Developer"],
        ["qa_tester", "QA Tester"],
      ])
        await api("/org/instances", {
          templateId: localAgentTemplateId(key),
          preferredProvider,
          departmentId: currentRoom.id,
          name,
        });
      await refreshAll();
      setGuideStep("provider");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAddingStarterTeam(false);
    }
  };
  const currentWork = tasks.filter(
    (t) =>
      !clearedIds.has(t.id) &&
      (active(t) ||
        [
          "queued",
          "waiting_dependency",
          "awaiting_approval",
          "blocked",
        ].includes(t.state) ||
        (t.state === "draft" && !!(t.intake || t.epic))),
  );
  const workByFilter: Record<WorkFilter, Task[]> = {
    All: currentWork,
    Running: running,
    Queued: currentWork.filter((t) => t.state === "queued"),
    "Needs review": currentWork.filter(
      (t) =>
        t.state === "awaiting_approval" || t.epic?.phase === "awaiting_owner",
    ),
    Blocked: currentWork.filter(
      (t) => t.state === "blocked" || t.epic?.phase === "blocked",
    ),
  };
  const visibleWork = workByFilter[workFilter];
  // Notify (opt-in, background tab only) when new work starts waiting for the
  // owner. The first snapshot only seeds the list, so reloads stay quiet.
  const waitingForOwner = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (loading) return;
    const waiting = state.tasks.filter(
      (t) =>
        t.state === "awaiting_approval" ||
        (t.epic?.phase === "awaiting_owner" && t.state === "draft"),
    );
    const seen = waitingForOwner.current;
    waitingForOwner.current = new Set(waiting.map((t) => t.id));
    if (!seen) return;
    for (const t of waiting.filter((t) => !seen.has(t.id))) {
      const signoff = t.epic?.phase === "awaiting_owner";
      const title = signoff
        ? "Epic ready for your sign-off"
        : "Waiting for your approval";
      const body = `${t.title}${t.assignment?.instanceName ? ` · ${t.assignment.instanceName}` : ""}`;
      // Always kept in the in-app history; a browser notification is opt-in.
      addNotification({
        id: `${signoff ? "signoff" : "approval"}-${t.id}`,
        kind: signoff ? "signoff" : "approval",
        title,
        body,
        taskId: t.id,
      });
      notifyOwner(title, body, `zarduk-${t.id}`);
    }
  }, [state.tasks, loading]);
  const project = state.projects.find((p) => p.id === projectId);
  const autoApprovalScope = state.autoApprovalScopes?.find(
    (scope) =>
      scope.departmentId === departmentId && scope.projectId === projectId,
  );
  const autoApprove = !!autoApprovalScope;
  const autoApprovalLevel = autoApprovalScope?.level ?? "all";
  const autoApprovalDescription =
    "Automatically approve work in this room and workspace. Safe (the default) approves only local, read-only runs. All also approves cloud runs, workspace edits and manager routing. High-risk changes and final epic sign-off always need you.";
  const toggleAutoApproval = async (
    enabled = !autoApprove,
    level: "safe" | "all" = "safe",
  ) => {
    setChangingAutoApproval(true);
    try {
      const { autoApprovalScopes } = await api<
        Pick<Snapshot, "autoApprovalScopes">
      >("/studio/auto-approval", {
        departmentId,
        projectId,
        enabled,
        level,
      });
      setState((previous) => ({ ...previous, autoApprovalScopes }));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setChangingAutoApproval(false);
    }
  };
  const workerOnline = health?.opencode.status === "online";
  const chatBusy = messages.some((m) => m.state === "streaming");
  const selected = state.tasks.find((t) => t.id === selectedRun);
  // The live snapshot omits bulky detail (diffs); load the full task when one
  // is open, and again when it finishes or its changes are recorded.
  const [selectedDetail, setSelectedDetail] = useState<Task>();
  useEffect(() => {
    if (!selectedRun) return setSelectedDetail(undefined);
    let current = true;
    void api<Task>(`/tasks/${selectedRun}`)
      .then((task) => {
        if (current) setSelectedDetail(task);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [selectedRun, selected?.finishedAt, selected?.changes.length]);
  const selectedDiffs =
    selectedDetail?.id === selectedRun ? selectedDetail?.diffs : undefined;
  const parentEpic =
    selected?.epicId && state.tasks.find((t) => t.id === selected.epicId);
  const selectedArchived =
    !!selected && !state.projects.some((p) => p.id === selected.projectId);
  const act = async (operation: () => Promise<unknown>) => {
    try {
      await operation();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const send = async (content: string) => {
    if (!content.trim() || sending || chatBusy) return;
    setSending(true);
    followChat.current = true;
    try {
      await api("/chat", {
        projectId,
        departmentId,
        executionMode,
        content: content.trim(),
      });
      setDraft("");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const newTask = (prompt = "") => {
    setTaskPrompt(prompt);
    setTaskTitle(prompt ? prompt.split("\n")[0].slice(0, 100) : "");
    setTaskModal(true);
  };
  const launch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (launching) return;
    setLaunching(true);
    try {
      const selectedAgent =
        agents.find((a) => a.id === taskAgent) ||
        agents.find(
          (a) => a.id === "studio_engineer" || a.id === "dev_gameplay",
        ) ||
        agents[0];
      const task = await api<Task>("/tasks", {
        projectId,
        title: taskTitle,
        prompt: taskPrompt,
        provider: executionMode === "codex" ? "cloud" : "local",
        executionMode,
        agentId: selectedAgent?.id,
        agentInstanceId: selectedAgent?.id,
        checkpoint: selectedAgent?.readOnly === false,
        departmentId,
      });
      setTaskModal(false);
      setSelectedRun(task.id);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLaunching(false);
    }
  };
  useEffect(() => {
    void api<AgentDefinition[]>("/org/registry")
      .then(setAllAgents)
      .catch((e) => setError(e.message));
  }, [state.organization]);
  const selectProject = async (
    id: string,
    access?: "project" | "restricted",
  ) => {
    setProjectAccessBusy(true);
    try {
      await api(`/org/departments/${departmentId}`, {
        projectId: id,
        ...(access ? { executionAccess: access } : {}),
      });
      setProjectId(id);
      setSelectedRun(undefined);
      await refresh();
      const updatedAgents = await api<AgentDefinition[]>(
        `/org/registry?departmentId=${departmentId}&projectId=${id}&includeDisabled=true`,
      );
      registryScope.current = `${departmentId}/${id}`;
      setAgents(updatedAgents);
    } finally {
      setProjectAccessBusy(false);
    }
  };
  const switchDepartment = (id: string) => {
    const d = state.organization?.departments.find((d) => d.id === id);
    if (!d) return;
    // An explicit choice wins over a late initial snapshot/bootstrap effect.
    initialRoomLoaded.current = true;
    registryScope.current = `${id}/${d.projectId}`;
    setAgents([]);
    setDepartmentId(id);
    setProjectId(d.projectId);
    setSelectedRun(undefined);
    setTaskAgent("");
    setDraft("");
  };
  const refreshAll = () => {
    void refresh();
    const scope = `${departmentId}/${projectId}`;
    void api<AgentDefinition[]>(
      `/org/registry?departmentId=${departmentId}&projectId=${projectId}&includeDisabled=true`,
    )
      .then((value) => {
        if (registryScope.current === scope) setAgents(value);
      })
      .catch((e) => setError(e.message));
  };
  const openRun = (id: string) => {
    const task = state.tasks.find((t) => t.id === id);
    if (
      task &&
      state.projects.some((p) => p.id === task.projectId) &&
      state.organization?.departments.some(
        (d) => d.id === departmentOf(task) && !d.disabled,
      )
    ) {
      setDepartmentId(departmentOf(task));
      setProjectId(task.projectId);
    }
    setSelectedRun(id);
    setPage("Tasks");
  };
  const taskList = () => (
    <div className="task-list">
      {visibleWork.map((task) => (
        <article className="task" key={task.id}>
          <span className={`agent-icon ${active(task) ? "working" : ""}`}>
            <Code2 size={20} />
          </span>
          <div className="task-body">
            <button
              className="text-button task-link"
              onClick={() => openRun(task.id)}
            >
              {task.title}
            </button>
            <p>
              <Radio size={12} />
              {task.reference && (
                <>
                  <code className="task-reference">{task.reference}</code>{" "}
                  ·{" "}
                </>
              )}
              {task.epic ? (
                "Epic · Project Manager"
              ) : (
                <>
                  {task.assignment?.instanceName ||
                    task.agentId ||
                    "Unassigned"}{" "}
                  · {task.provider.toUpperCase()} · {task.model}
                </>
              )}
            </p>
            <div className="task-meta">
              <Badge state={task.state} label={taskStateLabel(task)} />
              {!task.epic && (
                <span>
                  {taskDuration(task)} · {taskTokens(task)}
                </span>
              )}
              {task.exitCode !== null && <span>Exit {task.exitCode}</span>}
            </div>
            {task.error && <p className="error-text">{task.error}</p>}
          </div>
          {task.epic ? null : !state.projects.some(
              (p) => p.id === task.projectId,
            ) ? (
            <span className="subtle">Archived</span>
          ) : !["completed", "failed", "cancelled", "interrupted"].includes(
              task.state,
            ) ? (
            <button
              className="icon-button"
              aria-label={`Cancel ${task.title}`}
              title="Cancel task"
              onClick={() =>
                void act(() => api(`/tasks/${task.id}/cancel`, {}))
              }
            >
              <Square size={14} />
            </button>
          ) : (
            !task.epicId &&
            task.state !== "completed" && (
              <button
                className="icon-button"
                title="Retry as a new run"
                aria-label={`Retry ${task.title}`}
                onClick={() =>
                  void act(() => api(`/tasks/${task.id}/retry`, {}))
                }
              >
                <RefreshCw size={14} />
              </button>
            )
          )}
        </article>
      ))}
      {visibleWork.length === 0 && (
        <div className="empty tasks-empty">
          <strong>{emptyWork[workFilter]}</strong>
          {workFilter === "All" ? (
            <p>Submit a task above to get started.</p>
          ) : (
            <button
              className="text-button"
              onClick={() => setWorkFilter("All")}
            >
              Show all current work
            </button>
          )}
        </div>
      )}
    </div>
  );
  const visibleEvents = state.events.filter(
    (e) =>
      showArchived ||
      (e.taskId
        ? state.tasks.some(
            (t) =>
              t.id === e.taskId &&
              state.projects.some((p) => p.id === t.projectId),
          )
        : e.id >= (state.workspaceEventStart || 0) &&
          !e.kind.startsWith("godot.")),
  );
  const activityPanel = (
    <Panel
      title="Activity Log"
      icon={Terminal}
      className="activity-panel"
      extra={
        <>
          <span className="live-label">
            <Dot ok={connected} />
            {connected ? "Live" : "Reconnecting"}
          </span>
          <select
            aria-label="Filter activity"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">All events</option>
            <option value="task">Task events</option>
            <option value="opencode">OpenCode</option>
            <option value="codex">Codex</option>
            <option value="chat">Manager chat</option>
            <option value="files">File changes</option>
          </select>
        </>
      }
    >
      <div className="event-list" role="log" aria-label="Activity events">
        {visibleEvents
          .filter(
            (e) =>
              (filter === "all" || e.kind.startsWith(filter)) &&
              (!e.taskId ||
                (showArchived ? scopedHistory : tasks).some(
                  (t) => t.id === e.taskId,
                )),
          )
          .slice(-100)
          .reverse()
          .map((event) => (
            <div className="event" key={event.id}>
              <time>{time(event.createdAt)}</time>
              <span
                className={
                  event.kind.includes("failed") || event.kind.includes("error")
                    ? "event-icon failed"
                    : "event-icon"
                }
              >
                {event.kind.includes("completed") ? (
                  <Check size={14} />
                ) : event.kind.startsWith("opencode") ? (
                  <Code2 size={14} />
                ) : (
                  <ArrowRight size={14} />
                )}
              </span>
              <span>{eventSummary(event)}</span>
              {event.taskId && (
                <button
                  className="text-button event-run"
                  onClick={() => openRun(event.taskId!)}
                >
                  View task <ArrowRight size={11} />
                </button>
              )}
            </div>
          ))}
        {!visibleEvents.length && (
          <div className="log-empty">
            <Terminal size={18} />
            <span>
              No activity yet. Manager responses and task events will appear
              here.
            </span>
          </div>
        )}
      </div>
    </Panel>
  );
  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="brand">
          <span>Zarduk</span>
          <span className="version">V3</span>
        </div>
        <div className="top-controls">
          <div className="top-mode-controls">
            <div
              className="execution-switch"
              role="radiogroup"
              onKeyDown={(e) => {
                const modes = ["local", "codex"] as const;
                const index = modes.indexOf(executionMode);
                const next =
                  e.key === "ArrowRight" || e.key === "ArrowDown"
                    ? 1 - index
                    : e.key === "ArrowLeft" || e.key === "ArrowUp"
                      ? 1 - index
                      : e.key === "Home"
                        ? 0
                        : e.key === "End"
                          ? 1
                          : -1;
                if (next < 0) return;
                e.preventDefault();
                chooseMode(modes[next]);
                e.currentTarget
                  .querySelectorAll<HTMLButtonElement>('[role="radio"]')
                  [next]?.focus();
              }}
              aria-label="Execution mode"
              title="Choose where agents run. Local uses Ollama. Cloud uses your connected subscription and falls back to Local on a usage limit."
            >
              {(
                [
                  ["local", "Local"],
                  ["codex", "Cloud"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  tabIndex={executionMode === mode ? 0 : -1}
                  aria-checked={executionMode === mode}
                  onClick={() => chooseMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="approval-switch"
              role="switch"
              aria-checked={autoApprove}
              aria-description={autoApprovalDescription}
              title={autoApprovalDescription}
              disabled={
                changingAutoApproval ||
                projectAccessBusy ||
                !project ||
                currentRoom?.projectId !== projectId
              }
              onClick={() => void toggleAutoApproval()}
            >
              <span className="approval-switch-track" aria-hidden="true" />
              Auto-approve
            </button>
            {autoApprove && (
              <select
                className="approval-level"
                aria-label="Auto-approve scope"
                title={autoApprovalDescription}
                value={autoApprovalLevel}
                disabled={changingAutoApproval}
                onChange={(e) =>
                  void toggleAutoApproval(
                    true,
                    e.target.value as "safe" | "all",
                  )
                }
              >
                <option value="safe">Safe · local read-only</option>
                <option value="all">All routine work</option>
              </select>
            )}
          </div>
          <label className="project-select org-context-select">
            <select
              aria-label="Selected department"
              data-tip="The room (studio) you're working in. Each room has its own team and project folder."
              value={departmentId}
              onChange={(e) => switchDepartment(e.target.value)}
            >
              {(
                state.organization?.departments || [
                  { id: "studio", name: "General Workspace", disabled: false },
                ]
              )
                .filter((d) => !d.disabled)
                .map((d) => (
                  <option value={d.id} key={d.id}>
                    {d.name}
                  </option>
                ))}
            </select>
          </label>
          <button
            className="icon-button"
            aria-label="New studio"
            data-tip="New studio: create a room with its own team for a project folder."
            disabled={!state.projects.length}
            onClick={() => setStudioCreatorOpen(true)}
          >
            <Plus size={17} />
          </button>
          <label className="project-select">
            <Folder size={16} />
            <select
              aria-label="Selected workspace"
              data-tip={
                project
                  ? `Project folder for this room: ${project.path}. Agents only read and change files here.`
                  : "Choose the project folder this room works in."
              }
              value={projectId}
              title={project?.path}
              disabled={projectAccessBusy}
              onChange={(e) => {
                if (e.target.value === "__browse") setProjectPickerOpen(true);
                else
                  void selectProject(e.target.value).catch((e) =>
                    setError(e.message),
                  );
              }}
            >
              {state.projects.length ? (
                state.projects.map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.name}
                  </option>
                ))
              ) : (
                <option>Loading workspace…</option>
              )}
              <option value="__browse">Open project folder…</option>
            </select>
            <ChevronDown size={13} />
          </label>
          <select
            aria-label="Project tool access"
            data-tip="Project tools: agents can edit files, run terminal commands (builds, tests) and use the internet inside the Docker worker. Restricted tools: no terminal or internet. Writable runs always save a checkpoint first, so you can revert them."
            disabled={projectAccessBusy}
            value={
              state.organization?.departments.find((d) => d.id === departmentId)
                ?.executionAccess || "restricted"
            }
            onChange={(e) =>
              void selectProject(
                projectId,
                e.target.value as "project" | "restricted",
              ).catch((e) => setError(e.message))
            }
          >
            <option value="project">Project tools</option>
            <option value="restricted">Restricted tools</option>
          </select>
          <button
            className="connection"
            onClick={() => {
              setPage("Connectors");
            }}
            data-tip={
              health?.opencode.error
                ? `OpenCode worker: ${health.opencode.error}`
                : "OpenCode worker: runs agent tasks in the Docker worker. Click for connection settings."
            }
          >
            <Dot ok={workerOnline} />
            <span>OpenCode</span>
          </button>
          <LocalModelSelect
            compact
            health={health}
            onChanged={refreshHealth}
            onError={setError}
          />
          <NotificationCenter
            onOpenTask={(id) => openRun(id)}
            onOpenRoom={(roomId, mode) => {
              if (roomId !== departmentId) switchDepartment(roomId);
              setSwapReview({ roomId, mode });
            }}
          />
          <button
            className="icon-button"
            aria-label="Settings & Connectors"
            data-tip="Settings & Connectors: theme, notifications, project guidance and model connections."
            onClick={() => setPage("Connectors")}
          >
            <Settings2 size={17} />
          </button>
        </div>
      </header>
      <aside className="sidebar">
        <nav aria-label="Main navigation">
          {nav.map((item) => (
            <button
              aria-label={pageLabel(item.name)}
              data-tip={item.tip}
              className={page === item.name ? "nav-item selected" : "nav-item"}
              key={item.name}
              onClick={() => setPage(item.name)}
            >
              <item.icon size={19} />
              <span>{pageLabel(item.name)}</span>
              {item.name === "Tasks" && running.length > 0 && (
                <b>{running.length}</b>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div>
            <Code2 size={18} />
            <strong>{project?.name || "Workspace"}</strong>
          </div>
          <p>
            <Dot ok={!!project} />
            {project ? "Workspace selected" : "Connecting"}
          </p>
          <small>
            <ShieldCheck size={13} />
            Local workspace
          </small>
          <span className="milestone">V3 · Autonomous studio</span>
        </div>
      </aside>
      <main className={page === "Studio World" ? "world-view" : ""}>
        <div className="page-heading">
          <div className="page-title">
            <span className="studio-mark">
              <Cpu size={31} />
            </span>
            <div>
              <h1>{page === "Studio" ? "Zarduk" : pageLabel(page)}</h1>
              <p>
                {page === "Studio"
                  ? "What would you like to work on?"
                  : pageDescriptions[page]}
              </p>
            </div>
          </div>
        </div>
        {providerNotice && <p role="status">{providerNotice}</p>}
        {page === "Studio" && (
          <SetupCheck
            health={health}
            onOpenSettings={() => setPage("Connectors")}
            onRecheck={() => void refreshHealth()}
          />
        )}
        {page === "Studio" &&
          currentRoom &&
          (guideStep === "done" ? (
            <button
              className="button small"
              onClick={() => setGuideStep("agent")}
            >
              Quick guide
            </button>
          ) : (
            <section
              className="panel startup-guide"
              aria-label="Quick start guide"
            >
              <header className="panel-head">
                <h2>Set up your room</h2>
                <button
                  className="button small"
                  onClick={() => setGuideStep("done")}
                >
                  Skip guide
                </button>
              </header>
              {guideStep === "agent" && (
                <div>
                  <h3>1. Put a team in this room</h3>
                  <p>
                    {roomSpecialists.length
                      ? `${currentRoom.name} has ${teamSummary}. Add more specialists from the agent library whenever this project needs them.`
                      : "Your Project Manager needs specialists to hand work to. Start with a Developer and a QA Tester (compact profiles that suit local models), or pick specialists from the library."}
                  </p>
                  {!roomSpecialists.length && (
                    <button
                      className="button primary"
                      disabled={addingStarterTeam}
                      onClick={() => void addStarterTeam()}
                    >
                      {addingStarterTeam
                        ? "Adding…"
                        : "Add Developer and QA Tester"}
                    </button>
                  )}
                  <button
                    className={
                      roomSpecialists.length ? "button primary" : "button"
                    }
                    onClick={() => {
                      setLibraryAgent(undefined);
                      setLibraryTab("templates");
                      setGuidedLibrary(true);
                      setLibraryOpen(true);
                    }}
                  >
                    Browse the agent library
                  </button>
                  <button
                    className="button"
                    onClick={() => setGuideStep("provider")}
                  >
                    Continue
                  </button>
                </div>
              )}
              {guideStep === "provider" && (
                <div>
                  <h3>2. Choose where agents run</h3>
                  <p>
                    Start Ollama and choose an installed model in Connectors →
                    Local LLM, then select Local in the header. For Cloud, open
                    Connectors, connect your ChatGPT subscription, and enable
                    approved Codex tasks. Cloud uses Local when the provider
                    reports a usage limit.
                  </p>
                  <button
                    className="button"
                    onClick={() => setPage("Connectors")}
                  >
                    Open Connectors
                  </button>
                  <button
                    className="button"
                    onClick={() =>
                      document
                        .querySelector<HTMLButtonElement>(
                          '.execution-switch [aria-checked="true"]',
                        )
                        ?.focus()
                    }
                  >
                    Go to provider switch
                  </button>
                  <button
                    className="button primary"
                    onClick={() => setGuideStep("approval")}
                  >
                    Continue with{" "}
                    {executionMode === "local" ? "Local" : "Cloud"}
                  </button>
                </div>
              )}
              {guideStep === "approval" && (
                <div>
                  <h3>3. Choose how approvals work</h3>
                  <p>
                    Auto-approve starts at <strong>Safe</strong>: it approves
                    local, read-only runs for {currentRoom.name} in{" "}
                    {project?.name}, so nothing leaves this computer and no
                    files change without you. Switch it to{" "}
                    <strong>All routine work</strong> in the header to also
                    approve cloud runs, edits and manager routing. High-risk
                    work and final epic sign-off always need your review.
                  </p>
                  <button
                    className="button"
                    disabled={
                      changingAutoApproval ||
                      projectAccessBusy ||
                      currentRoom.projectId !== projectId
                    }
                    onClick={() => void toggleAutoApproval()}
                  >
                    {autoApprove ? "Turn off" : "Turn on"} Auto-approve
                  </button>
                  <button
                    className="button primary"
                    onClick={() => setGuideStep("done")}
                  >
                    Finish guide
                  </button>
                </div>
              )}
            </section>
          ))}
        {error && (
          <div className="error-banner" role="alert">
            <CircleHelp size={16} />
            <span>{error}</span>
            <button
              className="icon-button"
              aria-label="Dismiss error"
              onClick={() => setError("")}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {loading && (
          <div className="loading">
            <LoaderCircle size={16} className="spin" />
            Connecting to your workspace…
          </div>
        )}
        {page === "Studio World" && (
          <StudioWorld
            executionMode={executionMode}
            snapshot={state}
            health={health}
            agents={agents.filter(
              (a) =>
                a.departmentId === departmentId && a.workspaceId === projectId,
            )}
            projectId={projectId}
            departmentId={departmentId}
            onDepartment={switchDepartment}
            onSkills={(id) => {
              setLibraryAgent(id);
              setLibraryTab(id ? "team" : "templates");
              setLibraryOpen(true);
            }}
            connected={connected}
            onDirector={() => {
              setPage("Studio");
            }}
            onTask={openRun}
            onChanged={async () => {
              refreshAll();
              await refreshHealth();
            }}
            onError={setError}
          />
        )}
        <div hidden={page !== "Studio"}>
          <div className="studio-simple">
            <div className="studio-composers">
              {(["quick", "epic"] as const).map((kind) => (
                <RoutingPanel
                  key={JSON.stringify([departmentId, projectId, kind])}
                  epic={kind === "epic"}
                  specialists={
                    kind === "quick"
                      ? roomMembers.filter(
                          (member) =>
                            member.permissions.projectIds.includes(projectId) &&
                            (executionMode !== "local" ||
                              member.executionTool !== "codex") &&
                            !skillIssues(
                              member,
                              state.organization?.skills || [],
                            ).length &&
                            state.organization?.templates.some(
                              (template) =>
                                template.id === member.templateId &&
                                !isCoordinator(template),
                            ),
                        )
                      : []
                  }
                  projectId={projectId}
                  departmentId={departmentId}
                  executionMode={executionMode}
                  onTask={(task) => {
                    setDepartmentId(departmentOf(task));
                    setProjectId(task.projectId);
                    setSelectedRun(task.id);
                    setPage("Tasks");
                    void refresh();
                  }}
                  onError={setError}
                />
              ))}
            </div>
            <details className="workflow-help">
              <summary>Which workflow should I use?</summary>
              <dl>
                <div>
                  <dt>Quick task</dt>
                  <dd>
                    For one change, such as moving a toolbar. Type @ to choose a
                    specialist, or let the manager assign one. Select “Review a
                    plan first” to see proposed steps before the run.
                  </dd>
                </div>
                <div>
                  <dt>Epic</dt>
                  <dd>
                    For a goal with several stages. The manager assigns work and
                    reviews each handoff. Open the epic in Tasks to give
                    feedback or approve the final result.
                  </dd>
                </div>
                <div>
                  <dt>Room Chat</dt>
                  <dd>
                    Tag a specialist for a direct assignment or ask for a status
                    update. You can open the linked task from their reply.
                  </dd>
                </div>
              </dl>
            </details>
            <Panel
              title="Current work"
              icon={ListTodo}
              extra={
                <button
                  className="text-button"
                  onClick={() => setPage("Tasks")}
                >
                  All tasks <ArrowRight size={14} />
                </button>
              }
            >
              <div
                className="work-filters"
                role="group"
                aria-label="Studio activity"
              >
                {workFilters.map((label) => (
                  <button
                    type="button"
                    key={label}
                    aria-pressed={workFilter === label}
                    data-tip={workFilterTips[label]}
                    onClick={() => setWorkFilter(label)}
                  >
                    {label}{" "}
                    <span>{loading ? "—" : workByFilter[label].length}</span>
                  </button>
                ))}
              </div>
              {page === "Studio" && taskList()}
            </Panel>
          </div>
        </div>
        {page === "Room Chat" && currentRoom && project && (
          <RoomChat
            departmentId={departmentId}
            projectId={projectId}
            executionMode={executionMode}
            name={currentRoom.name}
            members={roomMembers.filter((agent) =>
              agent.permissions.projectIds.includes(projectId),
            )}
            epics={tasks.flatMap((task) =>
              task.epic && task.reference && !clearedIds.has(task.id)
                ? [
                    {
                      id: task.id,
                      reference: task.reference,
                      title: task.title,
                    },
                  ]
                : [],
            )}
            openTask={openRun}
          />
        )}
        {page === "Agents" && state.organization && (
          <StudioAgents
            preferredProvider={preferredProvider}
            snapshot={state}
            departmentId={departmentId}
            onChanged={refreshAll}
            onError={setError}
            onConfigure={(id) => {
              setLibraryAgent(id);
              setLibraryTab("team");
              setLibraryOpen(true);
            }}
          />
        )}
        {["Tasks", "Logs"].includes(page) && !!archivedTasks.length && (
          <label className="archive-history-toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />{" "}
            Show archived workspace history ({archivedTasks.length})
          </label>
        )}
        {page === "Tasks" && (
          <div className="runs-layout">
            <Panel
              title="Tasks & history"
              icon={Clock3}
              extra={
                <div className="task-history-actions">
                  <button
                    className="button small"
                    disabled={
                      clearingHistory ||
                      (!finishedHistory.length && !hiddenHistory.length)
                    }
                    onClick={() =>
                      void changeHistory(
                        !finishedHistory.length && !!hiddenHistory.length,
                      )
                    }
                    title="Clear finished task history in this view. Queued and running tasks, logs and usage are kept. You can restore cleared history."
                  >
                    {!finishedHistory.length && hiddenHistory.length ? (
                      <RotateCcw size={14} />
                    ) : (
                      <Trash2 size={14} />
                    )}
                    {!finishedHistory.length && hiddenHistory.length
                      ? "Restore history"
                      : "Clear history"}
                  </button>
                  {!!hiddenHistory.length && !!finishedHistory.length && (
                    <button
                      className="text-button"
                      disabled={clearingHistory}
                      data-tip="Bring back finished tasks you cleared from this list. Nothing was deleted."
                      onClick={() => void changeHistory(true)}
                    >
                      Restore history
                    </button>
                  )}
                  <button
                    className="button small"
                    data-tip="Write a task yourself: choose the specialist, permissions and dependencies before anything runs."
                    onClick={() => newTask()}
                  >
                    <Plus size={14} />
                    New task
                  </button>
                </div>
              }
            >
              <div className="run-list">
                <h3 className="run-list-group">Epics</h3>
                {!epicHistory.length && (
                  <button
                    className="text-button run-list-group"
                    onClick={() => {
                      setPage("Studio");
                      requestAnimationFrame(() =>
                        document.getElementById("epic-goal")?.focus(),
                      );
                    }}
                  >
                    Start an epic in Studio <ArrowRight size={13} />
                  </button>
                )}
                {taskListHistory.map((t, index) => (
                  <React.Fragment key={t.id}>
                    {index === epicHistory.length && (
                      <h3 className="run-list-group">Standalone tasks</h3>
                    )}
                    <div className="run-history-row" data-run-id={t.id}>
                      <button
                        className={
                          selectedRun === t.id ? "run-item chosen" : "run-item"
                        }
                        onClick={() => setSelectedRun(t.id)}
                      >
                        <strong>{t.title}</strong>
                        <small>
                          {t.reference && (
                            <>
                              <code className="task-reference">
                                {t.reference}
                              </code>{" "}
                              ·{" "}
                            </>
                          )}
                          {t.epic ? (
                            "Epic · Project Manager"
                          ) : (
                            <>
                              {t.assignment?.instanceName || t.agentId} ·{" "}
                              {taskDuration(t)} · {taskTokens(t)}
                            </>
                          )}
                        </small>
                        <span>
                          <Badge state={t.state} label={taskStateLabel(t)} />
                          <time>{time(t.createdAt)}</time>
                        </span>
                      </button>
                      {[
                        "completed",
                        "failed",
                        "cancelled",
                        "interrupted",
                      ].includes(t.state) && (
                        <button
                          className="icon-button"
                          aria-label={`Delete ${t.title}`}
                          title="Delete from history; logs retained. Use Restore history to undo."
                          disabled={clearingHistory}
                          onClick={() => void changeHistory(false, [t.id])}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </React.Fragment>
                ))}
                {!taskListHistory.length && (
                  <div className="empty">
                    <Terminal size={28} />
                    <p>No tasks yet.</p>
                    <button className="button" onClick={() => newTask()}>
                      New task
                    </button>
                  </div>
                )}
              </div>
            </Panel>
            <Panel
              title={selected?.title || "Task details"}
              icon={Terminal}
              className="task-detail-panel"
              extra={
                selected && (
                  <div className="task-detail-meta">
                    {selected.reference && (
                      <code className="task-reference">
                        {selected.reference}
                      </code>
                    )}
                    <Badge
                      state={selected.state}
                      label={taskStateLabel(selected)}
                    />
                    {[
                      "completed",
                      "failed",
                      "cancelled",
                      "interrupted",
                    ].includes(selected.state) &&
                      !clearedIds.has(selected.id) && (
                        <button
                          className="button small"
                          disabled={clearingHistory}
                          title="Delete from history; logs retained"
                          onClick={() =>
                            void changeHistory(false, [selected.id])
                          }
                        >
                          <Trash2 size={14} />
                          {selected.epic ? "Hide epic" : "Delete task"}
                        </button>
                      )}
                  </div>
                )
              }
            >
              <div className="run-detail">
                {selected?.epic ? (
                  <EpicDetails
                    executionMode={executionMode}
                    key={selected.id}
                    task={selected}
                    tasks={state.tasks}
                    events={runEvents}
                    archived={selectedArchived}
                    conversationReadOnly={
                      selectedArchived ||
                      !state.organization?.departments.some(
                        (room) =>
                          room.id === selected.departmentId &&
                          !room.disabled &&
                          room.projectId === selected.projectId,
                      )
                    }
                    openTask={openRun}
                    onDeleted={() =>
                      setSelectedRun((current) =>
                        current === selected.id ? undefined : current,
                      )
                    }
                    refresh={() => void refresh()}
                    onError={setError}
                  />
                ) : selected ? (
                  <>
                    {parentEpic && (
                      <EpicBackLink
                        title={parentEpic.title}
                        onClick={() => openRun(parentEpic.id)}
                      />
                    )}
                    {selectedArchived && (
                      <p className="capability-note">
                        Archived workspace · {selected.projectId}. Historical
                        output and diffs are preserved. Create a new task in an
                        active workspace to continue this work.
                      </p>
                    )}
                    <div className="run-facts">
                      <span>
                        Agent{" "}
                        <b>
                          {selected.assignment?.instanceName ||
                            selected.agentId ||
                            "Unassigned"}
                        </b>
                      </span>
                      <span>
                        Time <b>{taskDuration(selected)}</b>
                      </span>
                      <span>
                        Tokens <b>{taskTokens(selected)}</b>
                      </span>
                      <span>
                        Provider{" "}
                        <b>
                          {selected.intake && !selected.assignment
                            ? "Pending assignment"
                            : selected.provider.toUpperCase()}
                        </b>
                      </span>
                      <span>
                        Model <b>{selected.model}</b>
                      </span>
                    </div>
                    {selected.result && !selected.epicId && (
                      <section
                        className="specialist-report"
                        aria-label="Specialist report"
                      >
                        <h3>Specialist report</h3>
                        <pre>{selected.result}</pre>
                      </section>
                    )}
                    {selected.state === "awaiting_approval" && (
                      <section
                        className="approval-instruction"
                        aria-label="Requested work"
                      >
                        <h3>Requested work</h3>
                        <pre className="task-instruction">
                          {selected.intake?.originalPrompt || selected.prompt}
                        </pre>
                      </section>
                    )}
                    <SpecialistPlan task={selected} />
                    {!selectedArchived && (
                      <CloudTaskControls
                        task={selected}
                        onChange={() => void refresh()}
                        onError={setError}
                      />
                    )}
                    {selected.state !== "awaiting_approval" && (
                      <details className="compact-details">
                        <summary>Task instruction</summary>
                        <pre className="task-instruction">
                          {selected.intake?.originalPrompt || selected.prompt}
                        </pre>
                      </details>
                    )}
                    {selected.error && (
                      <p className="error-text">{selected.error}</p>
                    )}
                    {!selected.intake?.plan && <QueueNotice task={selected} />}
                    {selected.epicId && <TaskComments task={selected} />}
                    <details className="compact-details">
                      <summary>
                        Changes & review ({selected.changes.length})
                      </summary>
                      <h3>
                        File changes{" "}
                        <span className="subtle">
                          Compared with pre-run hashes
                        </span>
                      </h3>
                      {selected.changeError ? (
                        <p className="error-text">
                          Comparison unavailable: {selected.changeError}
                        </p>
                      ) : selected.changes.length ? (
                        <ul className="file-changes">
                          {selected.changes.map((f) => (
                            <li key={f.path}>
                              <Badge state={f.kind} />
                              <code>{f.path}</code>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="subtle">
                          {!selected.finishedAt
                            ? "Changes will be measured after execution finishes."
                            : "No file changes detected."}
                        </p>
                      )}

                      <section className="diff-review">
                        <h3>File diffs & owner review</h3>
                        {selectedDiffs?.map((diff) => (
                          <details key={diff.path}>
                            <summary>{diff.path}</summary>
                            {diff.unavailable ? (
                              <p className="subtle">{diff.unavailable}</p>
                            ) : (
                              <pre>{diff.patch || "No textual difference"}</pre>
                            )}
                          </details>
                        ))}
                        {selected.preRunGit && (
                          <p className="subtle">
                            Pre-run Git:{" "}
                            {selected.preRunGit.available
                              ? selected.preRunGit.dirty
                                ? "pre-existing uncommitted changes"
                                : "clean tree"
                              : "no Git repository"}
                            .
                          </p>
                        )}
                        {selected.finishedAt &&
                          !selectedArchived &&
                          selected.changes.length > 0 && (
                            <>
                              <p className="subtle">
                                Review: {selected.reviewState || "pending"}.
                                Review does not commit or restore workspace
                                files.
                              </p>
                              <button
                                className="button"
                                data-tip="Mark these file changes as reviewed and OK. This records your decision; it doesn't commit anything."
                                onClick={() =>
                                  void act(() =>
                                    api(`/tasks/${selected.id}/review`, {
                                      decision: "accepted",
                                    }),
                                  )
                                }
                              >
                                Accept review
                              </button>{" "}
                              <button
                                className="button"
                                data-tip="Flag that this result needs more work. Send a follow-up task or feedback to get it fixed."
                                onClick={() =>
                                  void act(() =>
                                    api(`/tasks/${selected.id}/review`, {
                                      decision: "needs_changes",
                                    }),
                                  )
                                }
                              >
                                Request changes
                              </button>
                              {selected.revertedAt ? (
                                <p className="subtle">
                                  Changes reverted{" "}
                                  {new Date(
                                    selected.revertedAt,
                                  ).toLocaleString()}
                                  . The state before the revert is saved as a
                                  checkpoint.
                                </p>
                              ) : (
                                selected.checkpointRef &&
                                (confirmRevert === selected.id ? (
                                  <div
                                    className="revert-confirm"
                                    role="group"
                                    aria-label="Confirm revert"
                                  >
                                    <p>
                                      Restore {selected.changes.length} file
                                      {selected.changes.length === 1
                                        ? ""
                                        : "s"}{" "}
                                      to how they were before this run? Files it
                                      added are removed. Other files are not
                                      touched, and the current state is saved
                                      first so you can undo this.
                                    </p>
                                    <button
                                      className="button danger"
                                      onClick={() => {
                                        setConfirmRevert(undefined);
                                        void act(() =>
                                          api(`/tasks/${selected.id}/revert`, {
                                            confirmRevert: true,
                                          }),
                                        );
                                      }}
                                    >
                                      Revert changes
                                    </button>{" "}
                                    <button
                                      className="button"
                                      onClick={() =>
                                        setConfirmRevert(undefined)
                                      }
                                    >
                                      Keep changes
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    className="button"
                                    disabled={
                                      !terminalStates.has(selected.state)
                                    }
                                    data-tip="Put the files this task changed back the way they were before it ran. You'll confirm first, and the current state is saved so you can undo."
                                    onClick={() =>
                                      setConfirmRevert(selected.id)
                                    }
                                  >
                                    Revert changes…
                                  </button>
                                ))
                              )}
                            </>
                          )}
                      </section>
                    </details>
                    {selected.validation && (
                      <section>
                        <h3>Linked QA report</h3>
                        <p className="subtle">
                          {selected.validation.state} · exit{" "}
                          {selected.validation.exitCode ?? "pending"} ·{" "}
                          {selected.validation.scope}
                        </p>
                        <pre className="run-output">
                          {selected.validation.output.replace(
                            /\x1b\[[0-?]*[ -/]*[@-~]/g,
                            "",
                          )}
                        </pre>
                      </section>
                    )}
                    <details
                      className="compact-details"
                      open={active(selected)}
                    >
                      <summary>
                        Execution logs ·{" "}
                        {
                          runEvents.filter(
                            (event) => event.taskId === selected.id,
                          ).length
                        }{" "}
                        events
                      </summary>
                      <pre className="run-output" aria-label="Run output">
                        {runEvents
                          .filter((event) => event.taskId === selected.id)
                          .map(
                            (e) =>
                              `[${time(e.createdAt)}] ${eventSummary(e)}\n`,
                          )
                          .join("\n") || "Waiting for output…"}
                      </pre>
                    </details>
                    {!selectedArchived &&
                      (active(selected) ||
                        (selected.epicId &&
                          [
                            "draft",
                            "queued",
                            "waiting_dependency",
                            "blocked",
                          ].includes(selected.state))) && (
                        <button
                          className="button danger"
                          onClick={() =>
                            void act(() =>
                              api(`/tasks/${selected.id}/cancel`, {}),
                            )
                          }
                        >
                          <Square size={14} />
                          {selected.epicId ? "Cancel subtask" : "Cancel task"}
                        </button>
                      )}
                  </>
                ) : (
                  <div className="empty">
                    <Terminal size={30} />
                    <h3>Select a task</h3>
                    <p>
                      View its actual output,
                      <br />
                      exit status and changed files.
                    </p>
                  </div>
                )}
              </div>
            </Panel>
          </div>
        )}
        {page === "Logs" && activityPanel}
        {page === "Connectors" && (
          <Panel title="Settings" icon={Settings2}>
            <SettingsPanel />
          </Panel>
        )}
        {page === "Connectors" && project && (
          <Panel title="Project guidance (AGENTS.md)" icon={FolderGit2}>
            <ProjectGuidance
              projectId={project.id}
              projectName={project.name}
            />
          </Panel>
        )}
        {page === "Connectors" && (
          <Panel title="Provider connections" icon={Settings2}>
            {settings ? (
              <ConnectionGuides
                settings={settings}
                health={health}
                onChanged={refreshHealth}
                onError={setError}
                onDraft={newTask}
              />
            ) : (
              <p className="detail-content">Loading connection settings…</p>
            )}
          </Panel>
        )}
        {page === "Connectors" && (
          <>
            <details className="compact-details panel">
              <summary>Workspace</summary>
              <Panel title="Workspace files" icon={FolderGit2}>
                <div className="detail-content">
                  {settings && (
                    <details className="compact-details">
                      <summary>Environment settings</summary>
                      <dl className="settings-list">
                        {Object.entries(settings)
                          .filter(([key]) => !key.startsWith("claude"))
                          .map(([key, value]) => (
                            <div key={key}>
                              <dt>{key}</dt>
                              <dd>{String(value)}</dd>
                            </div>
                          ))}
                      </dl>
                    </details>
                  )}
                  <span className="local-tag">AUTHORIZED WORKSPACE</span>
                  <h3>{project?.name}</h3>
                  <p className="path-display">{project?.path}</p>
                  <div className="info-grid">
                    <span>
                      <GitBranch size={15} />
                      Git branch
                    </span>
                    <strong>
                      {projectDetails?.git.branch ||
                        (projectDetails?.git.available
                          ? "No commits yet"
                          : "No Git repository")}
                    </strong>
                    <span>Working tree</span>
                    <strong>
                      {projectDetails?.git.dirty === null
                        ? "Unavailable"
                        : projectDetails?.git.dirty
                          ? "Uncommitted changes"
                          : projectDetails
                            ? "Clean"
                            : "Checking…"}
                    </strong>
                  </div>
                  {projectDetails?.git.output && (
                    <pre className="run-output">
                      {projectDetails.git.output}
                    </pre>
                  )}
                  <p>
                    Choose Open project folder… in the header to use an existing
                    repository. Project tools enable terminal, internet and file
                    edits in the Docker worker. Writable tasks use a Git
                    checkpoint.
                  </p>
                  <button className="button primary" onClick={() => newTask()}>
                    <Code2 size={15} />
                    Create workspace task
                  </button>
                </div>
              </Panel>
            </details>
          </>
        )}
        {page === "Connectors" && state.organization && (
          <section className="panel agent-connector-config">
            <header className="panel-head">
              <h2>
                <Users size={18} />
                Agent configuration
              </h2>
            </header>
            <div className="detail-content">
              <label>
                Agent
                <select
                  aria-label="Configure agent"
                  value={libraryAgent || ""}
                  onChange={(e) => setLibraryAgent(e.target.value)}
                >
                  <option value="">Select an agent…</option>
                  {agents
                    .filter((a) => a.enabled !== false)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </label>
              <button
                className="button"
                disabled={!libraryAgent}
                onClick={() => {
                  setLibraryTab("team");
                  setLibraryOpen(true);
                }}
              >
                Edit instructions, model & permissions
              </button>
              <details className="compact-details">
                <summary>Rooms, skills & advanced configuration</summary>
                <OrganizationWorkbench
                  preferredProvider={preferredProvider}
                  snapshot={state}
                  departmentId={departmentId}
                  health={health}
                  onChanged={refreshAll}
                  onError={setError}
                  onTask={openRun}
                />
              </details>
            </div>
          </section>
        )}
        <footer className="workspace-footer">
          <span>
            <ShieldCheck size={12} />
            Local-first workspace
          </span>
          <span>
            Zarduk <b> / </b> V3
          </span>
        </footer>
      </main>
      {libraryOpen && state.organization && (
        <OrganizationWorkbench
          preferredProvider={preferredProvider}
          guided={guidedLibrary}
          onGuidedAdd={(roomId) => {
            if (departmentId !== roomId) switchDepartment(roomId);
            setLibraryOpen(false);
            setGuidedLibrary(false);
            setGuideStep("provider");
          }}
          initialInstanceId={libraryAgent}
          initialTab={libraryTab}
          snapshot={state}
          departmentId={departmentId}
          health={health}
          onChanged={refreshAll}
          onError={setError}
          onTask={(id) => {
            setLibraryOpen(false);
            openRun(id);
          }}
          onClose={() => {
            setLibraryOpen(false);
            setGuidedLibrary(false);
          }}
        />
      )}
      {currentRoom && state.organization && (
        <ProfileSwapNotice
          key={`${currentRoom.id}-${swapReview?.roomId === currentRoom.id ? swapReview.mode : executionMode}`}
          mode={
            swapReview?.roomId === currentRoom.id
              ? swapReview.mode
              : executionMode === "local"
                ? "local"
                : "cloud"
          }
          roomId={currentRoom.id}
          roomName={currentRoom.name}
          members={roomMembers}
          templates={state.organization.templates}
          onChanged={refreshAll}
        />
      )}
      <HoverTips />
      {projectPickerOpen && (
        <ProjectPicker
          onClose={() => setProjectPickerOpen(false)}
          onSelect={async (p) => {
            await selectProject(p.id, "project");
          }}
        />
      )}
      {studioCreatorOpen && (
        <StudioCreator
          preferredProvider={preferredProvider}
          projects={state.projects}
          projectId={projectId}
          onClose={() => setStudioCreatorOpen(false)}
          onCreated={async (room) => {
            initialRoomLoaded.current = true;
            registryScope.current = `${room.id}/${room.projectId}`;
            setAgents([]);
            setDepartmentId(room.id);
            setProjectId(room.projectId);
            setSelectedRun(undefined);
            setTaskAgent("");
            setDraft("");
            await refresh();
          }}
        />
      )}
      {taskModal && (
        <TaskDialog close={() => setTaskModal(false)}>
          <form onSubmit={launch}>
            <header>
              <span className="agent-icon">
                <Code2 size={23} />
              </span>
              <div>
                <span className="eyebrow">
                  {executionMode === "local"
                    ? "LOCAL OLLAMA"
                    : "CODEX · CLOUD APPROVAL"}
                </span>
                <h2>Give your idea a task.</h2>
              </div>
              <button
                className="icon-button"
                type="button"
                aria-label="Close task dialog"
                onClick={() => setTaskModal(false)}
              >
                <X size={19} />
              </button>
            </header>
            <label>
              Task title
              <input
                autoFocus
                required
                maxLength={160}
                placeholder="e.g. Review README and suggest a small improvement"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
              />
            </label>
            <label>
              Instructions
              <textarea
                required
                rows={7}
                maxLength={16000}
                placeholder="Describe the files and behavior you want. The selected agent’s workspace permissions apply."
                value={taskPrompt}
                onChange={(e) => setTaskPrompt(e.target.value)}
              />
            </label>
            <label>
              Specialist
              <select
                value={
                  taskAgent ||
                  agents.find(
                    (a) =>
                      a.id === "studio_engineer" || a.id === "dev_gameplay",
                  )?.id ||
                  agents[0]?.id ||
                  ""
                }
                onChange={(e) => setTaskAgent(e.target.value)}
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name || a.id}
                    {a.readOnly ? " · read only" : " · workspace edits"}
                  </option>
                ))}
              </select>
            </label>
            <div className="launch-summary">
              <span>
                <Folder size={15} />
                {project?.name}
              </span>
              <span>
                <Dot
                  ok={executionMode === "codex" ? undefined : workerOnline}
                />
                {executionMode === "codex"
                  ? "Codex · approval required"
                  : health?.opencode.model || "Local model"}
              </span>
            </div>
            <p className="dialog-policy">
              <ShieldCheck size={16} />
              Tasks follow the selected execution mode and agent’s workspace
              permissions. Writable tasks create a Git checkpoint (initializing
              Git if needed). Cloud tasks wait for your approval. Partial edits
              remain after cancellation.
            </p>
            <footer>
              <button
                className="button"
                type="button"
                onClick={() => setTaskModal(false)}
              >
                Cancel
              </button>
              <button
                className="button primary"
                disabled={
                  launching ||
                  !agents.length ||
                  !taskTitle.trim() ||
                  !taskPrompt.trim()
                }
              >
                {launching ? (
                  <LoaderCircle className="spin" size={15} />
                ) : (
                  <ArrowRight size={15} />
                )}
                {executionMode === "codex"
                  ? "Queue for cloud approval"
                  : executionMode === "local"
                    ? "Approve & queue locally"
                    : "Queue task"}
              </button>
            </footer>
          </form>
        </TaskDialog>
      )}
    </div>
  );
}
function TaskDialog({
  close,
  children,
}: {
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const prior = useRef<HTMLElement | null>(null);
  useEffect(() => {
    prior.current = document.activeElement as HTMLElement;
    return () => prior.current?.focus();
  }, []);
  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        className="task-dialog"
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Create a task"
        onKeyDown={(e) => {
          if (e.key !== "Tab") return;
          const items = ref.current?.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input, textarea",
          );
          if (!items?.length) return;
          if (e.shiftKey && document.activeElement === items[0]) {
            e.preventDefault();
            items[items.length - 1].focus();
          } else if (
            !e.shiftKey &&
            document.activeElement === items[items.length - 1]
          ) {
            e.preventDefault();
            items[0].focus();
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}
function eventSummary(event: StudioEvent) {
  if (event.kind.startsWith("opencode.")) {
    try {
      const value = JSON.parse(event.message);
      if (value.type === "text") return value.part?.text || "Agent response";
      if (value.type === "tool_use")
        return `${value.part?.tool || "Tool"}: ${value.part?.state?.status || "event"}`;
      return `OpenCode · ${value.type.replaceAll("_", " ")}`;
    } catch {
      return event.message;
    }
  }
  return event.message;
}
const pageDescriptions: Record<Exclude<Page, "Studio">, string> = {
  "Studio World": "A cozy home for your Dev team and real infrastructure.",
  "Room Chat": "Agent updates and conversations in your current room.",
  Agents: "Your team and the agents you can add.",
  Tasks: "From the first instruction to the final outcome.",
  Logs: "A live record of what happens in your workspace.",
  Connectors: "Appearance, models, execution tools and agent configuration.",
};
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

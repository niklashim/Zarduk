/**
 * How each Studio World agent looks and where its desk goes. Pure helpers, so
 * the layout and the per-agent appearance stay stable between renders and can
 * be unit tested without a browser.
 */

/** What an agent does, as far as its appearance is concerned. */
export type AgentKind =
  | "manager"
  | "engineering"
  | "frontend"
  | "design"
  | "testing"
  | "review"
  | "security"
  | "ops"
  | "docs"
  | "data"
  | "product"
  | "marketing"
  | "research"
  | "support"
  | "game"
  | "specialist";

export type Accessory =
  | "tie"
  | "headphones"
  | "glasses"
  | "beret"
  | "visor"
  | "hardhat"
  | "pencil"
  | "monocle"
  | "headset"
  | "badge"
  | "none";

export type HairStyle = "short" | "spiky" | "long" | "bun" | "cap" | "bald";

export interface AgentLook {
  kind: AgentKind;
  /** Outfit and name-plate colour. */
  accent: string;
  /** Second outfit colour (collar, pocket). */
  trim: string;
  hair: string;
  hairStyle: HairStyle;
  skin: string;
  pants: string;
  accessory: Accessory;
  /** Monitor glyph at the agent's desk. */
  glyph: string;
  /** Small prop on the desk. */
  prop: "mug" | "palette" | "checklist" | "shield" | "plant" | "books" | "gear";
}

const kinds: Record<
  AgentKind,
  {
    hue: number;
    accessory: Accessory;
    glyph: string;
    prop: AgentLook["prop"];
    styles?: HairStyle[];
  }
> = {
  manager: { hue: 268, accessory: "tie", glyph: "♛", prop: "plant" },
  engineering: { hue: 36, accessory: "headphones", glyph: "‹/›", prop: "mug" },
  frontend: { hue: 192, accessory: "headphones", glyph: "</>", prop: "mug" },
  design: { hue: 326, accessory: "beret", glyph: "✦", prop: "palette" },
  testing: { hue: 210, accessory: "glasses", glyph: "✓", prop: "checklist" },
  review: { hue: 250, accessory: "monocle", glyph: "≡", prop: "checklist" },
  security: {
    hue: 152,
    accessory: "visor",
    glyph: "◈",
    prop: "shield",
    styles: ["cap"],
  },
  ops: { hue: 18, accessory: "hardhat", glyph: "⚙", prop: "gear" },
  docs: { hue: 54, accessory: "pencil", glyph: "¶", prop: "books" },
  data: { hue: 176, accessory: "glasses", glyph: "▤", prop: "mug" },
  product: { hue: 288, accessory: "badge", glyph: "◎", prop: "plant" },
  marketing: { hue: 4, accessory: "headset", glyph: "★", prop: "mug" },
  research: { hue: 80, accessory: "glasses", glyph: "?", prop: "books" },
  support: { hue: 120, accessory: "headset", glyph: "☏", prop: "mug" },
  game: { hue: 300, accessory: "headphones", glyph: "▶", prop: "gear" },
  specialist: { hue: 232, accessory: "badge", glyph: "◆", prop: "books" },
};

const byDiscipline: Record<string, AgentKind> = {
  engineering: "engineering",
  design: "design",
  testing: "testing",
  security: "security",
  "project-management": "manager",
  product: "product",
  marketing: "marketing",
  "paid-media": "marketing",
  sales: "marketing",
  research: "research",
  academic: "research",
  support: "support",
  healthcare: "specialist",
  finance: "data",
  gis: "data",
  "game-development": "game",
  "spatial-computing": "game",
  specialized: "specialist",
};

// Most library agents share the legacy "dev_gameplay" role and generic
// disciplines (and the compact local profiles all share "local"), so the
// agent's own name and specialty decide its look before the category does.
const keywords: [RegExp, AgentKind][] = [
  [/secur|threat|pentest|auth|compliance|privacy/, "security"],
  [/\bqa\b|test|quality|validat/, "testing"],
  [/review|audit/, "review"],
  [/front.?end|\bui\b(?! designer)|react|css|web dev/, "frontend"],
  [/design|\bux\b|ui designer|visual|brand|illustrat|art\b/, "design"],
  [/devops|infra|ops\b|sre|cloud|deploy|platform|kubernetes/, "ops"],
  [/writer|docs|documentation|technical writ|content/, "docs"],
  [/data|analyt|machine learning|\bml\b|\bai\b/, "data"],
  [/market|growth|seo|social|sales/, "marketing"],
  [/research|scien|academ/, "research"],
  [/support|customer|success/, "support"],
  [/product (manager|owner)|roadmap/, "product"],
  [/game|godot|unity|unreal|level/, "game"],
  [/develop|engineer|backend|programm|coder|architect/, "engineering"],
];

export function agentKind(agent: {
  baseRole?: string;
  discipline?: string;
  name?: string;
  specialty?: string;
  id: string;
}): AgentKind {
  if (agent.baseRole === "dev_manager") return "manager";
  const title = `${agent.name || ""}`.toLowerCase();
  for (const [pattern, kind] of keywords) if (pattern.test(title)) return kind;
  const discipline = byDiscipline[agent.discipline || ""];
  if (discipline) return discipline;
  const text = `${agent.specialty || ""} ${agent.id}`.toLowerCase();
  for (const [pattern, kind] of keywords) if (pattern.test(text)) return kind;
  return "engineering";
}

/** FNV-1a: small, stable and well spread for short ids. */
export function hashString(value: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const hairColors = [
  "#372738",
  "#694330",
  "#2c2430",
  "#a8643a",
  "#d9b36a",
  "#8e8a9a",
  "#509eaa",
  "#ce69a5",
  "#5b3a2a",
  "#e0e0e6",
];
const skinTones = [
  "#f1c291",
  "#e8b48a",
  "#c98f69",
  "#b97f64",
  "#8d5d45",
  "#f6d2b0",
];
const pantsColors = ["#3b354b", "#2e3a4f", "#3f3a33", "#2d3d37", "#47324a"];
const styles: HairStyle[] = ["short", "spiky", "long", "bun", "short", "bald"];

const hsl = (h: number, s: number, l: number) =>
  `hsl(${Math.round(((h % 360) + 360) % 360)} ${s}% ${l}%)`;

export function agentLook(agent: {
  id: string;
  baseRole?: string;
  discipline?: string;
  name?: string;
  specialty?: string;
}): AgentLook {
  const kind = agentKind(agent);
  const style = kinds[kind];
  const hash = hashString(agent.id);
  const pick = <T>(list: T[], shift: number) =>
    list[Math.floor(hash / shift) % list.length];
  // Spread agents of the same kind across a band of the kind's hue and across
  // lightness, so two engineers still get visibly different outfits.
  const hue = style.hue + ((hash % 7) - 3) * 7;
  const light = 60 + ((hash >>> 3) % 4) * 5;
  const manager = kind === "manager";
  return {
    kind,
    accent: manager ? "#c5a0ff" : hsl(hue, 62 + ((hash >>> 5) % 3) * 8, light),
    trim: manager
      ? "#edca86"
      : hsl(hue + 180 + ((hash >>> 7) % 5) * 12, 45, 72),
    hair: pick(hairColors, 11),
    hairStyle: manager
      ? "short"
      : style.styles
        ? pick(style.styles, 13)
        : pick(styles, 13),
    skin: pick(skinTones, 17),
    pants: pick(pantsColors, 19),
    accessory: style.accessory,
    glyph: style.glyph,
    prop: style.prop,
  };
}

// Outfit variations handed out in order to agents of the same kind in one
// room: hue offset from the kind's hue, outfit lightness and trim shift.
const roomVariants = [
  { hue: 0, light: 62, trim: 180 },
  { hue: 34, light: 48, trim: 150 },
  { hue: -34, light: 74, trim: 210 },
  { hue: 68, light: 56, trim: 120 },
  { hue: -68, light: 68, trim: 240 },
  { hue: 102, light: 52, trim: 90 },
];

type LookInput = Parameters<typeof agentLook>[0];

/**
 * Looks for every agent in one room. Agents of a kind that appears only once
 * keep their id-based look. When a room holds several agents of the same kind
 * (two engineers, say) they are ordered by id and each takes its own outfit
 * hue, shade, trousers and hair style, so they never differ only in hair or
 * skin. Ordering by id keeps every look stable across reloads.
 */
export function roomLooks(agents: LookInput[]): Map<string, AgentLook> {
  const looks = new Map(agents.map((a) => [a.id, agentLook(a)]));
  const groups = new Map<AgentKind, string[]>();
  for (const [id, look] of looks) {
    if (look.kind === "manager") continue;
    groups.set(look.kind, [...(groups.get(look.kind) || []), id]);
  }
  for (const [kind, ids] of groups) {
    if (ids.length < 2) continue;
    const style = kinds[kind];
    const hairStyles = style.styles || [...new Set(styles)];
    [...ids].sort().forEach((id, slot) => {
      const look = looks.get(id)!;
      const v = roomVariants[slot % roomVariants.length];
      // Past six agents of one kind, alternate the saturation as well.
      const sat = slot >= roomVariants.length ? 50 : 70;
      looks.set(id, {
        ...look,
        accent: hsl(style.hue + v.hue, sat, v.light),
        trim: hsl(style.hue + v.hue + v.trim, 45, v.light > 60 ? 34 : 78),
        pants: pantsColors[slot % pantsColors.length],
        hairStyle: hairStyles[slot % hairStyles.length],
      });
    });
  }
  return looks;
}

export interface DeskSpot {
  x: number;
  y: number;
}
export interface OfficeLayout {
  homes: Record<string, DeskSpot>;
  /** Number of desk rows; the room grows downwards past two. */
  rows: number;
  /** Extra height (in scene units) added below the original floor. */
  extra: number;
}

/** Row pitch and the two rows the original floor already holds. */
export const deskPitch = { y: 156 };
const firstRow = 398;
const columnsMax = 4;
// Office floor spans x 44–778; desks reach from x-64 to x+90.
const floor = { left: 118, right: 676 };

/**
 * Desks for the room's actual members, managers first, filling rows of up to
 * four. Short rows are centred, and the room grows by one row per four more
 * agents, so 1 to 12+ agents stay separated and readable.
 */
export function officeLayout(
  agents: { id: string; baseRole?: string }[],
): OfficeLayout {
  const ordered = [
    ...agents.filter((a) => a.baseRole === "dev_manager"),
    ...agents.filter((a) => a.baseRole !== "dev_manager"),
  ];
  const count = Math.max(1, ordered.length);
  const rows = Math.ceil(count / columnsMax);
  const homes: Record<string, DeskSpot> = {};
  const pitch = (floor.right - floor.left) / (columnsMax - 1);
  // A single short row is centred; in bigger rooms every row shares the same
  // column grid so desks line up from front to back.
  const offset = rows === 1 ? ((columnsMax - ordered.length) * pitch) / 2 : 0;
  ordered.forEach((agent, index) => {
    const row = Math.floor(index / columnsMax);
    const column = index % columnsMax;
    homes[agent.id] = {
      x: Math.round(floor.left + offset + column * pitch),
      y: firstRow + row * deskPitch.y,
    };
  });
  return {
    homes,
    rows,
    extra: Math.max(0, rows - 2) * deskPitch.y,
  };
}

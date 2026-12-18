export interface ResourceDef {
  key: string;
  label: string;
  maxKey: string;
}

export interface ActionDef {
  label: string;
  formula: string;
}

export interface StatGroup {
  title: string;
  keys: string[];
  rollFormula?: string;
}

export interface FieldDef {
  key: string;
  label: string;
  multiline?: boolean;
}

export interface SystemTab {
  id: string;
  label: string;
  attributes?: string[];
  groups?: StatGroup[];
  toggles?: { title: string; options: string[] };
  actions?: ActionDef[];
  listKey?: string;
  categories?: string[];
  fields?: FieldDef[];
}

export interface SystemSchema {
  tabs?: SystemTab[];
  attributes: string[];
  resources: ResourceDef[];
  actions: ActionDef[];
}

export interface VttSystem {
  id: string;
  name: string;
  schema: SystemSchema;
}

export interface PowerItem {
  id: string;
  name: string;
  category: string;
  active: boolean;
  rank: number;
  cost: number;
  action: string;
  range: string;
  duration: string;
  extras: string;
  flaws: string;
  formula: string;
  damage_formula?: string;
  description: string;
}

export interface Entity {
  id: string;
  system_id: string;
  name: string;
  role: "pc" | "npc";
  avatar: string;
  data: {
    owner?: string;
    attributes?: Record<string, number>;
    resources?: Record<string, number>;
    toggles?: Record<string, boolean>;
    fields?: Record<string, string>;
    powers?: PowerItem[];
    notes?: string;
  };
}

export interface SceneToken {
  id: string;
  entity_id: string;
  x: number;
  y: number;
  color: string;
  hidden: boolean;
  invisible?: boolean;
  vision?: TokenVision | null;
}

export interface MapPoint {
  x: number;
  y: number;
}

export interface FogRect extends MapPoint {
  width: number;
  height: number;
}

export interface FogArea extends FogRect {
  id: string;
  hide_background: boolean;
}

export interface SceneFog {
  viewport_width: number;
  viewport_height: number;
  areas: FogArea[];
  settings?: FogSettings;
  barriers?: VisionBarrier[];
  lights?: SceneLight[];
}

export interface FogSettings {
  enabled: boolean;
  ambient: number;
  color: string;
  opacity: number;
  gm_opacity: number;
}

export interface VisionBarrier {
  id: string;
  kind: "wall" | "door" | "window";
  a: MapPoint;
  b: MapPoint;
  open: boolean;
}

export interface SceneLight extends MapPoint {
  id: string;
  color: string;
  radius: number;
  enabled: boolean;
}

export interface TokenVision {
  owner: string;
  range: number;
  angle: number;
  direction: number;
  darkvision: number;
  tremorsense: number;
  see_invisible: boolean;
}

interface FogViewport {
  viewport_width: number;
  viewport_height: number;
}

type FogEditWithViewport =
  | { action: "add"; area: Omit<FogArea, "id"> }
  | { action: "settings"; settings: FogSettings }
  | { action: "barrier"; id?: string; barrier: Omit<VisionBarrier, "id"> }
  | { action: "light"; id?: string; light: Omit<SceneLight, "id"> };

type FogEditWithoutViewport =
  | { action: "edit"; id: string; hide_background: boolean }
  | { action: "remove"; id: string }
  | { action: "remove-feature"; kind: "lights" | "barriers"; id: string }
  | { action: "token"; id: string; vision: TokenVision | null; invisible: boolean };

export type FogEdit = FogEditWithViewport | FogEditWithoutViewport;
export type FogChange = (FogEditWithViewport & FogViewport) | FogEditWithoutViewport;

export interface Scene {
  id: string;
  name: string;
  background_url: string;
  grid_size: number;
  show_grid: boolean;
  backdrop_mode: boolean;
  paused: boolean;
  tokens: SceneToken[];
  fog: SceneFog | null;
  notes: string;
  active: boolean;
}

export interface RollLog {
  id: string;
  actor: string;
  label: string;
  visibility: "public" | "gm";
  result: {
    mode: "daggerheart" | "daggerheart_react" | "coc" | "mmres" | "bloodhound" | "standard" | "chat";
    formula: string;
    total: number;
    tag?: string | null;
    detail: string;
    exp_entity_id?: string;
  };
  created_at?: string;
}

export interface CountdownItem {
  id: string;
  name: string;
  value: number;
  max: number;
  mode: "standard" | "manual";
}

export interface CombatEntry {
  id: string;
  name: string;
  init: number;
  entity_id?: string | null;
}

export interface CombatState {
  active: boolean;
  round: number;
  turn_index: number;
  entries: CombatEntry[];
}

export interface CompendiumItem {
  id: string;
  system_id: string;
  category: string;
  name: string;
  summary: string;
  data: Record<string, any>;
  source: "builtin" | "homebrew";
}

export interface AudioTrack {
  id: string;
  title: string;
  url: string;
}

export interface AudioState {
  tracks: AudioTrack[];
  current: {
    url: string;
    title: string;
    playing: boolean;
    loop: boolean;
    volume: number;
    started_at?: number | null;
    offset: number;
  };
}

export interface VttState {
  systems: VttSystem[];
  entities: Entity[];
  scenes: Scene[];
  roll_logs: RollLog[];
  compendium?: CompendiumItem[];
  handout_url?: string | null;
  fear_pool?: number;
  countdowns?: CountdownItem[];
  active_system?: string | null;
  combat?: CombatState;
  audio?: AudioState;
}

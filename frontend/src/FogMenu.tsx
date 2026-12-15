import { useState } from "react";
import { DEFAULT_FOG, DEFAULT_VISION } from "./sceneVision";
import { Entity, FogEdit, FogSettings, Scene, SceneLight, SceneToken, VisionBarrier } from "./types";

export type FogTool = "area" | VisionBarrier["kind"] | "light";
const BARRIER_NAMES = { wall: "Parede", door: "Porta", window: "Janela" };
type FogTab = "Geral" | "Áreas" | "Barreiras" | "Luzes" | "Tokens";
const TABS: FogTab[] = ["Geral", "Áreas", "Barreiras", "Luzes", "Tokens"];

interface Props {
  scene: Scene;
  entities: Entity[];
  playerNames: string[];
  tool: FogTool | null;
  setTool: (tool: FogTool | null) => void;
  hideBackground: boolean;
  setHideBackground: (value: boolean) => void;
  preview: string | null;
  setPreview: (profile: string | null) => void;
  saving: boolean;
  error: boolean;
  save: (change: FogEdit) => Promise<void>;
  onClearExplored?: () => void;
}

function SettingsForm({ value, save }: { value: FogSettings; save: (value: FogSettings) => void }) {
  const [settings, setSettings] = useState(value);
  return (
    <form className="fog-form" onSubmit={(e) => { e.preventDefault(); save(settings); }}>
      <label>
        <input type="checkbox" checked={settings.enabled}
          onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} />
        Ativar visão dinâmica
      </label>
      <label>
        Luz ambiente ({settings.ambient}%)
        <input type="range" min="0" max="100" value={settings.ambient}
          onChange={(e) => setSettings({ ...settings, ambient: e.target.valueAsNumber })} />
      </label>
      <label>
        Cor da neblina
        <input type="color" value={settings.color}
          onChange={(e) => setSettings({ ...settings, color: e.target.value })} />
      </label>
      <label>
        Opacidade para jogadores ({settings.opacity}%)
        <input type="range" min="0" max="100" value={settings.opacity}
          onChange={(e) => setSettings({ ...settings, opacity: e.target.valueAsNumber })} />
      </label>
      <label>
        Opacidade das áreas para o GM ({settings.gm_opacity}%)
        <input type="range" min="0" max="100" value={settings.gm_opacity}
          onChange={(e) => setSettings({ ...settings, gm_opacity: e.target.valueAsNumber })} />
      </label>
      <button type="submit">Salvar configurações</button>
    </form>
  );
}

function LightForm({ light, save }: { light: SceneLight; save: (value: SceneLight) => void }) {
  const [value, setValue] = useState(light);
  return (
    <form className="fog-form" onSubmit={(e) => { e.preventDefault(); save(value); }}>
      <label>
        <input type="checkbox" checked={value.enabled}
          onChange={(e) => setValue({ ...value, enabled: e.target.checked })} />
        Luz acesa
      </label>
      <label>
        Raio (px)
        <input type="number" min="1" max="10000" required value={Number.isNaN(value.radius) ? "" : value.radius}
          onChange={(e) => setValue({ ...value, radius: e.target.valueAsNumber })} />
      </label>
      <label>
        Cor da luz
        <input type="color" value={value.color} onChange={(e) => setValue({ ...value, color: e.target.value })} />
      </label>
      <button type="submit">Salvar luz</button>
    </form>
  );
}

function TokenForm({ token, players, save }: {
  token: SceneToken;
  players: string[];
  save: (change: FogEdit) => Promise<void>;
}) {
  const [enabled, setEnabled] = useState(!!token.vision);
  const [vision, setVision] = useState(token.vision ?? DEFAULT_VISION);
  const [invisible, setInvisible] = useState(!!token.invisible);
  const fields = [
    { key: "range", label: "Alcance (px)", min: 0, max: 10000 },
    { key: "angle", label: "Ângulo (°)", min: 1, max: 360 },
    { key: "direction", label: "Direção (°)", min: 0, max: 359 },
    { key: "darkvision", label: "Visão no escuro (px)", min: 0, max: 10000 },
    { key: "tremorsense", label: "Sentir vibrações (px)", min: 0, max: 10000 },
  ] as const;

  return (
    <form className="fog-form" onSubmit={(e) => {
      e.preventDefault();
      void save({ action: "token", id: token.id, vision: enabled ? { ...vision, owner: vision.owner.trim() } : null, invisible });
    }}>
      <label>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Usar como fonte de visão
      </label>
      {enabled && (
        <>
          <label>
            Perfil com acesso
            <input list="fog-player-names" maxLength={100} placeholder="Todos os jogadores"
              value={vision.owner} onChange={(e) => setVision({ ...vision, owner: e.target.value })} />
            <datalist id="fog-player-names">{players.map((player) => <option key={player} value={player} />)}</datalist>
          </label>
          {fields.map(({ key, label, min, max }) => {
            const val = vision[key];
            const meters = key === "range" || key === "darkvision" || key === "tremorsense"
              ? ` · ≈${(((Number.isNaN(val) ? 0 : val) / 50) * 1.5).toFixed(1)}m`
              : "";
            return (
              <label key={key}>
                {label}{meters}
                <input type="number" min={min} max={max} required value={Number.isNaN(val) ? "" : val}
                  onChange={(e) => setVision({ ...vision, [key]: e.target.valueAsNumber })} />
              </label>
            );
          })}
          <small>Direção: 0° direita, 90° baixo, 180° esquerda, 270° cima.</small>
          <small>Vibrações detectam tokens através de barreiras sem revelar o mapa.</small>
          <label>
            <input type="checkbox" checked={vision.see_invisible}
              onChange={(e) => setVision({ ...vision, see_invisible: e.target.checked })} />
            Detectar invisíveis
          </label>
        </>
      )}
      <label>
        <input type="checkbox" checked={invisible} onChange={(e) => setInvisible(e.target.checked)} />
        Token invisível
      </label>
      <button type="submit">Salvar token</button>
    </form>
  );
}

export function FogMenu({
  scene, entities, playerNames, tool, setTool, hideBackground, setHideBackground,
  preview, setPreview, saving, error, save, onClearExplored,
}: Props) {
  const [tab, setTab] = useState<FogTab>("Áreas");
  const [selectedToken, setSelectedToken] = useState("");
  const [selectedLight, setSelectedLight] = useState("");
  const [confirmClearExplored, setConfirmClearExplored] = useState(false);
  const settings = scene.fog?.settings ?? DEFAULT_FOG;
  const areas = scene.fog?.areas ?? [];
  const barriers = scene.fog?.barriers ?? [];
  const lights = scene.fog?.lights ?? [];
  const token = scene.tokens.find(({ id }) => id === selectedToken);
  const light = lights.find(({ id }) => id === selectedLight);
  const profiles = Array.from(new Set([
    ...playerNames, ...scene.tokens.flatMap(({ vision }) => vision?.owner ? [vision.owner] : []),
  ]));
  const toggleTool = (next: FogTool) => setTool(tool === next ? null : next);

  return (
    <div className="fog-panel" aria-label="Configurações da neblina">
      <nav className="fog-tabs" aria-label="Seções da neblina">
        {TABS.map((item) => (
          <button key={item} type="button" aria-pressed={tab === item} className={tab === item ? "primary" : ""}
            onClick={() => { setTab(item); setTool(null); }}>
            {item}
          </button>
        ))}
      </nav>
      <label className="fog-preview">
        Prévia
        <select value={preview === null ? "gm" : "player:" + preview}
          onChange={(e) => { setTool(null); setPreview(e.target.value === "gm" ? null : e.target.value.slice(7)); }}>
          <option value="gm">Visão do GM</option>
          <option value="player:">Visão compartilhada</option>
          {profiles.map((profile) => <option key={profile} value={"player:" + profile}>{profile}</option>)}
        </select>
      </label>
      <fieldset className="fog-fields" disabled={saving || preview !== null}>
        {!settings.enabled && tab !== "Geral" && (barriers.length > 0 || lights.length > 0 || scene.tokens.some((item) => item.vision)) && (
          <div className="row-between" style={{ background: "rgba(245, 158, 11, 0.14)", border: "1px solid #f59e0b", borderRadius: 4, padding: "5px 8px", fontSize: 11, color: "#fde68a" }}>
            <span>Visão dinâmica está desligada.</span>
            <button type="button" className="primary" style={{ padding: "2px 8px", fontSize: 11 }}
              onClick={() => void save({ action: "settings", settings: { ...settings, enabled: true } })}>
              Ativar
            </button>
          </div>
        )}
        {tab === "Geral" && (
          <>
            {settings.enabled && !scene.tokens.some((item) => item.vision) && (
              <p>A visão dinâmica começa quando você configura a primeira fonte na aba Tokens.</p>
            )}
            <SettingsForm key={JSON.stringify(settings)} value={settings}
              save={(value) => void save({ action: "settings", settings: value })} />
            {onClearExplored && (
              confirmClearExplored ? (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn-danger-solid"
                    onClick={() => {
                      onClearExplored();
                      setConfirmClearExplored(false);
                    }}
                  >
                    Confirmar limpeza
                  </button>
                  <button type="button" onClick={() => setConfirmClearExplored(false)}>
                    Cancelar
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmClearExplored(true)}>
                  Limpar memória de exploração
                </button>
              )
            )}
          </>
        )}
        {tab === "Áreas" && (
          <>
            <button type="button" aria-pressed={tool === "area"} className={tool === "area" ? "primary" : ""}
              onClick={() => toggleTool("area")}>Desenhar área</button>
            {tool === "area" && <p>Arraste no mapa. A área prevalece sobre luzes e sentidos.</p>}
            <label>
              <input type="checkbox" checked={hideBackground} onChange={(e) => setHideBackground(e.target.checked)} />
              Ocultar fundo nas novas áreas
            </label>
            <ul className="fog-area-list">
              {areas.map((area, i) => (
                <li key={area.id}>
                  <span>Área {i + 1}</span>
                  <label>
                    <input type="checkbox" checked={area.hide_background} aria-label={"Ocultar fundo da área " + (i + 1)}
                      onChange={(e) => void save({ action: "edit", id: area.id, hide_background: e.target.checked })} />
                    Ocultar fundo
                  </label>
                  <button type="button" aria-label={"Revelar área " + (i + 1)}
                    onClick={() => void save({ action: "remove", id: area.id })}>Revelar</button>
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === "Barreiras" && (
          <>
            <div className="fog-tabs">
              {(["wall", "door", "window"] as const).map((kind) => (
                <button key={kind} type="button" aria-pressed={tool === kind} className={tool === kind ? "primary" : ""}
                  onClick={() => toggleTool(kind)}>{BARRIER_NAMES[kind]}</button>
              ))}
            </div>
            <p>Arraste entre as pontas. Janelas deixam passar luz e visão.</p>
            <ul className="fog-area-list">
              {barriers.map(({ id, ...barrier }, i) => (
                <li key={id}>
                  <span>{i + 1}. {BARRIER_NAMES[barrier.kind]}</span>
                  {barrier.kind === "door" && (
                    <button type="button" onClick={() => void save({ action: "barrier", id, barrier: { ...barrier, open: !barrier.open } })}>
                      {barrier.open ? "Fechar" : "Abrir"}
                    </button>
                  )}
                  <button type="button" onClick={() => void save({ action: "remove-feature", kind: "barriers", id })}>Remover</button>
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === "Luzes" && (
          <>
            <button type="button" aria-pressed={tool === "light"} className={tool === "light" ? "primary" : ""}
              onClick={() => toggleTool("light")}>Posicionar luz</button>
            {tool === "light" && <p>Clique no mapa para adicionar uma fonte de luz.</p>}
            {lights.length > 0 && (
              <label>
                Fonte de luz
                <select value={light?.id ?? ""} onChange={(e) => { setTool(null); setSelectedLight(e.target.value); }}>
                  <option value="">Selecione uma luz</option>
                  {lights.map((item, i) => <option key={item.id} value={item.id}>Luz {i + 1} ({item.x}, {item.y})</option>)}
                </select>
              </label>
            )}
            {light && (
              <>
                <LightForm key={JSON.stringify(light)} light={light}
                  save={({ id, ...value }) => void save({ action: "light", id, light: value })} />
                <button type="button" onClick={() => void save({ action: "remove-feature", kind: "lights", id: light.id })}>Remover luz</button>
              </>
            )}
          </>
        )}
        {tab === "Tokens" && (
          <>
            {scene.tokens.length === 0 ? <p>Adicione um token à cena para configurar sua visão.</p> : (
              <label>
                Token
                <select value={token?.id ?? ""} onChange={(e) => setSelectedToken(e.target.value)}>
                  <option value="">Selecione um token</option>
                  {scene.tokens.map((item, i) => (
                    <option key={item.id} value={item.id}>
                      {i + 1}. {entities.find((entity) => entity.id === item.entity_id)?.name ?? "Token"} ({item.x}, {item.y})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {token && <TokenForm key={JSON.stringify([token.id, token.vision, token.invisible])} token={token} players={profiles} save={save} />}
          </>
        )}
      </fieldset>
      {error && <p role="alert">Não foi possível salvar a alteração.</p>}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { BloodhoundWizardModal } from "./BloodhoundWizardModal";
import { roll3DForExpression } from "./dice3d";
import { IconChat, IconDice, IconLock, IconMap, IconPause, IconPlay, IconShield, IconUsers } from "./Icons";
import { MapStage } from "./MapStage";
import { SheetModal } from "./SheetModal";
import { CompendiumItem, Entity, FogChange, SceneFog, SceneToken, VttState } from "./types";

type Tab = "chat" | "actors" | "scenes" | "compendium";

interface UserProfile {
  name: string;
  isGm: boolean;
}

const PRESET_PROFILES: UserProfile[] = [
  { name: "Johann", isGm: true },
  { name: "Juan", isGm: true },
  { name: "Andrey", isGm: false },
  { name: "Edimar", isGm: false },
  { name: "Maia", isGm: false },
  { name: "Carlos", isGm: false },
];

const SESSION_KEY = "edimar_vtt_user";

function loadSessionUser(): UserProfile | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as UserProfile) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [state, setState] = useState<VttState | null>(null);
  const [tab, setTab] = useState<Tab>("chat");
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(loadSessionUser);
  const [guestName, setGuestName] = useState("");
  const [openEntityId, setOpenEntityId] = useState<string | null>(null);
  const [sheetMinimized, setSheetMinimized] = useState(false);
  const openSheet = (id: string) => {
    setOpenEntityId(id);
    setSheetMinimized(false);
  };
  const [rollText, setRollText] = useState("1d20+8");
  const [rollError, setRollError] = useState<string | null>(null);
  const [chatVis, setChatVis] = useState<"public" | "gm">("public");
  const [newActorName, setNewActorName] = useState("");
  const [newActorSys, setNewActorSys] = useState("mm3e");
  const [newSceneName, setNewSceneName] = useState("");
  const [dismissedHandout, setDismissedHandout] = useState<string | null>(null);
  const [handoutError, setHandoutError] = useState(false);
  const [showCountdowns, setShowCountdowns] = useState(false);
  const [newCdName, setNewCdName] = useState("");
  const [newCdMax, setNewCdMax] = useState(4);
  const [showCombat, setShowCombat] = useState(false);
  const [combatName, setCombatName] = useState("");
  const [combatInit, setCombatInit] = useState(10);
  const [showWizard, setShowWizard] = useState(false);
  const [dismissedOnboarding, setDismissedOnboarding] = useState(false);
  const [compSearch, setCompSearch] = useState("");
  const [compCat, setCompCat] = useState("Todos");
  const [compLimit, setCompLimit] = useState(30);
  const [compTargetId, setCompTargetId] = useState("");
  const [compNotice, setCompNotice] = useState<string | null>(null);
  const [showNewHb, setShowNewHb] = useState(false);
  const [hbName, setHbName] = useState("");
  const [hbCat, setHbCat] = useState("arma");
  const [hbSummary, setHbSummary] = useState("");
  const [hbFormula, setHbFormula] = useState("");
  const [hbDamage, setHbDamage] = useState("");
  const [wsConnected, setWsConnected] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [pendingSystem, setPendingSystem] = useState<string | null>(null);
  const [showChatHelp, setShowChatHelp] = useState(false);
  const [dice3d, setDice3d] = useState(() => localStorage.getItem("edimar_vtt_3d") !== "0");
  const [topbarExpanded, setTopbarExpanded] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showAudio, setShowAudio] = useState(false);
  const [localVol, setLocalVol] = useState(() => Number(localStorage.getItem("edimar_vtt_vol") ?? "1"));
  const [localMuted, setLocalMuted] = useState(() => localStorage.getItem("edimar_vtt_mute") === "1");
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [newTrackTitle, setNewTrackTitle] = useState("");
  const [newTrackUrl, setNewTrackUrl] = useState("");
  const audioRef = useRef<HTMLAudioElement>(null);
  const [highlightedRollId, setHighlightedRollId] = useState<string | null>(null);
  const [claimedExpLogs, setClaimedExpLogs] = useState<Record<string, boolean>>({});
  const prevRollCountRef = useRef<number | null>(null);
  const chatBodyRef = useRef<HTMLDivElement>(null);

  const loadInitialState = () => {
    setConnectError(null);
    fetch("/api/state")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(setState)
      .catch(() => setConnectError("Não foi possível conectar ao servidor do VTT."));
  };

  useEffect(() => {
    loadInitialState();

    let active = true;
    let ws: WebSocket | null = null;
    let timer: number | undefined;

    const connectWs = () => {
      if (!active) return;
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${window.location.host}/ws`);
      ws.onopen = () => setWsConnected(true);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.state) setState(msg.state);
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (active) timer = window.setTimeout(connectWs, 2000);
      };
    };
    connectWs();

    return () => {
      active = false;
      window.clearTimeout(timer);
      ws?.close();
    };
  }, []);

  useEffect(() => {
    setHandoutError(false);
  }, [state?.handout_url]);

  useEffect(() => {
    if (tab === "chat" && chatBodyRef.current) {
      chatBodyRef.current.scrollTop = chatBodyRef.current.scrollHeight;
    }
  }, [state?.roll_logs.length, tab]);

  useEffect(() => {
    const logs = state?.roll_logs;
    if (!logs) return;
    if (prevRollCountRef.current !== null && logs.length > prevRollCountRef.current) {
      const latest = logs[logs.length - 1];
      if (latest) {
        setHighlightedRollId(latest.id);
        const t = window.setTimeout(() => setHighlightedRollId((id) => (id === latest.id ? null : id)), 4000);
        prevRollCountRef.current = logs.length;
        return () => window.clearTimeout(t);
      }
    }
    prevRollCountRef.current = logs.length;
  }, [state?.roll_logs]);

  useEffect(() => {
    const sys = state?.active_system;
    if (!sys) return;
    setNewActorSys(sys);
    setRollText("");
    setOpenEntityId(null);
  }, [state?.active_system]);

  useEffect(() => {
    if (tab === "chat" && chatBodyRef.current) {
      chatBodyRef.current.scrollTop = chatBodyRef.current.scrollHeight;
    }
  }, [tab, state?.roll_logs.length]);

  useEffect(() => {
    const el = audioRef.current;
    const cur = state?.audio?.current;
    if (!el || !cur) return;
    el.loop = cur.loop;
    el.volume = localMuted ? 0 : Math.max(0, Math.min(1, (cur.volume ?? 0.5) * localVol));
    if (!cur.url || !cur.playing) {
      el.pause();
      if (!cur.url && el.getAttribute("src")) el.removeAttribute("src");
      if (cur.offset === 0 && el.readyState >= 1) el.currentTime = 0;
      setAudioBlocked(false);
      return;
    }
    if (el.getAttribute("src") !== cur.url) {
      setAudioError(null);
      el.src = cur.url;
    }
    const elapsed = cur.started_at ? Math.max(0, Date.now() / 1000 - cur.started_at) : 0;
    let target = (cur.offset ?? 0) + elapsed;
    if (cur.loop && el.duration && Number.isFinite(el.duration) && el.duration > 0) {
      target = target % el.duration;
    }
    if (el.readyState >= 1 && Math.abs(el.currentTime - target) > 2.5) {
      try {
        el.currentTime = target;
      } catch {
        // ignore seek before metadata load
      }
    }
    el.play()
      .then(() => setAudioBlocked(false))
      .catch(() => setAudioBlocked(true));
  }, [state?.audio?.current, localVol, localMuted, currentUser, state?.active_system]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable;
      if (!inField && e.key === "?") {
        setShowHelp((v) => !v);
        return;
      }
      if (!inField && (e.key === "m" || e.key === "M")) {
        setLocalMuted((m) => {
          const next = !m;
          localStorage.setItem("edimar_vtt_mute", next ? "1" : "0");
          return next;
        });
        return;
      }
      if (e.key !== "Escape") return;
      if (openEntityId && !sheetMinimized) return;
      if (showNewHb) { setShowNewHb(false); return; }
      if (showWizard) { setShowWizard(false); return; }
      if (pendingSystem) { setPendingSystem(null); return; }
      if (confirmKey) { setConfirmKey(null); return; }
      if (state?.handout_url && state.handout_url !== dismissedHandout) {
        setDismissedHandout(state.handout_url);
        return;
      }
      if (showHelp) { setShowHelp(false); return; }
      if (showChatHelp) { setShowChatHelp(false); return; }
      if (showAudio) { setShowAudio(false); return; }
      if (showCombat) { setShowCombat(false); return; }
      if (showCountdowns) { setShowCountdowns(false); return; }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openEntityId, sheetMinimized, showNewHb, showWizard, pendingSystem, confirmKey, state?.handout_url, dismissedHandout, showHelp, showChatHelp, showAudio, showCombat, showCountdowns]);

  if (!state) {
    return (
      <div className="login-backdrop">
        <div className="login-card" style={{ textAlign: "center", gap: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 16 }}>Edimar VTT</div>
          <div style={{ fontSize: 13, color: connectError ? "#fca5a5" : "var(--text-muted)" }}>
            {connectError ?? "Conectando ao servidor..."}
          </div>
          {connectError && (
            <button className="primary" onClick={loadInitialState}>
              Tentar novamente
            </button>
          )}
        </div>
      </div>
    );
  }

  const isGm = currentUser?.isGm ?? false;
  const playableSystems = state.systems.filter((s) => !s.id.endsWith("_adv"));
  const activeSystemObj = playableSystems.find((s) => s.id === state.active_system);

  const selectUser = (profile: UserProfile) => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(profile));
    setCurrentUser(profile);
  };

  const logoutUser = () => {
    sessionStorage.removeItem(SESSION_KEY);
    setCurrentUser(null);
    setOpenEntityId(null);
  };

  const showError = (msg: string) => {
    setToastError(msg);
    window.setTimeout(() => setToastError((cur) => (cur === msg ? null : cur)), 5000);
  };

  const confirmAction = (key: string, action: () => void) => {
    if (confirmKey === key) {
      setConfirmKey(null);
      action();
    } else {
      setConfirmKey(key);
    }
  };

  const request = (url: string, method: string, body?: unknown) =>
    fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });

  const api = async (url: string, method = "POST", body?: unknown): Promise<boolean> => {
    try {
      const res = await request(url, method, body);
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        showError(err?.detail ?? `Erro HTTP ${res.status} ao comunicar com o servidor.`);
        return false;
      }
      return true;
    } catch {
      showError("Falha de conexão com o servidor VTT.");
      return false;
    }
  };

  const updateFog = async (sceneId: string, change: FogChange) => {
    const response = await request(`/api/scenes/${sceneId}/fog`, "PATCH", change);
    if (!response.ok) {
      showError("Não foi possível salvar a neblina.");
      throw new Error("Não foi possível salvar a neblina.");
    }
    if (!wsConnected) {
      const { fog, tokens }: { fog: SceneFog | null; tokens: SceneToken[] } = await response.json();
      setState((prev) => prev && ({
        ...prev,
        scenes: prev.scenes.map((scene) => {
          if (scene.id !== sceneId) return scene;
          return change.action === "token" ? { ...scene, tokens } : { ...scene, fog };
        }),
      }));
    }
  };

  if (!currentUser || (currentUser.isGm && !state.active_system)) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg-deep)", padding: 20 }}>
        <div className="modal" style={{ width: "min(480px, 95vw)" }}>
          <div className="row-between">
            <span className="brand" style={{ fontSize: 16 }}>
              <IconShield size={18} />
              <span>EDIMAR VTT</span>
            </span>
            <span className="badge">
              {activeSystemObj ? `Mesa: ${activeSystemObj.name}` : "Aguardando Mestre"}
            </span>
          </div>

          {!currentUser ? (
            <>
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                Escolha seu perfil para entrar na mesa:
              </div>
              <div className="grid-2">
                {PRESET_PROFILES.map((p) => {
                  const disabled = !p.isGm && !state.active_system;
                  return (
                    <button
                      key={p.name}
                      disabled={disabled}
                      className={p.isGm ? "primary" : ""}
                      style={{ padding: "10px 12px", opacity: disabled ? 0.45 : 1 }}
                      onClick={() => selectUser(p)}
                    >
                      {p.name} {p.isGm ? "(GM)" : ""}
                    </button>
                  );
                })}
              </div>
              {!state.active_system && (
                <div style={{ fontSize: 12, color: "var(--accent)" }}>
                  Um Mestre (Johann ou Juan) precisa entrar e escolher o sistema primeiro.
                </div>
              )}
              {state.active_system ? (
                <>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!guestName.trim()) return;
                      selectUser({ name: guestName.trim(), isGm: false });
                    }}
                    style={{ borderTop: "1px solid var(--slate)", paddingTop: 10, display: "flex", gap: 6 }}
                  >
                    <input
                      style={{ flex: 1 }}
                      placeholder="Outro jogador (nome)..."
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                    />
                    <button type="submit" disabled={!guestName.trim()}>
                      Entrar
                    </button>
                  </form>
                  <div style={{ fontSize: 11.5, color: PRESET_PROFILES.some((p) => p.name.toLowerCase() === guestName.trim().toLowerCase()) ? "#fbbf24" : "var(--text-muted)" }}>
                    {PRESET_PROFILES.some((p) => p.name.toLowerCase() === guestName.trim().toLowerCase())
                      ? "Esse nome já existe nos perfis acima — entrar compartilhará o mesmo perfil."
                      : "Use um nome único para entrar como convidado."}
                  </div>
                </>
              ) : (
                <div style={{ borderTop: "1px solid var(--slate)", paddingTop: 10, fontSize: 12, color: "var(--text-muted)" }}>
                  Aguardando um GM escolher o sistema da sessão...
                </div>
              )}
            </>
          ) : (
            <>
              <div style={{ fontSize: 13 }}>
                Olá, <strong>{currentUser.name} (GM)</strong>. Escolha qual sistema vamos jogar nesta sessão:
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {playableSystems.map((sys) => (
                  <button
                    key={sys.id}
                    className="primary"
                    style={{ padding: "10px 12px", justifyContent: "space-between" }}
                    onClick={() => api("/api/trackers/system", "POST", { system_id: sys.id })}
                  >
                    <span>{sys.name}</span>
                    <span style={{ fontSize: 11, opacity: 0.8 }}>Iniciar mesa →</span>
                  </button>
                ))}
              </div>
              <button onClick={logoutUser}>Voltar</button>
            </>
          )}
        </div>
      </div>
    );
  }

  const activeSystem = state.active_system ?? "mm3e";
  const visibleSystemIds =
    activeSystem === "daggerheart"
      ? ["daggerheart", "daggerheart_adv"]
      : activeSystem === "bloodhound"
        ? ["bloodhound", "bloodhound_adv"]
        : [activeSystem];
  const visibleSystems = state.systems.filter((s) => visibleSystemIds.includes(s.id));
  const visibleEntities = state.entities.filter(
    (e) => visibleSystemIds.includes(e.system_id) && (isGm || e.role !== "npc")
  );
  const activeScene = state.scenes.find((s) => s.active) ?? state.scenes[0];
  const openEntity = visibleEntities.find((e) => e.id === openEntityId);

  const handleRoll = async (
    formula: string,
    label = "",
    modifier: number | string = 0,
    visibility: "public" | "gm" = chatVis,
    entityId?: string
  ) => {
    setRollError(null);
    let forced: { forced_rolls: number[]; forced_bonus_rolls: number[] } | null = null;
    if (dice3d) {
      const attrs = entityId ? state.entities.find((e) => e.id === entityId)?.data.attributes : undefined;
      forced = await roll3DForExpression(formula, modifier, attrs);
    }
    const res = await fetch("/api/roll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actor: isGm ? `${currentUser.name} (GM)` : currentUser.name,
        label,
        formula,
        modifier,
        visibility,
        entity_id: entityId ?? null,
        forced_rolls: forced?.forced_rolls ?? null,
        forced_bonus_rolls: forced?.forced_bonus_rolls ?? null,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: "Erro na rolagem" }));
      const msg = err.detail ?? "Fórmula inválida";
      setRollError(msg);
      showError(msg);
      return false;
    }
    return true;
  };

  const handleSaveEntity = async (updated: Entity) => {
    const ok = await api("/api/entities", "POST", updated);
    if (!ok) throw new Error("save failed");
  };

  const handleUploadMap = async (file: File) => {
    if (!activeScene) return;
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: form });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        showError(err?.detail ?? "Falha ao enviar imagem do mapa.");
        return;
      }
      const { url } = await res.json();
      await api(`/api/scenes/${activeScene.id}`, "PATCH", { background_url: url });
    } catch {
      showError("Erro de rede ao enviar mapa.");
    }
  };

  const handleDropHandout = async (fileOrUrl: File | string) => {
    let url: string;
    if (typeof fileOrUrl === "string") {
      url = fileOrUrl;
    } else {
      try {
        const form = new FormData();
        form.append("file", fileOrUrl);
        const res = await fetch("/api/upload", { method: "POST", body: form });
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          showError(err?.detail ?? "Falha ao enviar imagem do Handout.");
          return;
        }
        const data = await res.json();
        url = data.url;
      } catch {
        showError("Erro de rede ao enviar Handout.");
        return;
      }
    }
    setDismissedHandout(null);
    setHandoutError(false);
    await api("/api/handout", "POST", { url });
  };

  return (
    <div className="app-shell">
      <header className={`topbar ${topbarExpanded ? "topbar-expanded" : ""}`}>
        <div className="topbar-left">
          <span className="brand">
            <IconShield />
            <span>EDIMAR VTT</span>
          </span>
          <span
            className="badge"
            style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
            title={wsConnected ? "Sincronização em tempo real ativa" : "Conexão perdida, tentando reconectar..."}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: wsConnected ? "#34d399" : "#f59e0b",
              }}
            />
            <span>{wsConnected ? "Online" : "Reconectando..."}</span>
          </span>
          {activeScene && isGm && (
            <>
              <button
                onClick={() =>
                  api(`/api/scenes/${activeScene.id}`, "PATCH", { paused: !activeScene.paused })
                }
              >
                {activeScene.paused ? <IconPlay /> : <IconPause />}
                <span>{activeScene.paused ? "Retomar" : "Pausar"}</span>
              </button>
              <button
                className="topbar-secondary"
                onClick={() =>
                  api(`/api/scenes/${activeScene.id}`, "PATCH", { show_grid: !activeScene.show_grid })
                }
              >
                Grid: {activeScene.show_grid ? "ON" : "OFF"}
              </button>
              <button
                className="topbar-secondary"
                onClick={() =>
                  api(`/api/scenes/${activeScene.id}`, "PATCH", {
                    backdrop_mode: !activeScene.backdrop_mode,
                  })
                }
              >
                Modo: {activeScene.backdrop_mode ? "Backdrop" : "Mapa"}
              </button>
            </>
          )}
        </div>
        <div className="topbar-right">
          {activeSystem === "daggerheart" && (
            <>
              <span className="badge" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span>Medo: {state.fear_pool ?? 0}/12</span>
                {isGm && (
                  <>
                    <button aria-label="Reduzir Medo" style={{ padding: "3px 9px" }} onClick={() => api("/api/trackers/fear", "POST", { delta: -1 })}>-</button>
                    <button aria-label="Aumentar Medo" style={{ padding: "3px 9px" }} onClick={() => api("/api/trackers/fear", "POST", { delta: 1 })}>+</button>
                  </>
                )}
              </span>
              <button onClick={() => { setShowCountdowns((v) => !v); setShowCombat(false); setShowAudio(false); }}>
                Contadores ({(state.countdowns ?? []).length})
              </button>
            </>
          )}
          <button
            className={state.combat?.entries?.length ? "btn-active" : ""}
            onClick={() => { setShowCombat((v) => !v); setShowCountdowns(false); setShowAudio(false); }}
            title="Rastreador de Iniciativa e Turnos"
          >
            {state.combat?.entries?.length
              ? `Turno: ${state.combat.entries[state.combat.turn_index]?.name ?? "-"} (R${state.combat.round})`
              : "Iniciativa"}
          </button>
          <button
            className={audioError ? "btn-danger" : state.audio?.current?.playing ? "btn-active" : ""}
            onClick={() => { setShowAudio((v) => !v); setShowCountdowns(false); setShowCombat(false); }}
            title={audioError ?? "Player de música e som ambiente sincronizado"}
          >
            {audioError ? "Áudio (!)" : state.audio?.current?.playing ? `Som: ${state.audio.current.title}` : "Áudio"}
          </button>
          {(state.audio?.current?.playing || localMuted) && (
            <button
              className={localMuted ? "btn-active" : ""}
              onClick={() => {
                const next = !localMuted;
                localStorage.setItem("edimar_vtt_mute", next ? "1" : "0");
                setLocalMuted(next);
              }}
              title={localMuted ? "Desmutar meu áudio (atalho: M)" : "Mutar meu áudio (atalho: M)"}
            >
              {localMuted ? "Mudo" : "Mutar"}
            </button>
          )}
          {audioBlocked && (
            <button
              className="primary"
              onClick={() => {
                audioRef.current?.play().then(() => setAudioBlocked(false)).catch(() => {});
              }}
            >
              Ativar Áudio
            </button>
          )}
          <span className="topbar-divider" style={{ width: 1, height: 18, background: "var(--slate)" }} />
          {isGm ? (
            pendingSystem ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}>
                <span>Trocar sistema?</span>
                <button
                  className="btn-danger-solid"
                  onClick={() => {
                    const nextSys = pendingSystem;
                    setPendingSystem(null);
                    api("/api/trackers/system", "POST", { system_id: nextSys });
                  }}
                >
                  Confirmar
                </button>
                <button onClick={() => setPendingSystem(null)}>Cancelar</button>
              </span>
            ) : (
              <select
                value={activeSystem}
                onChange={(e) => {
                  const nextSys = e.target.value;
                  if (nextSys !== activeSystem) setPendingSystem(nextSys);
                }}
                title="Sistema ativo da sessão"
              >
                {playableSystems.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            )
          ) : (
            <span className="badge">{activeSystemObj?.name ?? activeSystem}</span>
          )}
          <button
            className={`topbar-secondary ${dice3d ? "btn-active" : ""}`}
            onClick={() => {
              const next = !dice3d;
              localStorage.setItem("edimar_vtt_3d", next ? "1" : "0");
              setDice3d(next);
            }}
            title="Ativar ou desativar dados 3D com física"
          >
            <IconDice size={13} />
            <span>3D: {dice3d ? "ON" : "OFF"}</span>
          </button>
          <button
            type="button"
            className="topbar-mobile-more"
            aria-expanded={topbarExpanded}
            onClick={() => setTopbarExpanded((v) => !v)}
          >
            {topbarExpanded ? "Menos" : "Mais"}
          </button>
          <button
            type="button"
            className={`topbar-secondary ${showHelp ? "btn-active" : ""}`}
            aria-label="Guia rápido de comandos e atalhos"
            title="Guia rápido de comandos e atalhos"
            onClick={() => { setShowHelp((v) => !v); setShowCountdowns(false); setShowCombat(false); setShowAudio(false); }}
          >
            ? Guia
          </button>
          <span className="badge topbar-secondary">{currentUser.name}{isGm ? " (GM)" : ""}</span>
          <button className="topbar-secondary" onClick={logoutUser}>Trocar Perfil</button>
        </div>
      </header>

      <div className="workspace">
        <MapStage
          scene={activeScene}
          entities={state.entities}
          isGm={isGm}
          isBloodhound={activeSystem.startsWith("bloodhound")}
          sheetMinimized={!!openEntityId && sheetMinimized}
          viewer={currentUser.name}
          playerNames={PRESET_PROFILES.filter((profile) => !profile.isGm).map((profile) => profile.name)}
          onMoveToken={async (sid, tid, x, y) => {
            await api(`/api/scenes/${sid}/tokens/${tid}`, "PATCH", { x, y });
          }}
          onToggleHidden={async (sid, tid, hidden) => {
            await api(`/api/scenes/${sid}/tokens/${tid}`, "PATCH", { hidden });
          }}
          onDeleteToken={async (sid, tid) => {
            await api(`/api/scenes/${sid}/tokens/${tid}`, "DELETE");
          }}
          onUpdateFog={updateFog}
          onDropHandout={handleDropHandout}
          onOpenEntity={openSheet}
        />

        <aside className="sidebar">
          <div className="tabs">
            <button className={`tab-btn ${tab === "chat" ? "active" : ""}`} onClick={() => setTab("chat")}>
              <IconChat />
              <span>Chat</span>
            </button>
            <button className={`tab-btn ${tab === "actors" ? "active" : ""}`} onClick={() => setTab("actors")}>
              <IconUsers />
              <span>Atores ({visibleEntities.length})</span>
            </button>
            {isGm && (
              <button className={`tab-btn ${tab === "scenes" ? "active" : ""}`} onClick={() => setTab("scenes")}>
                <IconMap />
                <span>Cenas ({state.scenes.length})</span>
              </button>
            )}
            <button className={`tab-btn ${tab === "compendium" ? "active" : ""}`} onClick={() => setTab("compendium")}>
              <IconShield />
              <span>Compêndio</span>
            </button>
          </div>

          {tab === "chat" && (
            <>
              <div ref={chatBodyRef} className="tab-body">
                {activeSystem === "bloodhound" && !isGm && !dismissedOnboarding && (
                  <div className="card" style={{ borderColor: "var(--accent)", display: "flex", flexDirection: "column", gap: 6 }}>
                    <div className="row-between">
                      <strong style={{ fontSize: 12.5 }}>Bem-vindo a Bloodhound RPG!</strong>
                      <button
                        aria-label="Ocultar aviso"
                        style={{ padding: "1px 6px", fontSize: 11 }}
                        onClick={() => setDismissedOnboarding(true)}
                        title="Ocultar aviso"
                      >
                        ×
                      </button>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      Crie seu sobrevivente passo a passo ou abra uma ficha existente na aba <strong>Atores</strong>.
                    </div>
                    <button className="primary" onClick={() => setShowWizard(true)}>
                      + Criar Personagem (Wizard)
                    </button>
                  </div>
                )}
                {state.roll_logs.length === 0 && (
                  <div className="card" style={{ color: "var(--text-muted)", fontSize: 12 }}>
                    Nenhuma mensagem ainda. Converse normalmente ou role dados com{" "}
                    <code style={{ fontFamily: "var(--mono)" }}>/r d6</code>,{" "}
                    <code style={{ fontFamily: "var(--mono)" }}>/r d12</code>,{" "}
                    <code style={{ fontFamily: "var(--mono)" }}>/r d20</code> ou{" "}
                    <code style={{ fontFamily: "var(--mono)" }}>/r d100</code>.
                  </div>
                )}
                {state.roll_logs.map((log) => {
                  const isHidden = log.visibility === "gm" && !isGm;
                  const timeStr = log.created_at
                    ? new Date(
                        log.created_at.includes("T") ? log.created_at : `${log.created_at.replace(" ", "T")}Z`
                      ).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
                    : "";
                  return (
                    <div
                      key={log.id}
                      className={`card ${log.visibility === "gm" ? "gm-roll" : ""}`}
                      style={
                        log.id === highlightedRollId
                          ? { borderColor: "var(--accent)", background: "rgba(91, 192, 190, 0.08)" }
                          : undefined
                      }
                    >
                      <div className="roll-card-header">
                        <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                          <strong>{log.actor}</strong>
                          {timeStr && (
                            <span style={{ fontSize: 10.5, color: "var(--text-muted)", fontFamily: "var(--mono)" }}>
                              {timeStr}
                            </span>
                          )}
                        </div>
                        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                          {log.visibility === "gm" && <span className="tag tag-GM">GM</span>}
                          {!isHidden && log.result.mode === "bloodhound" && log.result.detail?.includes("+EXP") && (() => {
                            const expEnt =
                              (log.result.exp_entity_id
                                ? state.entities.find((e) => e.id === log.result.exp_entity_id)
                                : undefined) ??
                              state.entities.find(
                                (e) => e.system_id === "bloodhound" && e.role === "pc" && e.name === log.actor
                              );
                            if (!expEnt) return null;
                            const canClaim = isGm || !expEnt.data.owner || expEnt.data.owner === currentUser.name;
                            if (!canClaim) return null;
                            if (claimedExpLogs[log.id]) {
                              return <span className="badge" style={{ color: "var(--accent)", borderColor: "var(--accent)" }}>EXP ✓</span>;
                            }
                            return (
                              <button
                                type="button"
                                style={{ padding: "1px 7px", fontSize: 10.5 }}
                                title={`Confirmar +1 EXP para ${expEnt.name}`}
                                onClick={async () => {
                                  const nextExp = (expEnt.data.attributes?.["EXP"] ?? 0) + 1;
                                  const nextData = {
                                    ...expEnt.data,
                                    attributes: { ...(expEnt.data.attributes ?? {}), EXP: nextExp },
                                  };
                                  setClaimedExpLogs((prev) => ({ ...prev, [log.id]: true }));
                                  const res = await api("/api/entities", "POST", {
                                    id: expEnt.id,
                                    system_id: expEnt.system_id,
                                    name: expEnt.name,
                                    role: expEnt.role,
                                    avatar: expEnt.avatar ?? "",
                                    data: nextData,
                                  });
                                  if (!res) {
                                    setClaimedExpLogs((prev) => {
                                      const copy = { ...prev };
                                      delete copy[log.id];
                                      return copy;
                                    });
                                  }
                                }}
                              >
                                +1 EXP
                              </button>
                            );
                          })()}
                          {!isHidden && log.result.tag && (() => {
                            const tagLabels: Record<string, string> = {
                              Critical: "Crítico!",
                              Fumble: "Falha Crítica!",
                              Fail: "Falha",
                              Regular: "Sucesso",
                            };
                            const label = log.result.mode === "bloodhound" ? (tagLabels[log.result.tag] ?? log.result.tag) : log.result.tag;
                            return <span className={`tag tag-${log.result.tag}`}>{label}</span>;
                          })()}
                        </div>
                      </div>
                      {isHidden ? (
                        <div className="secret-note">
                          <IconLock />
                          <span>Rolagem secreta pro Mestre</span>
                        </div>
                      ) : log.result.mode === "chat" ? (
                        <div style={{ fontSize: 13, lineHeight: 1.4 }}>{log.result.detail}</div>
                      ) : (
                        <>
                          {log.label && <div className="roll-action-title">{log.label}</div>}
                          <div className="row-between">
                            <span className="roll-detail">{log.result.detail}</span>
                            <span className="roll-total">{log.result.total}</span>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              <form
                className="chat-controls"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const txt = rollText.trim();
                  if (!txt) return;
                  if (/^\/r(?:oll)?(?:\s+|$)/i.test(txt)) {
                    const expr = txt.replace(/^\/r(?:oll)?\s*/i, "").trim();
                    if (!expr) {
                      setRollError("Use /r seguido do dado (ex: /r d6, /r d20+5, /r d100)");
                      return;
                    }
                    const ok = await handleRoll(expr, "", 0, chatVis);
                    if (ok) setRollText("");
                  } else {
                    await api("/api/chat", "POST", {
                      actor: isGm ? `${currentUser.name} (GM)` : currentUser.name,
                      message: txt,
                      visibility: chatVis,
                    });
                    setRollText("");
                  }
                }}
              >
                <div className="row-between">
                  <select style={{ flex: 1 }} value={chatVis} onChange={(e) => setChatVis(e.target.value as "public" | "gm")}>
                    <option value="public">Rolagem Pública</option>
                    <option value="gm">Privada / Cega pro Mestre</option>
                  </select>
                  {isGm && state.roll_logs.length > 0 && (
                    confirmKey === "clear-rolls" ? (
                      <div style={{ display: "flex", gap: 4 }}>
                        <button type="button" className="btn-danger-solid" onClick={() => confirmAction("clear-rolls", () => api("/api/rolls", "DELETE"))}>
                          Confirmar
                        </button>
                        <button type="button" onClick={() => setConfirmKey(null)}>Cancelar</button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-danger"
                        onClick={() => confirmAction("clear-rolls", () => api("/api/rolls", "DELETE"))}
                      >
                        Limpar
                      </button>
                    )
                  )}
                </div>
                <div className="chat-input-row">
                  <input
                    style={{ flex: 1 }}
                    value={rollText}
                    onChange={(e) => {
                      setRollText(e.target.value);
                      setRollError(null);
                    }}
                    placeholder={activeSystem.startsWith("bloodhound") ? "Mensagem ou /r 2d6, 1d6, 1d3" : "Mensagem ou /r d6, d20, d100"}
                  />
                  <button className="primary" type="submit">
                    <IconDice />
                    <span>Enviar</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Ajuda de comandos e atalhos"
                    title="Comandos /r e atalhos (Esc fecha)"
                    className={showChatHelp ? "btn-active" : undefined}
                    onClick={() => setShowChatHelp((v) => !v)}
                  >
                    ?
                  </button>
                </div>
                {showChatHelp && (
                  <div className="card" style={{ fontSize: 11, color: "var(--text-muted)", display: "flex", flexDirection: "column", gap: 3 }}>
                    <div>
                      <strong>Dados:</strong>{" "}
                      {activeSystem.startsWith("bloodhound") ? (
                        <><code>/r 2d6</code>, <code>/r 1d6</code>, <code>/r 1d3</code>, <code>/r 1d2</code></>
                      ) : (
                        <><code>/r d6</code>, <code>/r d20+5</code>, <code>/r d100</code></>
                      )}
                    </div>
                    <div><strong>Tokens:</strong> Duplo-clique abre ficha · Botão direito oculta · <code>Setas</code> movem · <code>Delete</code> remove</div>
                    <div><strong>Atalhos:</strong> <code>M</code> mutar áudio · {activeSystem.startsWith("bloodhound") ? <><code>R</code> régua · </> : null}<code>+</code>/<code>-</code> zoom · <code>0</code> resetar câmera · <code>Esc</code> fechar popovers</div>
                  </div>
                )}
                {rollError && <div style={{ color: "#f87171", fontSize: 11.5 }}>{rollError}</div>}
              </form>
            </>
          )}

          {tab === "actors" && (
            <div className="tab-body">
              {activeSystem === "bloodhound" && (
                <button
                  className="primary"
                  style={{ width: "100%", justifyContent: "center" }}
                  onClick={() => setShowWizard(true)}
                >
                  + Criar Personagem (Wizard Bloodhound)
                </button>
              )}
              {isGm && (
                <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <input
                    placeholder="Nome do personagem/NPC"
                    value={newActorName}
                    onChange={(e) => setNewActorName(e.target.value)}
                  />
                  <div style={{ display: "flex", gap: 6 }}>
                    <select
                      style={{ flex: 1 }}
                      value={newActorSys}
                      onChange={(e) => setNewActorSys(e.target.value)}
                    >
                      {visibleSystems.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                    <button
                      className="primary"
                      onClick={async () => {
                        if (!newActorName.trim()) return;
                        await api("/api/entities", "POST", {
                          system_id: newActorSys,
                          name: newActorName,
                          role: newActorSys.endsWith("_adv") ? "npc" : "pc",
                          data: { attributes: {}, resources: {}, notes: "" },
                        });
                        setNewActorName("");
                      }}
                    >
                      + Criar
                    </button>
                  </div>
                </div>
              )}

              {visibleEntities.map((ent) => {
                const sysLabel = state.systems.find((s) => s.id === ent.system_id)?.name ?? ent.system_id;
                const roleLabel = ent.role === "npc" ? "Inimigo / NPC" : "Jogador";
                return (
                <div key={ent.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div className="row-between" style={{ gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                      {ent.avatar ? (
                        <img src={ent.avatar} alt={ent.name} className="avatar-circle" style={{ width: 28, height: 28 }} />
                      ) : (
                        <span className="avatar-fallback" style={{ width: 28, height: 28, fontSize: 10 }}>
                          {ent.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <strong style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ent.name}</strong>
                    </div>
                    <span className="badge" style={{ flexShrink: 0 }}>{roleLabel}</span>
                  </div>
                  {ent.system_id.startsWith("bloodhound") && (() => {
                    const r = ent.data.resources ?? {};
                    const a = ent.data.attributes ?? {};
                    const hp = r.hp ?? 0;
                    const hpMax = r.hp_max ?? 0;
                    const sc = r.sc ?? 0;
                    const scMax = r.sc_max ?? 0;
                    const hpColor = hpMax > 0 && hp <= 0 ? "#f87171" : hpMax > 0 && hp <= hpMax / 2 ? "#f59e0b" : "var(--text-main)";
                    const scColor = scMax > 0 && sc <= 0 ? "#f87171" : scMax > 0 && sc <= scMax / 2 ? "#f59e0b" : "var(--text-main)";
                    return (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 8px", fontSize: 11, fontFamily: "var(--mono)", fontVariantNumeric: "tabular-nums", color: "var(--text-muted)" }}>
                        <span style={{ color: hpColor }}>PV {hp}/{hpMax}</span>
                        <span>·</span>
                        <span style={{ color: scColor }}>SC {sc}/{scMax}</span>
                        {r.st !== undefined && (
                          <>
                            <span>·</span>
                            <span>ST {r.st}</span>
                          </>
                        )}
                        {r.pa !== undefined && (
                          <>
                            <span>·</span>
                            <span>PA {r.pa}/{r.pa_max ?? r.pa}</span>
                          </>
                        )}
                        {ent.role === "pc" && a["EXP"] !== undefined && (
                          <>
                            <span>·</span>
                            <span style={{ color: "var(--accent)" }}>EXP {a["EXP"]}</span>
                          </>
                        )}
                      </div>
                    );
                  })()}
                  <div className="row-between" style={{ gap: 6 }}>
                    <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sysLabel}</span>
                    <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                      <button onClick={() => openSheet(ent.id)}>Ficha</button>
                      {(isGm || (ent.role === "pc" && (!ent.data.owner || ent.data.owner === currentUser.name))) && activeScene && (
                        <button
                          onClick={() => {
                            const n = activeScene.tokens.length;
                            api(`/api/scenes/${activeScene.id}/tokens`, "POST", {
                              entity_id: ent.id,
                              x: 160 + (n % 6) * 48,
                              y: 140 + Math.floor(n / 6) * 48,
                              color: ent.role === "pc" ? "#5BC0BE" : "#f87171",
                              hidden: false,
                            });
                          }}
                        >
                          +Token
                        </button>
                      )}
                      {isGm && (
                        confirmKey === `del-ent-${ent.id}` ? (
                          <>
                            <button className="btn-danger-solid" onClick={() => confirmAction(`del-ent-${ent.id}`, () => api(`/api/entities/${ent.id}`, "DELETE"))}>
                              Confirmar
                            </button>
                            <button onClick={() => setConfirmKey(null)}>Cancelar</button>
                          </>
                        ) : (
                          <button
                            className="btn-danger"
                            onClick={() => confirmAction(`del-ent-${ent.id}`, () => api(`/api/entities/${ent.id}`, "DELETE"))}
                          >
                            Excluir
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          )}

          {tab === "scenes" && (
            <div className="tab-body">
              {isGm && (
                <>
                  <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div className="section-label" style={{ marginBottom: 2 }}>Cenário da cena ativa</div>
                    <label className="btn-file-label">
                      <span>Subir mapa ou backdrop (imagem)</span>
                      <input
                        className="sr-only"
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadMap(f);
                        }}
                      />
                    </label>
                    <div className="section-label" style={{ marginTop: 6, marginBottom: 2 }}>Handout</div>
                    <label className="btn-file-label">
                      <span>Mostrar Handout aos Jogadores</span>
                      <input
                        className="sr-only"
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleDropHandout(f);
                        }}
                      />
                    </label>
                  </div>

                  <div className="card" style={{ display: "flex", gap: 6 }}>
                    <input
                      style={{ flex: 1 }}
                      placeholder="Nova cena..."
                      value={newSceneName}
                      onChange={(e) => setNewSceneName(e.target.value)}
                    />
                    <button
                      className="primary"
                      onClick={async () => {
                        if (!newSceneName.trim()) return;
                        await api("/api/scenes", "POST", { name: newSceneName, activate: true });
                        setNewSceneName("");
                      }}
                    >
                      + Cena
                    </button>
                  </div>
                </>
              )}

              {state.scenes.map((sc) => (
                <div key={sc.id} className="card row-between">
                  <span style={{ display: "inline-flex", alignItems: "center" }}>
                    {sc.active && <span className="status-dot" />}
                    {sc.name}
                  </span>
                  <div style={{ display: "flex", gap: 4 }}>
                    {!sc.active && (
                      <button onClick={() => api(`/api/scenes/${sc.id}/activate`)}>Ativar</button>
                    )}
                    {isGm && state.scenes.length > 1 && (
                      confirmKey === `del-scene-${sc.id}` ? (
                        <>
                          <button className="btn-danger-solid" onClick={() => confirmAction(`del-scene-${sc.id}`, () => api(`/api/scenes/${sc.id}`, "DELETE"))}>
                            Confirmar
                          </button>
                          <button onClick={() => setConfirmKey(null)}>Cancelar</button>
                        </>
                      ) : (
                        <button
                          className="btn-danger"
                          onClick={() => confirmAction(`del-scene-${sc.id}`, () => api(`/api/scenes/${sc.id}`, "DELETE"))}
                        >
                          Excluir
                        </button>
                      )
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === "compendium" && (() => {
            const allComp = (state.compendium ?? []).filter(
              (c) => visibleSystemIds.includes(c.system_id) && (isGm || c.category !== "inimigo")
            );
            const cats = ["Todos", ...Array.from(new Set(allComp.map((c) => c.category)))];
            const filtered = allComp.filter(
              (c) =>
                (compCat === "Todos" || c.category === compCat) &&
                (!compSearch.trim() ||
                  c.name.toLowerCase().includes(compSearch.toLowerCase()) ||
                  c.summary.toLowerCase().includes(compSearch.toLowerCase()))
            );
            const applicableEntities = isGm
              ? visibleEntities
              : visibleEntities.filter((e) => e.role === "pc" && (!e.data.owner || e.data.owner === currentUser.name));
            const targetEnt =
              applicableEntities.find((e) => e.id === compTargetId) ??
              applicableEntities.find((e) => e.id === openEntityId) ??
              applicableEntities[0];

            const applyToSheet = async (item: CompendiumItem) => {
              if (!targetEnt || !item.data?.power) return;
              const nextPowers = [
                ...(targetEnt.data.powers ?? []),
                { ...item.data.power, id: `cmp-${Date.now()}` },
              ];
              await api("/api/entities", "POST", {
                ...targetEnt,
                data: { ...targetEnt.data, powers: nextPowers },
              });
              openSheet(targetEnt.id);
              setCompNotice(`"${item.name}" adicionado em ${targetEnt.name}.`);
              window.setTimeout(() => setCompNotice(null), 2500);
            };
            const nameCounts = applicableEntities.reduce<Record<string, number>>((acc, e) => {
              acc[e.name] = (acc[e.name] ?? 0) + 1;
              return acc;
            }, {});
            const labelForEntity = (e: Entity) =>
              (nameCounts[e.name] ?? 0) > 1 ? `${e.name} (#${e.id.slice(-4)})` : e.name;

            return (
              <div className="tab-body">
                <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <input
                    placeholder="Buscar no compêndio..."
                    value={compSearch}
                    onChange={(e) => {
                      setCompSearch(e.target.value);
                      setCompLimit(30);
                    }}
                  />
                  <div style={{ display: "flex", gap: 6 }}>
                    <select
                      style={{ flex: 1 }}
                      value={compCat}
                      onChange={(e) => {
                        setCompCat(e.target.value);
                        setCompLimit(30);
                      }}
                    >
                      {cats.map((c) => (
                        <option key={c} value={c}>{c === "Todos" ? "Todas categorias" : c}</option>
                      ))}
                    </select>
                    <span className="badge" style={{ alignSelf: "center" }}>
                      {Math.min(compLimit, filtered.length)} / {filtered.length}
                    </span>
                    {isGm && (
                      <button className="primary" onClick={() => setShowNewHb(true)}>
                        + Homebrew
                      </button>
                    )}
                  </div>
                  {applicableEntities.length > 0 && (
                    <select
                      value={targetEnt?.id ?? ""}
                      onChange={(e) => setCompTargetId(e.target.value)}
                      title="Ficha alvo para '+ Ficha'"
                    >
                      {applicableEntities.map((e) => (
                        <option key={e.id} value={e.id}>Aplicar em: {labelForEntity(e)}</option>
                      ))}
                    </select>
                  )}
                  {compNotice && (
                    <div style={{ fontSize: 11.5, color: "var(--accent)" }}>{compNotice}</div>
                  )}
                </div>

                {filtered.length === 0 && (
                  <div className="card" style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Nenhum item encontrado para este sistema.
                  </div>
                )}

                {filtered.slice(0, compLimit).map((item) => (
                  <div
                    key={item.id}
                    className="card"
                    draggable={!!item.data?.power}
                    onDragStart={(e) => {
                      if (!item.data?.power) return;
                      e.dataTransfer.setData("application/x-vtt-compendium", JSON.stringify(item));
                    }}
                    title={item.data?.power ? "Arraste para uma ficha aberta ou clique + Ficha" : undefined}
                    style={{ display: "flex", flexDirection: "column", gap: 4, cursor: item.data?.power ? "grab" : undefined }}
                  >
                    <div className="row-between">
                      <strong>{item.name}</strong>
                      <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        <span className="badge">{item.category}</span>
                        {item.source === "homebrew" && <span className="badge">HB</span>}
                      </div>
                    </div>
                    {item.summary && (
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{item.summary}</div>
                    )}
                    <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
                      {item.data?.power && targetEnt && (
                        <button className="primary" onClick={() => applyToSheet(item)}>
                          + Ficha
                        </button>
                      )}
                      {isGm && item.data?.entity && (
                        <button
                          className="primary"
                          onClick={() =>
                            api("/api/entities", "POST", {
                              ...item.data.entity,
                              name: item.name,
                            })
                          }
                        >
                          + Atores
                        </button>
                      )}
                      {isGm && item.source === "homebrew" && (
                        confirmKey === `del-hb-${item.id}` ? (
                          <>
                            <button className="btn-danger-solid" onClick={() => confirmAction(`del-hb-${item.id}`, () => api(`/api/compendium/${item.id}`, "DELETE"))}>
                              Confirmar
                            </button>
                            <button onClick={() => setConfirmKey(null)}>Cancelar</button>
                          </>
                        ) : (
                          <button
                            className="btn-danger"
                            onClick={() => confirmAction(`del-hb-${item.id}`, () => api(`/api/compendium/${item.id}`, "DELETE"))}
                          >
                            Excluir
                          </button>
                        )
                      )}
                    </div>
                  </div>
                ))}
                {filtered.length > compLimit && (
                  <button
                    type="button"
                    onClick={() => setCompLimit((n) => n + 30)}
                    style={{ width: "100%" }}
                  >
                    Mostrar mais ({filtered.length - compLimit} restantes)
                  </button>
                )}
              </div>
            );
          })()}
        </aside>
      </div>

      {showWizard && (
        <BloodhoundWizardModal
          compendium={state.compendium ?? []}
          onClose={() => setShowWizard(false)}
          onCreate={async (ent) => {
            const payload = { ...ent, data: { ...(ent.data ?? {}), owner: currentUser.name } };
            const res = await fetch("/api/entities", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            if (!res.ok) {
              showError("Erro ao criar ficha no servidor.");
              throw new Error("create failed");
            }
            const created = await res.json();
            if (created?.id) {
              setDismissedOnboarding(true);
              openSheet(created.id);
            }
          }}
        />
      )}

      {openEntity && (
        <SheetModal
          entity={openEntity}
          system={state.systems.find((s) => s.id === openEntity.system_id)}
          isGm={isGm}
          readOnly={!isGm && Boolean(openEntity.data.owner && openEntity.data.owner !== currentUser.name)}
          minimized={sheetMinimized}
          onMinimizeChange={setSheetMinimized}
          onClose={() => setOpenEntityId(null)}
          onSave={handleSaveEntity}
          onRoll={async (formula, label, modifier, visibility, eid) => {
            await handleRoll(formula, label, modifier, visibility, eid);
            setTab("chat");
          }}
        />
      )}

      {(showCountdowns || showCombat || showAudio || showHelp) && (
        <div
          style={{ position: "fixed", inset: 0, zIndex: 38 }}
          onClick={() => {
            setShowCountdowns(false);
            setShowCombat(false);
            setShowAudio(false);
            setShowHelp(false);
          }}
        />
      )}

      {showHelp && (
        <div className="topbar-popover" style={{ width: 320 }}>
          <div className="row-between">
            <strong style={{ fontSize: 13 }}>Guia Rápido do VTT</strong>
            <button onClick={() => setShowHelp(false)}>Fechar</button>
          </div>
          <div className="card" style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              <strong>Dados no Chat:</strong>{" "}
              {activeSystem.startsWith("bloodhound") ? (
                <><code>/r 2d6</code>, <code>/r 1d6</code>, <code>/r 1d3</code>, <code>/r 1d2</code></>
              ) : (
                <><code>/r d6</code>, <code>/r d20+5</code>, <code>/r d100</code></>
              )}
            </div>
            <div><strong>Atalhos:</strong> <code>M</code> mutar áudio · {activeSystem.startsWith("bloodhound") ? <><code>R</code> régua · </> : null}<code>+</code>/<code>-</code> zoom · <code>0</code> resetar câmera · <code>Esc</code> fechar janelas</div>
            <div><strong>Tokens:</strong> Arraste ou use <code>Setas</code> para mover · <code>Ctrl+Z</code> desfaz · Duplo-clique abre ficha · Botão direito oculta · <code>Delete</code> remove</div>
            <div><strong>Mapa:</strong> Arraste no fundo para mover a câmera · Roda ou <code>-</code>/<code>+</code> para zoom</div>
            <div><strong>Ficha:</strong> Em <strong>Travada</strong>, use <code>-</code>/<code>+</code> para ajuste rápido automático; destrave para editar atributos.</div>
          </div>
        </div>
      )}

      {showCountdowns && (
        <div className="topbar-popover" style={{ width: 310 }}>
          <div className="row-between">
            <strong style={{ fontSize: 13 }}>Contadores (Countdowns)</strong>
            <button onClick={() => setShowCountdowns(false)}>Fechar</button>
          </div>
          {(state.countdowns ?? []).length === 0 && (
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>Nenhum contador ativo.</div>
          )}
          {(state.countdowns ?? []).map((cd) => (
            <div key={cd.id} className="card row-between">
              <div>
                <div style={{ fontSize: 12, fontWeight: 600 }}>{cd.name}</div>
                <div style={{ fontSize: 11, color: "var(--accent)", fontFamily: "var(--mono)" }}>
                  {cd.value} / {cd.max}
                </div>
              </div>
              {isGm && (
                <div style={{ display: "flex", gap: 4 }}>
                  <button aria-label={`Reduzir ${cd.name}`} style={{ padding: "3px 9px" }} onClick={() => api("/api/trackers/countdowns", "POST", { ...cd, value: cd.value - 1 })}>-</button>
                  <button aria-label={`Aumentar ${cd.name}`} style={{ padding: "3px 9px" }} onClick={() => api("/api/trackers/countdowns", "POST", { ...cd, value: cd.value + 1 })}>+</button>
                  <button onClick={() => api(`/api/trackers/countdowns/${cd.id}`, "DELETE")}>×</button>
                </div>
              )}
            </div>
          ))}
          {isGm && (
            <div style={{ display: "flex", gap: 4 }}>
              <input
                style={{ flex: 1, minWidth: 0 }}
                placeholder="Nome..."
                value={newCdName}
                onChange={(e) => setNewCdName(e.target.value)}
              />
              <input
                type="number"
                style={{ width: 52 }}
                value={newCdMax}
                onChange={(e) => setNewCdMax(Number(e.target.value))}
              />
              <button
                className="primary"
                onClick={() => {
                  if (!newCdName.trim()) return;
                  api("/api/trackers/countdowns", "POST", { name: newCdName.trim(), value: newCdMax, max: newCdMax, mode: "standard" });
                  setNewCdName("");
                }}
              >
                +
              </button>
            </div>
          )}
        </div>
      )}

      {showCombat && (() => {
        const combat = state.combat ?? { active: false, round: 1, turn_index: 0, entries: [] };
        return (
          <div className="topbar-popover" style={{ width: 320 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>Iniciativa · Rodada {combat.round}</strong>
              <button onClick={() => setShowCombat(false)}>Fechar</button>
            </div>
            {combat.entries.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>Nenhum combatente na ordem.</div>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflowY: "auto" }}>
              {combat.entries.map((ce, idx) => {
                const isTurn = idx === combat.turn_index;
                return (
                  <div
                    key={ce.id}
                    className="card row-between"
                    style={isTurn ? { borderColor: "var(--accent)", background: "rgba(91, 192, 190, 0.1)" } : undefined}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span style={{ color: "var(--accent)", fontSize: 11 }}>{isTurn ? "▶" : "•"}</span>
                      <span style={{ fontSize: 12.5, fontWeight: isTurn ? 700 : 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {ce.name}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      {isGm ? (
                        <>
                          <input
                            type="number"
                            className="num-no-spin"
                            style={{ width: 42, padding: "2px 4px", fontSize: 12 }}
                            value={ce.init}
                            title={activeSystem.startsWith("bloodhound") ? "Iniciativa (AGI)" : "Iniciativa"}
                            onChange={(e) =>
                              api("/api/trackers/combat", "POST", {
                                action: "set_init",
                                entry_id: ce.id,
                                init: Number(e.target.value) || 0,
                              })
                            }
                          />
                          <button
                            onClick={() => api("/api/trackers/combat", "POST", { action: "remove", entry_id: ce.id })}
                            title="Remover"
                          >
                            ×
                          </button>
                        </>
                      ) : (
                        <span className="badge" style={{ fontFamily: "var(--mono)" }}>{ce.init}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {isGm && (
              <>
                {combat.entries.length > 0 && (
                  <div className="row-between" style={{ gap: 4 }}>
                    <button onClick={() => api("/api/trackers/combat", "POST", { action: "prev" })}>← Anterior</button>
                    <button onClick={() => api("/api/trackers/combat", "POST", { action: "sort" })}>Ordenar ↓</button>
                    <button className="primary" onClick={() => api("/api/trackers/combat", "POST", { action: "next" })}>Próximo →</button>
                  </div>
                )}
                {activeScene && activeScene.tokens.length > 0 && (
                  <button
                    type="button"
                    className={combat.entries.length === 0 ? "primary" : ""}
                    style={{ width: "100%" }}
                    title={activeSystem.startsWith("bloodhound") ? "Puxar tokens da cena ordenados por AGI" : "Puxar tokens da cena para a iniciativa"}
                    onClick={() => {
                      const batch = activeScene.tokens
                        .map((tok) => {
                          const ent = state.entities.find((e) => e.id === tok.entity_id);
                          if (!ent) return null;
                          const initVal = ent.system_id.startsWith("bloodhound")
                            ? (ent.data.attributes?.["AGI"] ?? 0)
                            : 10;
                          return { name: ent.name, init: initVal, entity_id: ent.id };
                        })
                        .filter(Boolean);
                      if (batch.length > 0) {
                        api("/api/trackers/combat", "POST", { action: "add_many", entries: batch });
                      }
                    }}
                  >
                    {activeSystem.startsWith("bloodhound") ? "+ Tokens da Cena (AGI)" : "+ Tokens da Cena"}
                  </button>
                )}
                <div style={{ display: "flex", gap: 4 }}>
                  <input
                    style={{ flex: 1, minWidth: 0 }}
                    placeholder="Combatente..."
                    list="combat-actors-list"
                    value={combatName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCombatName(val);
                      const match = visibleEntities.find((ent) => ent.name === val.trim());
                      if (match && match.system_id.startsWith("bloodhound")) {
                        setCombatInit(match.data.attributes?.["AGI"] ?? 0);
                      }
                    }}
                  />
                  <datalist id="combat-actors-list">
                    {visibleEntities.map((ent) => (
                      <option key={ent.id} value={ent.name} />
                    ))}
                  </datalist>
                  <input
                    type="number"
                    className="num-no-spin"
                    style={{ width: 46 }}
                    value={combatInit}
                    onChange={(e) => setCombatInit(Number(e.target.value) || 0)}
                    title={activeSystem.startsWith("bloodhound") ? "Iniciativa (AGI)" : "Iniciativa"}
                  />
                  <button
                    className="primary"
                    onClick={() => {
                      if (!combatName.trim()) return;
                      const match = visibleEntities.find((ent) => ent.name === combatName.trim());
                      api("/api/trackers/combat", "POST", {
                        action: "add",
                        name: combatName.trim(),
                        init: combatInit,
                        entity_id: match?.id ?? null,
                      });
                      setCombatName("");
                    }}
                  >
                    +
                  </button>
                </div>
                {combat.entries.length > 0 && (
                  confirmKey === "reset-combat" ? (
                    <div style={{ display: "flex", gap: 6 }}>
                      <button className="btn-danger-solid" style={{ flex: 1 }} onClick={() => confirmAction("reset-combat", () => api("/api/trackers/combat", "POST", { action: "reset" }))}>
                        Confirmar Encerramento
                      </button>
                      <button onClick={() => setConfirmKey(null)}>Cancelar</button>
                    </div>
                  ) : (
                    <button
                      className="btn-danger"
                      onClick={() => confirmAction("reset-combat", () => api("/api/trackers/combat", "POST", { action: "reset" }))}
                    >
                      Encerrar Combate
                    </button>
                  )
                )}
              </>
            )}
          </div>
        );
      })()}

      {isGm && showNewHb && (
        <div className="modal-backdrop" style={{ zIndex: 60 }} onClick={() => setShowNewHb(false)}>
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Novo Item Homebrew"
            className="modal"
            style={{ width: 420, maxWidth: "92vw", gap: 10 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!hbName.trim()) return;
              await api("/api/compendium", "POST", {
                system_id: activeSystem,
                category: hbCat,
                name: hbName.trim(),
                summary: hbSummary.trim(),
                data: {
                  power: {
                    name: hbName.trim(),
                    category: hbCat === "armadura" ? "Armadura / Escudo" : "Arma",
                    active: true,
                    rank: 1,
                    cost: 0,
                    action: "-",
                    range: "-",
                    duration: "-",
                    extras: hbSummary.trim(),
                    flaws: "",
                    formula: hbFormula.trim(),
                    damage_formula: hbDamage.trim() || undefined,
                    description: hbSummary.trim(),
                  },
                },
              });
              setHbName("");
              setHbSummary("");
              setHbFormula("");
              setHbDamage("");
              setShowNewHb(false);
            }}
          >
            <div className="row-between">
              <strong style={{ fontSize: 15 }}>Novo Item Homebrew</strong>
              <button type="button" onClick={() => setShowNewHb(false)}>Cancelar</button>
            </div>
            <div>
              <div className="section-label">Nome *</div>
              <input
                autoFocus
                style={{ width: "100%" }}
                placeholder="Ex: Lâmina Rúnica"
                value={hbName}
                onChange={(e) => setHbName(e.target.value)}
              />
            </div>
            <div className="grid-2">
              <div>
                <div className="section-label">Categoria</div>
                <select style={{ width: "100%" }} value={hbCat} onChange={(e) => setHbCat(e.target.value)}>
                  <option value="arma">arma</option>
                  <option value="armadura">armadura</option>
                  <option value="runa">runa</option>
                  <option value="kit">kit</option>
                  <option value="item">item</option>
                </select>
              </div>
              <div>
                <div className="section-label">Resumo</div>
                <input
                  style={{ width: "100%" }}
                  placeholder="Ex: 1d6 Cortante"
                  value={hbSummary}
                  onChange={(e) => setHbSummary(e.target.value)}
                />
              </div>
            </div>
            <div className="grid-2">
              <div>
                <div className="section-label">Fórmula de Ataque</div>
                <input
                  style={{ width: "100%" }}
                  placeholder="Opcional (ex: bh+{Combate}+{mod:FOR})"
                  value={hbFormula}
                  onChange={(e) => setHbFormula(e.target.value)}
                />
              </div>
              <div>
                <div className="section-label">Dano</div>
                <input
                  style={{ width: "100%" }}
                  placeholder="Opcional (ex: 1d6)"
                  value={hbDamage}
                  onChange={(e) => setHbDamage(e.target.value)}
                />
              </div>
            </div>
            <div className="row-between" style={{ marginTop: 4 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Salva direto no Compêndio da mesa</span>
              <button type="submit" className="primary" disabled={!hbName.trim()}>
                Salvar Homebrew
              </button>
            </div>
          </form>
        </div>
      )}

      {state.handout_url && state.handout_url !== dismissedHandout && (
        <div
          className="modal-backdrop"
          onClick={() => setDismissedHandout(state.handout_url ?? null)}
        >
          <div role="dialog" aria-modal="true" aria-label="Imagem Compartilhada (Handout)" className="handout-modal" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <strong style={{ fontSize: 14 }}>Imagem Compartilhada (Handout)</strong>
              <div style={{ display: "flex", gap: 6 }}>
                {isGm && (
                  <button
                    className="primary"
                    onClick={() => api("/api/handout", "POST", { url: null })}
                  >
                    Fechar para Todos
                  </button>
                )}
                <button onClick={() => setDismissedHandout(state.handout_url ?? null)}>
                  Fechar
                </button>
              </div>
            </div>
            {handoutError ? (
              <div style={{ color: "#f87171", fontSize: 13, padding: 12 }}>
                Não foi possível carregar essa imagem (o site de origem bloqueou ou o link não é uma imagem direta).
                Tente arrastar o arquivo salvo no seu PC ou usar o seletor na aba Cenas.
              </div>
            ) : (
              <img
                src={state.handout_url}
                alt="Handout"
                className="handout-img"
                onError={() => setHandoutError(true)}
              />
            )}
          </div>
        </div>
      )}
      {showAudio && (() => {
        const audio = state.audio ?? {
          tracks: [],
          current: { url: "", title: "", playing: false, loop: true, volume: 0.5, offset: 0 },
        };
        const cur = audio.current;
        return (
          <div className="topbar-popover" style={{ width: 330 }}>
            <div className="row-between">
              <strong style={{ fontSize: 13 }}>Áudio da Mesa</strong>
              <button onClick={() => setShowAudio(false)}>Fechar</button>
            </div>

            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="row-between" style={{ fontSize: 12 }}>
                <span>Meu Volume ({localMuted ? "Mudo" : `${Math.round(localVol * 100)}%`})</span>
                <button
                  title={localMuted ? "Desmutar meu áudio (atalho: M)" : "Mutar meu áudio (atalho: M)"}
                  onClick={() => {
                    const next = !localMuted;
                    localStorage.setItem("edimar_vtt_mute", next ? "1" : "0");
                    setLocalMuted(next);
                  }}
                >
                  {localMuted ? "Desmutar" : "Mutar"}
                </button>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={localVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  localStorage.setItem("edimar_vtt_vol", String(v));
                  setLocalVol(v);
                }}
              />
            </div>

            {cur.url && (
              <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div className="row-between">
                  <strong style={{ fontSize: 12 }}>{cur.title || "Faixa"}</strong>
                  <span className="badge">{cur.playing ? "Tocando" : "Pausado"}</span>
                </div>
                {audioError && <div style={{ fontSize: 11.5, color: "#fca5a5" }}>{audioError}</div>}
                {isGm && (
                  <>
                    <div className="row-between" style={{ gap: 6 }}>
                      <button
                        className="primary"
                        onClick={() => api("/api/trackers/audio", "POST", { action: cur.playing ? "pause" : "resume" })}
                      >
                        {cur.playing ? "Pausar" : "Retomar"}
                      </button>
                      <button onClick={() => api("/api/trackers/audio", "POST", { action: "stop" })}>Parar</button>
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}>
                        <input
                          type="checkbox"
                          checked={cur.loop}
                          onChange={(e) => api("/api/trackers/audio", "POST", { action: "set", loop: e.target.checked })}
                        />
                        Loop
                      </label>
                    </div>
                    <div className="row-between" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                      <span>Volume Mestre: {Math.round((cur.volume ?? 0.5) * 100)}%</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        style={{ width: 140 }}
                        value={cur.volume ?? 0.5}
                        onChange={(e) =>
                          api("/api/trackers/audio", "POST", { action: "set", volume: Number(e.target.value) })
                        }
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            {isGm && (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 160, overflowY: "auto" }}>
                  {audio.tracks.map((tr) => (
                    <div key={tr.id} className="card row-between">
                      <span style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {tr.title}
                      </span>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button
                          className="primary"
                          aria-label={`Tocar ${tr.title}`}
                          onClick={() => api("/api/trackers/audio", "POST", { action: "play", url: tr.url, title: tr.title })}
                        >
                          ▶
                        </button>
                        <button
                          className="btn-danger"
                          aria-label={`Remover faixa ${tr.title}`}
                          onClick={() => api("/api/trackers/audio", "POST", { action: "remove_track", track_id: tr.id })}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <label className="btn-file-label">
                    <span>Subir MP3 / OGG / WAV</span>
                    <input
                      className="sr-only"
                      type="file"
                      accept="audio/*"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          const form = new FormData();
                          form.append("file", f);
                          const res = await fetch("/api/upload", { method: "POST", body: form });
                          if (!res.ok) {
                            const err = await res.json().catch(() => null);
                            showError(err?.detail ?? "Falha ao enviar áudio.");
                            return;
                          }
                          const { url } = await res.json();
                          const title = f.name.replace(/\.[^.]+$/, "");
                          await api("/api/trackers/audio", "POST", { action: "add_track", title, url });
                        } catch {
                          showError("Erro de rede ao enviar áudio.");
                        } finally {
                          e.target.value = "";
                        }
                      }}
                    />
                  </label>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      style={{ flex: 1, minWidth: 0 }}
                      placeholder="Nome..."
                      value={newTrackTitle}
                      onChange={(e) => setNewTrackTitle(e.target.value)}
                    />
                    <input
                      style={{ flex: 1, minWidth: 0 }}
                      placeholder="URL MP3..."
                      value={newTrackUrl}
                      onChange={(e) => setNewTrackUrl(e.target.value)}
                    />
                    <button
                      className="primary"
                      onClick={() => {
                        const url = newTrackUrl.trim();
                        if (!url) return;
                        if (!/^https?:\/\/|^\/uploads\//i.test(url)) {
                          showError("URL inválida: informe um link http(s):// ou /uploads/...");
                          return;
                        }
                        api("/api/trackers/audio", "POST", {
                          action: "add_track",
                          title: newTrackTitle.trim() || "Faixa",
                          url,
                        });
                        setNewTrackTitle("");
                        setNewTrackUrl("");
                      }}
                    >
                      +
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        );
      })()}

      <audio
        ref={audioRef}
        preload="none"
        style={{ display: "none" }}
        onError={() => {
          if (state?.audio?.current?.url) {
            setAudioError("Não foi possível carregar esta faixa de áudio.");
          }
        }}
        onLoadedMetadata={() => {
          const el = audioRef.current;
          const cur = state?.audio?.current;
          if (!el || !cur || !cur.playing) return;
          const elapsed = cur.started_at ? Math.max(0, Date.now() / 1000 - cur.started_at) : 0;
          let target = (cur.offset ?? 0) + elapsed;
          if (cur.loop && el.duration && Number.isFinite(el.duration) && el.duration > 0) {
            target = target % el.duration;
          }
          if (Math.abs(el.currentTime - target) > 2.5) {
            try {
              el.currentTime = target;
            } catch {
              // ignore seek error
            }
          }
        }}
      />
      {toastError && (
        <div role="alert" className="toast-error">
          <span>{toastError}</span>
          {!wsConnected && (
            <button style={{ padding: "2px 8px", fontSize: 11.5 }} onClick={loadInitialState}>
              Tentar novamente
            </button>
          )}
          <button aria-label="Fechar aviso" style={{ padding: "2px 6px" }} onClick={() => setToastError(null)}>×</button>
        </div>
      )}
      <div id="dice-box-overlay" />
    </div>
  );
}

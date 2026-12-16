import { useEffect, useMemo, useRef, useState } from "react";
import { FogMenu, FogTool } from "./FogMenu";
import { IconEyeOff, IconPause } from "./Icons";
import { buildSceneVision, inFogArea, movementBlocked } from "./sceneVision";
import { Entity, FogChange, FogEdit, FogRect, MapPoint, Scene, SceneToken } from "./types";
import { VisibilityLayer } from "./VisibilityLayer";

interface Props {
  scene?: Scene;
  entities: Entity[];
  isGm: boolean;
  isBloodhound?: boolean;
  sheetMinimized?: boolean;
  viewer: string;
  playerNames: string[];
  onMoveToken: (sceneId: string, tokenId: string, x: number, y: number) => Promise<void>;
  onToggleHidden: (sceneId: string, tokenId: string, hidden: boolean) => Promise<void>;
  onDeleteToken: (sceneId: string, tokenId: string) => Promise<void>;
  onUpdateFog: (sceneId: string, change: FogChange) => Promise<void>;
  onDropHandout: (fileOrUrl: File | string) => Promise<void>;
  onOpenEntity: (entityId: string) => void;
}

const isEntityOverloaded = (ent?: Entity): boolean => {
  const carga = ent?.data.fields?.carga_mochila;
  if (!carga) return false;
  const m = carga.match(/([\d.]+)\s*\/\s*([\d.]+)/);
  return m ? parseFloat(m[1]) > parseFloat(m[2]) : false;
};

const bloodhoundRangeBand = (meters: number): string => {
  if (meters < 5) return "Corpo a corpo";
  if (meters <= 9) return "Curto (5–9m)";
  if (meters <= 24) return "Médio (10–24m)";
  return "Longo (25m+)";
};

const BARRIER_COLORS = { wall: "#f87171", door: "#fbbf24", window: "#67e8f9" };

function rectangleBetween(start: MapPoint, end: MapPoint): FogRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

function fogStyle({ x, y, width, height }: FogRect) {
  return { left: x, top: y, width, height };
}

export function MapStage({
  scene,
  entities,
  isGm,
  isBloodhound = false,
  sheetMinimized = false,
  viewer,
  playerNames,
  onMoveToken,
  onToggleHidden,
  onDeleteToken,
  onUpdateFog,
  onDropHandout,
  onOpenEntity,
}: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmTokId, setConfirmTokId] = useState<string | null>(null);
  const [dragOverFile, setDragOverFile] = useState(false);
  const [localPos, setLocalPos] = useState<Record<string, { x: number; y: number }>>({});
  const [rulerMode, setRulerMode] = useState(false);
  const [rulerLine, setRulerLine] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [isMeasuring, setIsMeasuring] = useState(false);
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({});
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [fogOpen, setFogOpen] = useState(false);
  const [fogTool, setFogTool] = useState<FogTool | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [hideBackground, setHideBackground] = useState(false);
  const [fogDraft, setFogDraft] = useState<{ start: MapPoint; end: MapPoint } | null>(null);
  const [savingFog, setSavingFog] = useState(false);
  const [fogError, setFogError] = useState(false);
  const [pillCollapsed, setPillCollapsed] = useState(() => window.innerWidth < 900);
  const [mapSize, setMapSize] = useState<{ width: number; height: number } | null>(null);
  const [undoNotice, setUndoNotice] = useState(false);
  const [canUndoMove, setCanUndoMove] = useState(false);
  const tokenHistoryRef = useRef<Array<{ sid: string; tid: string; x: number; y: number }>>([]);

  const undoLastMove = async () => {
    const prev = tokenHistoryRef.current.pop();
    setCanUndoMove(tokenHistoryRef.current.length > 0);
    if (!prev) return;
    try {
      await onMoveToken(prev.sid, prev.tid, prev.x, prev.y);
      setUndoNotice(true);
      window.setTimeout(() => setUndoNotice(false), 1800);
    } catch {
      tokenHistoryRef.current.push(prev);
      setCanUndoMove(true);
    }
  };

  useEffect(() => {
    setMapSize(null);
  }, [scene?.id, scene?.background_url]);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 900) setPillCollapsed(true);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [exploredPolys, setExploredPolys] = useState<MapPoint[][]>([]);
  const exploredSigRef = useRef("");
  const fogDragRef = useRef<{ pointerId: number; start: MapPoint; tool: FogTool } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const camRef = useRef({ zoom: 1, pan: { x: 0, y: 0 } });
  camRef.current = { zoom, pan };
  const viewAsGm = isGm && preview === null;
  const editingFog = viewAsGm && fogOpen;
  const drawingFog = editingFog && fogTool !== null;
  const vision = useMemo(
    () => scene ? buildSceneVision(scene, preview ?? viewer, viewAsGm) : null,
    [scene, preview, viewer, viewAsGm],
  );
  const exploredProfile = preview ?? viewer;

  useEffect(() => {
    exploredSigRef.current = "";
    if (!scene?.id) {
      setExploredPolys([]);
      return;
    }
    try {
      const raw = localStorage.getItem(`edimar_vtt_explored:${scene.id}:${exploredProfile}`);
      const parsed = raw ? JSON.parse(raw) : [];
      setExploredPolys(Array.isArray(parsed) ? parsed : []);
    } catch {
      setExploredPolys([]);
    }
  }, [scene?.id, exploredProfile]);

  useEffect(() => {
    if (!scene?.id || !vision?.dynamic || viewAsGm) return;
    const current = [...vision.sight, ...vision.darkvision].filter((poly) => poly.length >= 3);
    if (current.length === 0) return;
    const sig = JSON.stringify(current);
    if (sig === exploredSigRef.current) return;
    exploredSigRef.current = sig;
    setExploredPolys((prev) => {
      const next = [...prev, ...current].slice(-80);
      try {
        localStorage.setItem(`edimar_vtt_explored:${scene.id}:${exploredProfile}`, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, [scene?.id, exploredProfile, viewAsGm, vision]);

  const clearExplored = () => {
    exploredSigRef.current = "";
    setExploredPolys([]);
    if (!scene?.id) return;
    try {
      const prefix = `edimar_vtt_explored:${scene.id}:`;
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage errors
    }
  };

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.target instanceof Element && e.target.closest(".fog-controls")) return;
      e.preventDefault();
      if (fogDragRef.current) return;
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const { zoom: curZ, pan: curP } = camRef.current;
      const nextZ = Math.min(2.5, Math.max(0.5, Number((curZ + (e.deltaY < 0 ? 0.12 : -0.12)).toFixed(2))));
      const scale = nextZ / curZ;
      setPan({ x: cx - (cx - curP.x) * scale, y: cy - (cy - curP.y) * scale });
      setZoom(nextZ);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [scene?.id]);

  useEffect(() => {
    setFogOpen(false);
    setFogTool(null);
    setPreview(null);
    setFogError(false);
    setFogDraft(null);
    fogDragRef.current = null;
  }, [scene?.id, isGm]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && tokenHistoryRef.current.length > 0) {
        e.preventDefault();
        void undoLastMove();
        return;
      }
      if (e.key === "0") {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      if (e.key === "+" || e.key === "=") {
        setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))));
        return;
      }
      if (e.key === "-" || e.key === "_") {
        setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))));
        return;
      }
      if (isBloodhound && (e.key === "r" || e.key === "R")) {
        setRulerMode((v) => {
          const next = !v;
          if (!next) {
            setRulerLine(null);
            setIsMeasuring(false);
          }
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isBloodhound]);

  useEffect(() => {
    if (!rulerMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setRulerMode(false);
        setRulerLine(null);
        setIsMeasuring(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rulerMode]);

  useEffect(() => {
    if (!fogOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (fogDragRef.current) {
        fogDragRef.current = null;
        setFogDraft(null);
      } else if (fogTool) {
        setFogTool(null);
      } else {
        setFogOpen(false);
        setPreview(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fogOpen, fogTool]);

  if (!scene || !vision) {
    return <div className="stage" style={{ padding: 24 }}>Nenhuma cena ativa.</div>;
  }

  const fogAreas = scene.fog?.areas ?? [];
  const barriers = scene.fog?.barriers ?? [];
  const lights = scene.fog?.lights ?? [];
  const visibleTokens = scene.tokens.filter(vision.canSee);

  const gridSize = scene.grid_size || 50;
  const calcMeters = (x1: number, y1: number, x2: number, y2: number) =>
    Number(((Math.hypot(x2 - x1, y2 - y1) / gridSize) * 1.5).toFixed(1));

  const getMapPoint = (e: React.PointerEvent): MapPoint => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 200, y: 200 };
    return {
      x: Math.max(0, (e.clientX - rect.left - pan.x) / zoom),
      y: Math.max(0, (e.clientY - rect.top - pan.y) / zoom),
    };
  };

  const getFogPoint = (e: React.PointerEvent): MapPoint => {
    const { x, y } = getMapPoint(e);
    return { x: Math.round(x), y: Math.round(y) };
  };

  const getCoords = (e: React.PointerEvent) => {
    const { x, y } = getMapPoint(e);
    if (!scene.show_grid) {
      return { x: Math.round(x), y: Math.round(y) };
    }
    return {
      x: Math.floor(x / gridSize) * gridSize + gridSize / 2,
      y: Math.floor(y / gridSize) * gridSize + gridSize / 2,
    };
  };

  const saveFog = async (edit: FogEdit) => {
    const viewport = {
      viewport_width: stageRef.current?.clientWidth || scene.fog?.viewport_width || 1,
      viewport_height: stageRef.current?.clientHeight || scene.fog?.viewport_height || 1,
    };
    const change: FogChange = { ...edit, ...viewport };
    setSavingFog(true);
    setFogError(false);
    try {
      await onUpdateFog(scene.id, change);
    } catch {
      setFogError(true);
    } finally {
      setSavingFog(false);
    }
  };

  const cancelFogDrag = (e: React.PointerEvent) => {
    if (fogDragRef.current?.pointerId !== e.pointerId) return;
    fogDragRef.current = null;
    setFogDraft(null);
  };

  const moveTarget = (e: React.PointerEvent, id: string) => {
    const target = getCoords(e);
    const token = scene.tokens.find((item) => item.id === id);
    if (!token) return null;
    if (!isGm && vision.settings.enabled && movementBlocked(scene, token, target)) return token;
    return target;
  };

  return (
    <div
      ref={stageRef}
      className={drawingFog ? "stage stage-drawing-fog" : "stage"}
      style={{ cursor: (rulerMode || drawingFog) ? "crosshair" : isPanning ? "grabbing" : "grab" }}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.button !== 1) return;
        if ((e.target as HTMLElement).closest(".stage-controls-bar, .scene-pill, .token, .fog-controls")) return;
        if (fogDragRef.current) return;
        if (drawingFog && e.button === 0) {
          if (savingFog) return;
          const start = getFogPoint(e);
          fogDragRef.current = { pointerId: e.pointerId, start, tool: fogTool };
          e.currentTarget.setPointerCapture(e.pointerId);
          setFogDraft({ start, end: start });
          return;
        }
        if (isBloodhound && (rulerMode || e.altKey) && e.button === 0) {
          const p = getCoords(e);
          setRulerLine({ x1: p.x, y1: p.y, x2: p.x, y2: p.y });
          setIsMeasuring(true);
          return;
        }
        setSelectedId(null);
        setConfirmTokId(null);
        panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
        setIsPanning(true);
      }}
      onDragOver={(e) => {
        if (!viewAsGm) return;
        e.preventDefault();
        setDragOverFile(true);
      }}
      onDragLeave={() => setDragOverFile(false)}
      onDrop={async (e) => {
        if (!viewAsGm) return;
        e.preventDefault();
        setDragOverFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file && (file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(file.name))) {
          await onDropHandout(file);
          return;
        }
        const html = e.dataTransfer.getData("text/html");
        const imgMatch = html.match(/<img[^>]+src=["']([^"']+)["']/i);
        const uri = imgMatch?.[1] || e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
        if (uri && /^https?:\/\//i.test(uri.trim())) {
          await onDropHandout(uri.trim());
        }
      }}
      onPointerMove={(e) => {
        const fogDrag = fogDragRef.current;
        if (fogDrag?.pointerId === e.pointerId) {
          setFogDraft({ start: fogDrag.start, end: getFogPoint(e) });
          return;
        }
        if (isMeasuring && rulerLine) {
          const p = getCoords(e);
          setRulerLine((prev) => (prev ? { ...prev, x2: p.x, y2: p.y } : prev));
          return;
        }
        if (panStartRef.current) {
          const { x, y, panX, panY } = panStartRef.current;
          setPan({ x: panX + (e.clientX - x), y: panY + (e.clientY - y) });
          return;
        }
        if (!draggingId) return;
        const pos = moveTarget(e, draggingId);
        if (pos) setLocalPos((prev) => ({ ...prev, [draggingId]: pos }));
      }}
      onPointerUp={async (e) => {
        const fogDrag = fogDragRef.current;
        if (fogDrag?.pointerId === e.pointerId) {
          const { start, tool } = fogDrag;
          const end = getFogPoint(e);
          cancelFogDrag(e);
          if (tool === "area") {
            const area = rectangleBetween(start, end);
            if (area.width && area.height) await saveFog({ action: "add", area: { ...area, hide_background: hideBackground } });
          } else if (tool === "light") {
            await saveFog({ action: "light", light: { ...start, radius: 200, color: "#ffd59a", enabled: true } });
          } else if (start.x !== end.x || start.y !== end.y) {
            await saveFog({ action: "barrier", barrier: { a: start, b: end, kind: tool, open: false } });
          }
          return;
        }
        if (isMeasuring) {
          setIsMeasuring(false);
          return;
        }
        if (panStartRef.current) {
          panStartRef.current = null;
          setIsPanning(false);
        }
        if (!draggingId) return;
        const tid = draggingId;
        const pos = moveTarget(e, tid);
        setDraggingId(null);
        setLocalPos((prev) => {
          const next = { ...prev };
          delete next[tid];
          return next;
        });
        if (pos) {
          const prevTok = scene.tokens.find((t) => t.id === tid);
          if (prevTok && (prevTok.x !== pos.x || prevTok.y !== pos.y)) {
            tokenHistoryRef.current = [...tokenHistoryRef.current.slice(-9), { sid: scene.id, tid, x: prevTok.x, y: prevTok.y }];
            setCanUndoMove(true);
          }
          await onMoveToken(scene.id, tid, pos.x, pos.y);
        }
      }}
      onPointerCancel={cancelFogDrag}
      onLostPointerCapture={cancelFogDrag}
      onPointerLeave={() => {
        if (panStartRef.current) {
          panStartRef.current = null;
          setIsPanning(false);
        }
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          minWidth: "100%",
          minHeight: "100%",
          width: !scene.backdrop_mode && mapSize ? mapSize.width : "100%",
          height: !scene.backdrop_mode && mapSize ? mapSize.height : "100%",
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: "0 0",
        }}
      >
        {scene.background_url && (
          <img
            src={scene.background_url}
            alt={scene.name}
            className={scene.backdrop_mode ? "stage-backdrop-img" : "stage-map-img"}
            onLoad={(e) => {
              const { naturalWidth, naturalHeight } = e.currentTarget;
              if (naturalWidth > 0 && naturalHeight > 0) {
                setMapSize({ width: naturalWidth, height: naturalHeight });
              }
            }}
            style={scene.backdrop_mode && scene.fog ? {
              width: scene.fog.viewport_width,
              height: scene.fog.viewport_height,
            } : undefined}
          />
        )}

        {scene.show_grid && (
          <div
            className="stage-grid-overlay"
            style={{ backgroundSize: `${scene.grid_size || 50}px ${scene.grid_size || 50}px` }}
          />
        )}

        <VisibilityLayer vision={vision} explored={viewAsGm ? [] : exploredPolys} pan={pan} zoom={zoom} isGm={viewAsGm} />

        {fogAreas.map((area, index) => (viewAsGm || area.hide_background) && (
          <div
            key={area.id}
            className={viewAsGm ? "fog-area fog-area-gm" : "fog-area"}
            style={{
              ...fogStyle(area),
              backgroundColor: viewAsGm
                ? area.hide_background
                  ? vision.settings.color + Math.round(vision.settings.gm_opacity * 255 / 100).toString(16).padStart(2, "0")
                  : undefined
                : vision.settings.color,
              opacity: viewAsGm ? undefined : vision.settings.opacity / 100,
            }}
            aria-hidden="true"
          >
            {editingFog && <span>{index + 1}</span>}
          </div>
        ))}
        {drawingFog && fogTool === "area" && fogDraft && (
          <div className="fog-area fog-area-gm fog-area-draft"
            style={fogStyle(rectangleBetween(fogDraft.start, fogDraft.end))} aria-hidden="true" />
        )}
        {editingFog && (
          <svg className="fog-map-editor" aria-hidden="true">
            {barriers.map(({ id, a, b, kind, open }, i) => (
              <g key={id}>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={BARRIER_COLORS[kind]}
                  strokeWidth="3" strokeDasharray={open || kind === "window" ? "6 4" : undefined} />
                <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 5}>{i + 1}</text>
              </g>
            ))}
            {lights.map(({ id, x, y, color, enabled }, i) => (
              <g key={id}>
                <circle cx={x} cy={y} r="6" stroke={color} strokeWidth="2" fill={enabled ? color : "#0b132b"} />
                <text x={x + 9} y={y + 4}>L{i + 1}</text>
              </g>
            ))}
            {fogDraft && fogTool && fogTool !== "area" && fogTool !== "light" && (
              <line x1={fogDraft.start.x} y1={fogDraft.start.y} x2={fogDraft.end.x} y2={fogDraft.end.y}
                stroke={BARRIER_COLORS[fogTool]} strokeWidth="3" strokeDasharray="6 4" />
            )}
          </svg>
        )}

        {viewAsGm && barriers.filter((b) => b.kind === "door").map(({ id, a, b, open }, i) => (
          <button
            key={id}
            type="button"
            className={`door-toggle-btn ${open ? "open" : ""}`}
            style={{
              left: (a.x + b.x) / 2,
              top: (a.y + b.y) / 2,
              transform: `translate(-50%, -50%) scale(${1 / zoom})`,
            }}
            title={open ? `Fechar porta ${i + 1}` : `Abrir porta ${i + 1}`}
            aria-label={`Porta ${i + 1}: ${open ? "Aberta (clique para fechar)" : "Fechada (clique para abrir)"}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => void saveFog({ action: "barrier", id, barrier: { a, b, kind: "door", open: !open } })}
          >
            {open ? "Aberta" : "Porta"}
          </button>
        ))}

        {visibleTokens.map((tok: SceneToken) => {
          const ent = entities.find((e) => e.id === tok.entity_id);
          const pos = localPos[tok.id] ?? { x: tok.x, y: tok.y };
          const hp = ent?.data.resources?.hp;
          const hpMax = ent?.data.resources?.hp_max;
          const hpPct = hp !== undefined && hpMax ? Math.max(0, Math.min(100, (hp / hpMax) * 100)) : null;
          const obscured = viewAsGm && (tok.hidden || tok.invisible || fogAreas.some((area) => inFogArea(area, pos)));
          const canMove = preview === null && (isGm || !vision.dynamic || vision.controlled.has(tok.id));

          return (
            <div
              key={tok.id}
              tabIndex={0}
              role="button"
              aria-keyshortcuts="Enter Delete ArrowUp ArrowDown ArrowLeft ArrowRight"
              aria-label={`Token ${ent?.name ?? "Desconhecido"}${obscured ? " (oculto)" : ""}`}
              className={`token ${obscured ? "hidden-token" : ""}`}
              style={{
                left: pos.x,
                top: pos.y,
                borderColor: selectedId === tok.id ? "var(--accent)" : tok.color,
                boxShadow: selectedId === tok.id ? "0 0 0 2px rgba(91, 192, 190, 0.45)" : undefined,
              }}
              title={viewAsGm
                ? "Clique para selecionar · Arraste para mover · Duplo-clique abre ficha · Botão direito oculta/revela"
                : canMove ? "Clique para selecionar · Arraste para mover · Duplo-clique abre ficha" : ent?.name}
              onFocus={() => setSelectedId(tok.id)}
              onKeyDown={async (e) => {
                if (e.key === "Escape") {
                  setSelectedId(null);
                  setConfirmTokId(null);
                  (e.currentTarget as HTMLElement).blur();
                } else if (e.key === "Enter" && ent && preview === null) {
                  e.preventDefault();
                  onOpenEntity(ent.id);
                } else if (canMove && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight")) {
                  e.preventDefault();
                  const step = e.shiftKey ? 10 : (scene.grid_size || 50);
                  const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
                  const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
                  tokenHistoryRef.current = [...tokenHistoryRef.current.slice(-9), { sid: scene.id, tid: tok.id, x: tok.x, y: tok.y }];
                  setCanUndoMove(true);
                  await onMoveToken(scene.id, tok.id, Math.max(0, pos.x + dx), Math.max(0, pos.y + dy));
                } else if ((e.key === "Delete" || e.key === "Backspace") && viewAsGm) {
                  e.preventDefault();
                  if (confirmTokId === tok.id) {
                    setConfirmTokId(null);
                    setSelectedId(null);
                    await onDeleteToken(scene.id, tok.id);
                  } else {
                    setConfirmTokId(tok.id);
                  }
                }
              }}
              onPointerDown={(e) => {
                if (e.button !== 0 || !canMove) return;
                e.stopPropagation();
                setSelectedId(tok.id);
                setDraggingId(tok.id);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (ent && preview === null) onOpenEntity(ent.id);
              }}
              onContextMenu={async (e) => {
                e.preventDefault();
                if (viewAsGm) await onToggleHidden(scene.id, tok.id, !tok.hidden);
              }}
            >
              {ent?.avatar && !brokenAvatars[ent.avatar] ? (
                <img
                  src={ent.avatar}
                  alt={ent.name}
                  className="token-img"
                  onError={() => setBrokenAvatars((b) => ({ ...b, [ent.avatar]: true }))}
                />
              ) : (
                <span>{(ent?.name ?? "?").slice(0, 2).toUpperCase()}</span>
              )}
              <div className="token-label">
                <span>{ent?.name ?? "Token"}</span>
                {obscured && <IconEyeOff />}
              </div>
              {hpPct !== null && (
                <div className="token-hp-bar">
                  <div className="token-hp-fill" style={{ width: `${hpPct}%` }} />
                </div>
              )}
            </div>
          );
        })}

        {isBloodhound && (() => {
          const dragTok = draggingId ? visibleTokens.find((t) => t.id === draggingId) : undefined;
          const dragTo = draggingId ? localPos[draggingId] : undefined;
          const dragEnt = dragTok ? entities.find((e) => e.id === dragTok.entity_id) : undefined;
          const activeLine = dragTok && dragTo
            ? { x1: dragTok.x, y1: dragTok.y, x2: dragTo.x, y2: dragTo.y, isToken: true as const }
            : rulerLine
              ? { ...rulerLine, isToken: false as const }
              : null;
          if (!activeLine) return null;
          const meters = calcMeters(activeLine.x1, activeLine.y1, activeLine.x2, activeLine.y2);
          if (meters <= 0) return null;
          const overloaded = activeLine.isToken && isEntityOverloaded(dragEnt);
          const paCost = Math.ceil(meters / 3) * (overloaded ? 4 : 2);
          const mx = (activeLine.x1 + activeLine.x2) / 2;
          const my = (activeLine.y1 + activeLine.y2) / 2;
          const stroke = activeLine.isToken ? "#5BC0BE" : "#f59e0b";
          return (
            <>
              <svg
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  overflow: "visible",
                  pointerEvents: "none",
                  zIndex: 14,
                }}
              >
                <line
                  x1={activeLine.x1}
                  y1={activeLine.y1}
                  x2={activeLine.x2}
                  y2={activeLine.y2}
                  stroke={stroke}
                  strokeWidth={2 / zoom}
                  strokeDasharray={`${6 / zoom} ${4 / zoom}`}
                />
                <circle cx={activeLine.x1} cy={activeLine.y1} r={4 / zoom} fill={stroke} />
                <circle cx={activeLine.x2} cy={activeLine.y2} r={4 / zoom} fill={stroke} />
              </svg>
              <div
                style={{
                  position: "absolute",
                  left: mx,
                  top: my - 18,
                  transform: `translate(-50%, -100%) scale(${1 / zoom})`,
                  transformOrigin: "center bottom",
                  background: "rgba(11, 19, 43, 0.94)",
                  border: `1px solid ${stroke}`,
                  color: "#f8fafc",
                  padding: "3px 8px",
                  borderRadius: 4,
                  fontSize: 11.5,
                  fontFamily: "var(--mono)",
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                  pointerEvents: "none",
                  zIndex: 16,
                }}
              >
                {activeLine.isToken ? (
                  <>
                    <strong>{meters.toFixed(1)} m</strong> · {paCost} PA
                    {overloaded && <span style={{ color: "#f59e0b", marginLeft: 4 }}>(Sobrepeso)</span>}
                  </>
                ) : (
                  <>
                    <strong>{meters.toFixed(1)} m</strong> · {bloodhoundRangeBand(meters)}
                  </>
                )}
              </div>
            </>
          );
        })()}
      </div>

      <div className="scene-pill" onPointerDown={(e) => e.stopPropagation()} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <strong>{scene.name}</strong>
        {!pillCollapsed && scene.notes && (
          <span style={{ color: "var(--text-muted)" }}>
            {!isGm && scene.notes.includes("aba Cenas")
              ? "Cena ativa · Use os tokens ou o chat para jogar."
              : scene.notes}
          </span>
        )}
        <button
          type="button"
          aria-label={pillCollapsed ? "Expandir descrição da cena" : "Recolher descrição da cena"}
          onClick={() => setPillCollapsed((v) => !v)}
          style={{ padding: "2px 8px", fontSize: 11 }}
        >
          {pillCollapsed ? "▾ Info" : "▴ Ocultar"}
        </button>
      </div>

      {!viewAsGm && vision.dynamic && !vision.hasViewers && (
        <div
          role="status"
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: "absolute",
            left: "50%",
            top: "50%",
            transform: "translate(-50%, -50%)",
            maxWidth: 340,
            background: "rgba(11, 19, 43, 0.92)",
            border: "1px solid var(--slate)",
            borderRadius: 8,
            padding: "12px 14px",
            textAlign: "center",
            fontSize: 12.5,
            zIndex: 12,
          }}
        >
          <strong>Visão oculta neste mapa</strong>
          <div style={{ color: "var(--text-muted)", marginTop: 4 }}>
            Você ainda não tem um token com visão nesta cena. Peça ao Mestre ou adicione seu personagem na aba <strong>Atores</strong>.
          </div>
        </div>
      )}

      <div className="stage-controls-bar" onPointerDown={(e) => e.stopPropagation()}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <button
            aria-label="Diminuir zoom"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
            style={{ padding: "4px 9px", fontSize: 11 }}
            title="Diminuir zoom"
          >
            -
          </button>
          <span style={{ fontSize: 11, fontFamily: "var(--mono)", minWidth: 34, textAlign: "center" }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            aria-label="Aumentar zoom"
            onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
            style={{ padding: "4px 9px", fontSize: 11 }}
            title="Aumentar zoom"
          >
            +
          </button>
          {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
            <button
              aria-label="Resetar zoom e posição da câmera"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              style={{ padding: "4px 9px", fontSize: 11 }}
              title="Resetar zoom e posição da câmera (atalho: 0)"
            >
              ↺ Reset
            </button>
          )}
          {isBloodhound && (
            <button
              type="button"
              aria-label="Medir distância no mapa"
              className={rulerMode ? "btn-active" : undefined}
              style={{ padding: "4px 9px", fontSize: 11 }}
              title="Medir distância e faixa de alcance em metros (atalho: R ou Alt + arraste)"
              onClick={() => {
                setRulerMode((v) => {
                  const next = !v;
                  if (!next) {
                    setRulerLine(null);
                    setIsMeasuring(false);
                  }
                  return next;
                });
              }}
            >
              Régua
            </button>
          )}
        </div>
        {(() => {
          const selTok = visibleTokens.find((t) => t.id === selectedId);
          if (!selTok) return null;
          const selEnt = entities.find((e) => e.id === selTok.entity_id);
          return (
            <div className="stage-sel-actions">
              <strong style={{ fontSize: 11.5, color: "var(--accent)" }}>{selEnt?.name ?? "Token"}</strong>
              <span className="desktop-only-hint" style={{ fontSize: 11, color: "#cbd5e1" }}>Setas · Ctrl+Z · Del</span>
              {selEnt && (
                <button type="button" style={{ padding: "4px 9px", fontSize: 11 }} onClick={() => onOpenEntity(selEnt.id)}>
                  Ficha
                </button>
              )}
              {isGm && (
                <>
                  <button
                    type="button"
                    style={{ padding: "4px 9px", fontSize: 11 }}
                    onClick={() => onToggleHidden(scene.id, selTok.id, !selTok.hidden)}
                  >
                    {selTok.hidden ? "Revelar" : "Ocultar"}
                  </button>
                  {confirmTokId === selTok.id ? (
                    <>
                      <span style={{ fontSize: 11, color: "#fca5a5" }}>Remover?</span>
                      <button
                        type="button"
                        className="btn-danger-solid"
                        style={{ padding: "4px 9px", fontSize: 11 }}
                        onClick={async () => {
                          setConfirmTokId(null);
                          setSelectedId(null);
                          await onDeleteToken(scene.id, selTok.id);
                        }}
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        style={{ padding: "4px 9px", fontSize: 11 }}
                        onClick={() => setConfirmTokId(null)}
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-danger"
                      style={{ padding: "4px 9px", fontSize: 11 }}
                      onClick={() => setConfirmTokId(selTok.id)}
                    >
                      Remover
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })()}
        {canUndoMove && (
          <button
            type="button"
            style={{ padding: "4px 9px", fontSize: 11 }}
            title="Desfazer último movimento de token (Ctrl+Z)"
            onClick={() => void undoLastMove()}
          >
            ↺ Desfazer
          </button>
        )}
        {undoNotice && (
          <span role="status" style={{ fontSize: 11, color: "var(--accent)", fontWeight: 600 }}>
            Movimento desfeito ✓
          </span>
        )}
      </div>

      {isGm && (
        <div className={`fog-controls${sheetMinimized ? " fog-lifted" : ""}`} onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={fogOpen ? "primary" : ""}
            aria-expanded={fogOpen}
            onClick={() => {
              setFogOpen(!fogOpen);
              setFogTool(null);
              setPreview(null);
            }}
          >
            <IconEyeOff /> Neblina
          </button>
          {fogOpen && (
            <FogMenu key={scene.id} {...{
              scene, entities, playerNames, tool: fogTool, setTool: setFogTool,
              hideBackground, setHideBackground, preview, setPreview,
              saving: savingFog, error: fogError, save: saveFog,
              onClearExplored: clearExplored,
            }} />
          )}
        </div>
      )}

      {scene.paused && (
        <div className="pause-overlay">
          <div className="pause-banner">
            <IconPause size={18} />
            <span>JOGO PAUSADO</span>
          </div>
        </div>
      )}

      {dragOverFile && (
        <div className="drop-overlay">
          Solte a imagem aqui para mostrar aos jogadores
        </div>
      )}
    </div>
  );
}

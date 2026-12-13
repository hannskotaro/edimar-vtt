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
  viewer: string;
  playerNames: string[];
  onMoveToken: (sceneId: string, tokenId: string, x: number, y: number) => Promise<void>;
  onToggleHidden: (sceneId: string, tokenId: string, hidden: boolean) => Promise<void>;
  onDeleteToken: (sceneId: string, tokenId: string) => Promise<void>;
  onUpdateFog: (sceneId: string, change: FogChange) => Promise<void>;
  onDropHandout: (fileOrUrl: File | string) => Promise<void>;
  onOpenEntity: (entityId: string) => void;
}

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
  const [dragOverFile, setDragOverFile] = useState(false);
  const [localPos, setLocalPos] = useState<Record<string, { x: number; y: number }>>({});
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
      style={{ cursor: isPanning ? "grabbing" : drawingFog ? "crosshair" : "grab" }}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.button !== 1) return;
        if (fogDragRef.current) return;
        if (drawingFog && e.button === 0) {
          if (savingFog) return;
          const start = getFogPoint(e);
          fogDragRef.current = { pointerId: e.pointerId, start, tool: fogTool };
          e.currentTarget.setPointerCapture(e.pointerId);
          setFogDraft({ start, end: start });
          return;
        }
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
        if (pos) await onMoveToken(scene.id, tid, pos.x, pos.y);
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
          inset: 0,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: "0 0",
        }}
      >
        {scene.background_url && (
          <img
            src={scene.background_url}
            alt={scene.name}
            className={scene.backdrop_mode ? "stage-backdrop-img" : "stage-map-img"}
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

        <VisibilityLayer vision={vision} pan={pan} zoom={zoom} isGm={viewAsGm} />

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
              className={`token ${obscured ? "hidden-token" : ""}`}
              style={{ left: pos.x, top: pos.y, borderColor: tok.color }}
              title={viewAsGm
                ? "Arraste para mover · Duplo-clique abre ficha · Botão direito oculta/revela · × remove"
                : canMove ? "Arraste para mover · Duplo-clique abre ficha" : ent?.name}
              onPointerDown={(e) => {
                if (e.button !== 0 || !canMove) return;
                e.stopPropagation();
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
              {viewAsGm && (
                <button
                  className="token-del-btn"
                  title="Remover token da cena"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={async (e) => {
                    e.stopPropagation();
                    await onDeleteToken(scene.id, tok.id);
                  }}
                >
                  ×
                </button>
              )}
              <span>{(ent?.name ?? "?").slice(0, 2).toUpperCase()}</span>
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
      </div>

      <div className="scene-pill" onPointerDown={(e) => e.stopPropagation()} style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <strong>{scene.name}</strong>
        {scene.notes && <span style={{ color: "var(--text-muted)" }}>{scene.notes}</span>}
        {!viewAsGm && vision.dynamic && !vision.hasViewers && (
          <span style={{ color: "var(--text-muted)" }}>Sem fonte de visão para este perfil</span>
        )}
        {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
          <button
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            style={{ padding: "2px 6px", fontSize: 11 }}
            title="Resetar zoom e posição da câmera"
          >
            {Math.round(zoom * 100)}% ↺
          </button>
        )}
      </div>

      {isGm && (
        <div className="fog-controls" onPointerDown={(e) => e.stopPropagation()}>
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

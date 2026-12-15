import { useEffect, useRef, useState } from "react";
import { IconEyeOff, IconPause } from "./Icons";
import { Entity, Scene, SceneToken } from "./types";

interface Props {
  scene?: Scene;
  entities: Entity[];
  isGm: boolean;
  isBloodhound?: boolean;
  onMoveToken: (sceneId: string, tokenId: string, x: number, y: number) => Promise<void>;
  onToggleHidden: (sceneId: string, tokenId: string, hidden: boolean) => Promise<void>;
  onDeleteToken: (sceneId: string, tokenId: string) => Promise<void>;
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

export function MapStage({
  scene,
  entities,
  isGm,
  isBloodhound = false,
  onMoveToken,
  onToggleHidden,
  onDeleteToken,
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
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const camRef = useRef({ zoom: 1, pan: { x: 0, y: 0 } });
  camRef.current = { zoom, pan };

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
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
  }, []);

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

  if (!scene) {
    return <div className="stage" style={{ padding: 24 }}>Nenhuma cena ativa.</div>;
  }

  const visibleTokens = scene.tokens.filter((t) => isGm || !t.hidden);

  const gridSize = scene.grid_size || 50;
  const calcMeters = (x1: number, y1: number, x2: number, y2: number) =>
    Number(((Math.hypot(x2 - x1, y2 - y1) / gridSize) * 1.5).toFixed(1));

  const getCoords = (e: React.PointerEvent) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 200, y: 200 };
    const rawX = Math.max(0, (e.clientX - rect.left - pan.x) / zoom);
    const rawY = Math.max(0, (e.clientY - rect.top - pan.y) / zoom);
    if (!scene.show_grid) {
      return { x: Math.round(rawX), y: Math.round(rawY) };
    }
    return {
      x: Math.floor(rawX / gridSize) * gridSize + gridSize / 2,
      y: Math.floor(rawY / gridSize) * gridSize + gridSize / 2,
    };
  };

  return (
    <div
      ref={stageRef}
      className="stage"
      style={{ cursor: rulerMode ? "crosshair" : isPanning ? "grabbing" : "grab" }}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.button !== 1) return;
        if ((e.target as HTMLElement).closest(".stage-controls-bar, .scene-pill, .token")) return;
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
        if (!isGm) return;
        e.preventDefault();
        setDragOverFile(true);
      }}
      onDragLeave={() => setDragOverFile(false)}
      onDrop={async (e) => {
        if (!isGm) return;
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
        const pos = getCoords(e);
        setLocalPos((prev) => ({ ...prev, [draggingId]: pos }));
      }}
      onPointerUp={async (e) => {
        if (isMeasuring) {
          setIsMeasuring(false);
          return;
        }
        if (panStartRef.current) {
          panStartRef.current = null;
          setIsPanning(false);
        }
        if (!draggingId) return;
        const pos = getCoords(e);
        const tid = draggingId;
        setDraggingId(null);
        setLocalPos((prev) => {
          const next = { ...prev };
          delete next[tid];
          return next;
        });
        await onMoveToken(scene.id, tid, pos.x, pos.y);
      }}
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
          />
        )}

        {scene.show_grid && (
          <div
            className="stage-grid-overlay"
            style={{ backgroundSize: `${scene.grid_size || 50}px ${scene.grid_size || 50}px` }}
          />
        )}

        {visibleTokens.map((tok: SceneToken) => {
          const ent = entities.find((e) => e.id === tok.entity_id);
          const pos = localPos[tok.id] ?? { x: tok.x, y: tok.y };
          const hp = ent?.data.resources?.hp;
          const hpMax = ent?.data.resources?.hp_max;
          const hpPct = hp !== undefined && hpMax ? Math.max(0, Math.min(100, (hp / hpMax) * 100)) : null;

          return (
            <div
              key={tok.id}
              tabIndex={0}
              role="button"
              aria-keyshortcuts="Enter Delete"
              aria-label={`Token ${ent?.name ?? "Desconhecido"}${tok.hidden ? " (oculto)" : ""}`}
              className={`token ${tok.hidden ? "hidden-token" : ""}`}
              style={{
                left: pos.x,
                top: pos.y,
                borderColor: selectedId === tok.id ? "var(--accent)" : tok.color,
                boxShadow: selectedId === tok.id ? "0 0 0 2px rgba(91, 192, 190, 0.45)" : undefined,
              }}
              title="Clique para selecionar · Arraste para mover · Duplo-clique abre ficha · Botão direito oculta/revela"
              onFocus={() => setSelectedId(tok.id)}
              onKeyDown={async (e) => {
                if (e.key === "Escape") {
                  setSelectedId(null);
                  setConfirmTokId(null);
                  (e.currentTarget as HTMLElement).blur();
                } else if (e.key === "Enter" && ent) {
                  e.preventDefault();
                  onOpenEntity(ent.id);
                } else if ((e.key === "Delete" || e.key === "Backspace") && isGm) {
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
                if (e.button !== 0) return;
                e.stopPropagation();
                setSelectedId(tok.id);
                setDraggingId(tok.id);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (ent) onOpenEntity(ent.id);
              }}
              onContextMenu={async (e) => {
                e.preventDefault();
                if (isGm) await onToggleHidden(scene.id, tok.id, !tok.hidden);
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
                {tok.hidden && <IconEyeOff />}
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
        {scene.notes && <span style={{ color: "var(--text-muted)" }}>{scene.notes}</span>}
      </div>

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
              title="Resetar zoom e posição da câmera"
            >
              ↺
            </button>
          )}
          {isBloodhound && (
            <button
              type="button"
              aria-label="Medir distância no mapa"
              className={rulerMode ? "btn-active" : undefined}
              style={{ padding: "4px 9px", fontSize: 11 }}
              title="Medir distância e faixa de alcance em metros (ou segure Alt + arraste)"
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
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4, borderLeft: "1px solid var(--slate)", paddingLeft: 8 }}>
              <strong style={{ fontSize: 11.5, color: "var(--accent)" }}>{selEnt?.name ?? "Token"}</strong>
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
      </div>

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

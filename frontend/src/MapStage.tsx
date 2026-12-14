import { useEffect, useRef, useState } from "react";
import { IconEyeOff, IconPause } from "./Icons";
import { Entity, Scene, SceneToken } from "./types";

interface Props {
  scene?: Scene;
  entities: Entity[];
  isGm: boolean;
  onMoveToken: (sceneId: string, tokenId: string, x: number, y: number) => Promise<void>;
  onToggleHidden: (sceneId: string, tokenId: string, hidden: boolean) => Promise<void>;
  onDeleteToken: (sceneId: string, tokenId: string) => Promise<void>;
  onDropHandout: (fileOrUrl: File | string) => Promise<void>;
  onOpenEntity: (entityId: string) => void;
}

export function MapStage({
  scene,
  entities,
  isGm,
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

  if (!scene) {
    return <div className="stage" style={{ padding: 24 }}>Nenhuma cena ativa.</div>;
  }

  const visibleTokens = scene.tokens.filter((t) => isGm || !t.hidden);

  const gridSize = scene.grid_size || 50;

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
      style={{ cursor: isPanning ? "grabbing" : "grab" }}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.button !== 1) return;
        if ((e.target as HTMLElement).closest(".stage-controls-bar, .scene-pill, .token")) return;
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
                    window.setTimeout(() => setConfirmTokId((cur) => (cur === tok.id ? null : cur)), 4000);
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
              <span>{(ent?.name ?? "?").slice(0, 2).toUpperCase()}</span>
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
                        className="btn-danger"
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
                      onClick={() => {
                        setConfirmTokId(selTok.id);
                        window.setTimeout(() => setConfirmTokId((cur) => (cur === selTok.id ? null : cur)), 4000);
                      }}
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

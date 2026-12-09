import { useRef, useState } from "react";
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
  const [dragOverFile, setDragOverFile] = useState(false);
  const [localPos, setLocalPos] = useState<Record<string, { x: number; y: number }>>({});

  if (!scene) {
    return <div className="stage" style={{ padding: 24 }}>Nenhuma cena ativa.</div>;
  }

  const visibleTokens = scene.tokens.filter((t) => isGm || !t.hidden);

  const gridSize = scene.grid_size || 50;

  const getCoords = (e: React.PointerEvent) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 200, y: 200 };
    const rawX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const rawY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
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
        if (!draggingId) return;
        const pos = getCoords(e);
        setLocalPos((prev) => ({ ...prev, [draggingId]: pos }));
      }}
      onPointerUp={async (e) => {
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

      <div className="scene-pill">
        <strong>{scene.name}</strong>
        {scene.notes && <span style={{ color: "var(--text-muted)", marginLeft: 8 }}>{scene.notes}</span>}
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

      {visibleTokens.map((tok: SceneToken) => {
        const ent = entities.find((e) => e.id === tok.entity_id);
        const pos = localPos[tok.id] ?? { x: tok.x, y: tok.y };
        const hp = ent?.data.resources?.hp;
        const hpMax = ent?.data.resources?.hp_max;
        const hpPct = hp !== undefined && hpMax ? Math.max(0, Math.min(100, (hp / hpMax) * 100)) : null;

        return (
          <div
            key={tok.id}
            className={`token ${tok.hidden ? "hidden-token" : ""}`}
            style={{ left: pos.x, top: pos.y, borderColor: tok.color }}
            title="Arraste para mover · Duplo-clique abre ficha · Botão direito oculta/revela · × remove (GM)"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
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
            {isGm && (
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
  );
}

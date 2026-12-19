import { useEffect, useRef, useState } from "react";
import { IconDice, IconLock, IconUnlock } from "./Icons";
import { CompendiumItem, Entity, PowerItem, StatGroup, SystemTab, VttSystem } from "./types";

interface Props {
  entity: Entity;
  system?: VttSystem;
  isGm: boolean;
  readOnly?: boolean;
  minimized: boolean;
  onMinimizeChange: (minimized: boolean) => void;
  onClose: () => void;
  onSave: (updated: Entity) => Promise<void>;
  onRoll: (formula: string, label: string, modifier: number | string, visibility: "public" | "gm", entityId: string) => Promise<void>;
}

const parseArmorAA = (p: PowerItem): number => {
  if (!/armadura|escudo/i.test(p.category)) return 0;
  const text = `${p.extras ?? ""} ${p.description ?? ""} ${p.name}`;
  const m = text.match(/\+(\d+)\s*AA/i);
  return m ? parseInt(m[1], 10) : 0;
};

const calcBloodhoundLoad = (items: PowerItem[], fo: number, vig: number) => {
  let used = 0;
  let bonus = 0;
  for (const p of items) {
    if (!p.active) continue;
    const text = `${p.extras ?? ""} ${p.flaws ?? ""} ${p.description ?? ""}`;
    const bonusM = text.match(/\+(\d+)\s*esp(?:aços?)?/i);
    if (bonusM) {
      bonus += parseInt(bonusM[1], 10);
      continue;
    }
    const usedM = text.match(/(?:^|[^+\d])(\d+(?:[.,]\d+)?)\s*esp(?:aços?)?/i);
    if (usedM) used += parseFloat(usedM[1].replace(",", "."));
  }
  const max = fo + vig + bonus;
  return { used: Number(used.toFixed(1)), max };
};

const syncBloodhoundDerived = (d: Entity, nextPowers: PowerItem[]): Entity => {
  if (!d.system_id.startsWith("bloodhound")) return { ...d, data: { ...d.data, powers: nextPowers } };
  const curAttrs = d.data.attributes ?? {};
  const rn = curAttrs["RN"] ?? 0;
  const armorAA = nextPowers.filter((p) => p.active).reduce((acc, p) => acc + parseArmorAA(p), 0);
  const { used, max } = calcBloodhoundLoad(nextPowers, curAttrs["FOR"] ?? 0, curAttrs["VIG"] ?? 0);
  return {
    ...d,
    data: {
      ...d.data,
      powers: nextPowers,
      attributes: { ...curAttrs, AA: rn + armorAA },
      fields: { ...(d.data.fields ?? {}), carga_mochila: `${used} / ${max} espaços (FOR + VIG)` },
    },
  };
};

export function SheetModal({ entity, system, isGm, readOnly = false, minimized, onMinimizeChange: setMinimized, onClose, onSave, onRoll }: Props) {
  const [draft, setDraft] = useState<Entity>(() => structuredClone(entity));
  const [pendingRoll, setPendingRoll] = useState<{
    formula: string;
    label: string;
    mode: "normal" | "adv" | "dis";
    mod: string;
    dc: string;
    vis: "public" | "gm";
    isDamage?: boolean;
    paCost?: number;
    scCost?: number;
    deductCosts?: boolean;
  } | null>(null);
  const [locked, setLocked] = useState(true);
  const [autoMinimize, setAutoMinimize] = useState(() => localStorage.getItem("edimar_vtt_automin") === "1");
  const [saving, setSaving] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"discard" | "close" | null>(null);
  const [confirmPowerId, setConfirmPowerId] = useState<string | null>(null);
  const [resError, setResError] = useState<string | null>(null);
  const [resSavedNote, setResSavedNote] = useState<string | null>(null);
  const [lastResUndo, setLastResUndo] = useState<{ prev: Entity; label: string } | null>(null);
  const lastFailedDraftRef = useRef<Entity | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  useEffect(() => {
    setAvatarError(false);
  }, [draft.avatar]);
  useEffect(() => {
    if (locked) setDraft(structuredClone(entity));
  }, [entity, locked]);
  const isDirty = !locked && JSON.stringify(draft) !== JSON.stringify(entity);
  const [dragOverItem, setDragOverItem] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const hasDraggedRef = useRef(false);
  const [winPos, setWinPos] = useState(() => ({
    x: Math.max(8, Math.min(window.innerWidth - 692, Math.round((window.innerWidth - 360) / 2 - 330))),
    y: 62,
  }));
  const dragWinRef = useRef<{ sx: number; sy: number; wx: number; wy: number } | null>(null);
  useEffect(() => {
    const clampPos = (x: number, y: number) => {
      const w = modalRef.current?.offsetWidth || 680;
      const maxX = Math.max(8, window.innerWidth - Math.min(w, window.innerWidth - 16) - 8);
      return {
        x: Math.max(8, Math.min(maxX, x)),
        y: Math.max(8, Math.min(window.innerHeight - 60, y)),
      };
    };
    const onMove = (e: PointerEvent) => {
      const d = dragWinRef.current;
      if (!d) return;
      hasDraggedRef.current = true;
      setWinPos(clampPos(d.wx + (e.clientX - d.sx), d.wy + (e.clientY - d.sy)));
    };
    const onUp = () => {
      dragWinRef.current = null;
    };
    const onResize = () => {
      if (!hasDraggedRef.current && window.innerWidth > 900) {
        setWinPos({
          x: Math.max(8, Math.min(window.innerWidth - 692, Math.round((window.innerWidth - 360) / 2 - 330))),
          y: 62,
        });
        return;
      }
      setWinPos((p) => clampPos(p.x, p.y));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (pendingRoll) {
        setPendingRoll(null);
        return;
      }
      if (confirmAction) {
        setConfirmAction(null);
        return;
      }
      if (!minimized) {
        if (isDirty) {
          setConfirmAction("close");
          return;
        }
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingRoll, confirmAction, minimized, isDirty, onClose]);
  const [powerFilter, setPowerFilter] = useState<string>("Todos");
  const [newPowerName, setNewPowerName] = useState("");
  const [newPowerCat, setNewPowerCat] = useState("Poder");

  const tabs: SystemTab[] = system?.schema.tabs?.length
    ? system.schema.tabs
    : [
        {
          id: "main",
          label: "Atributos & Rolagens",
          attributes: system?.schema.attributes ?? Object.keys(draft.data.attributes ?? {}),
          actions: system?.schema.actions ?? [],
        },
      ];

  const [activeTab, setActiveTab] = useState<string>(tabs[0]?.id ?? "notes");
  useEffect(() => {
    setActiveTab(tabs[0]?.id ?? "notes");
  }, [entity.id]);
  useEffect(() => {
    if (activeTab !== "notes" && activeTab !== "json" && !tabs.some((t) => t.id === activeTab)) {
      setActiveTab(tabs[0]?.id ?? "notes");
    }
  }, [activeTab, tabs]);
  const [jsonText, setJsonText] = useState<string>(() => JSON.stringify(entity.data, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);

  const attrs = draft.data.attributes ?? {};
  const resources = draft.data.resources ?? {};
  const toggles = draft.data.toggles ?? {};
  const fields = draft.data.fields ?? {};
  const powers = draft.data.powers ?? [];
  const resDefs = system?.schema.resources ?? [];
  const currentTab = tabs.find((t) => t.id === activeTab);

  const setAttr = (k: string, val: number) =>
    setDraft((d) => ({
      ...d,
      data: { ...d.data, attributes: { ...(d.data.attributes ?? {}), [k]: val } },
    }));

  const setRes = (k: string, val: number) =>
    setDraft((d) => {
      const nextRes = { ...(d.data.resources ?? {}), [k]: val };
      if (d.system_id.startsWith("bloodhound")) {
        if (k === "st") {
          nextRes.sc_max = val;
          if ((nextRes.sc ?? val) > val) nextRes.sc = val;
        } else if (k === "sc" && nextRes.st !== undefined) {
          nextRes.sc = Math.min(val, nextRes.st);
        }
      }
      return { ...d, data: { ...d.data, resources: nextRes } };
    });

  const applyQuickSave = async (nextDraft: Entity, undoLabel: string, savedMsg = "Salvo ✓") => {
    const prevDraft = draft;
    setResError(null);
    setResSavedNote(null);
    setDraft(nextDraft);
    if (locked && !saving) {
      setSaving(true);
      try {
        await onSave(nextDraft);
        lastFailedDraftRef.current = null;
        setLastResUndo({ prev: prevDraft, label: undoLabel });
        setResSavedNote(savedMsg);
        window.setTimeout(() => setResSavedNote(null), 2000);
      } catch {
        lastFailedDraftRef.current = nextDraft;
        setDraft(prevDraft);
        setResError(`Erro ao salvar ${undoLabel}.`);
      } finally {
        setSaving(false);
      }
    }
  };

  const toggleFlag = async (opt: string) => {
    if (readOnly) return;
    const prevDraft = draft;
    const nextDraft: Entity = {
      ...draft,
      data: { ...draft.data, toggles: { ...(draft.data.toggles ?? {}), [opt]: !toggles[opt] } },
    };
    setResError(null);
    setDraft(nextDraft);
    if (locked && !saving) {
      setSaving(true);
      try {
        await onSave(nextDraft);
      } catch {
        setDraft(prevDraft);
        setResError(`Erro ao salvar condição "${opt}".`);
      } finally {
        setSaving(false);
      }
    }
  };

  const setField = (k: string, val: string) =>
    setDraft((d) => ({
      ...d,
      data: { ...d.data, fields: { ...(d.data.fields ?? {}), [k]: val } },
    }));

  const triggerRoll = async (
    formula: string,
    label: string,
    ignoreModifier = false,
    opts?: { isDamage?: boolean; paCost?: number; scCost?: number }
  ) => {
    if (ignoreModifier) {
      if (!locked && !readOnly) await onSave(draft);
      await onRoll(formula, label, 0, "public", draft.id);
      if (autoMinimize) setMinimized(true);
      return;
    }
    const hasCosts = Boolean((opts?.paCost ?? 0) > 0 || (opts?.scCost ?? 0) > 0);
    setPendingRoll({
      formula,
      label,
      mode: "normal",
      mod: "",
      dc: "",
      vis: "public",
      isDamage: opts?.isDamage,
      paCost: opts?.paCost,
      scCost: opts?.scCost,
      deductCosts: hasCosts && !readOnly,
    });
  };

  const confirmPendingRoll = async () => {
    if (!pendingRoll) return;
    let finalFormula = pendingRoll.formula.trim();
    const isCoc = finalFormula.toLowerCase().startsWith("coc");
    const isBh = finalFormula.toLowerCase().startsWith("bh");
    const isMmRes = finalFormula.toLowerCase().startsWith("mmres");

    if (!pendingRoll.isDamage && !isCoc && !isMmRes && pendingRoll.mode !== "normal") {
      finalFormula = finalFormula.replace(/\{zero:[^}]+\}/g, "").replace(/\s+(?:adv|dis|zero)\b/gi, "");
      const flagMatch = finalFormula.match(/\s+(?:crit\s+\d+|fumble\s+\d+|gd\s+\d+|cd\s+\d+|vs\s+\d+)/i);
      if (flagMatch && flagMatch.index !== undefined) {
        finalFormula = `${finalFormula.slice(0, flagMatch.index)} ${pendingRoll.mode}${finalFormula.slice(flagMatch.index)}`;
      } else {
        finalFormula = `${finalFormula} ${pendingRoll.mode}`;
      }
    }

    const dcNum = parseInt(pendingRoll.dc, 10);
    if (!pendingRoll.isDamage && !Number.isNaN(dcNum) && dcNum > 0 && !isCoc && !finalFormula.toLowerCase().startsWith("dh")) {
      finalFormula = finalFormula.replace(/\s+(?:gd|cd|vs)\s+\d+/gi, "");
      finalFormula = `${finalFormula} ${isBh ? "gd" : "cd"} ${dcNum}`;
    }

    const rollPayload = {
      formula: finalFormula,
      label: pendingRoll.label,
      mod: pendingRoll.mod,
      vis: pendingRoll.vis,
      paCost: pendingRoll.deductCosts ? (pendingRoll.paCost ?? 0) : 0,
      scCost: pendingRoll.deductCosts ? (pendingRoll.scCost ?? 0) : 0,
    };
    setPendingRoll(null);
    let workingDraft = draft;
    let needsSave = !locked && !readOnly;
    if (!readOnly && (rollPayload.paCost > 0 || rollPayload.scCost > 0)) {
      const curRes = workingDraft.data.resources ?? {};
      const nextRes = { ...curRes };
      if (rollPayload.paCost > 0 && curRes.pa !== undefined) {
        nextRes.pa = Math.max(0, curRes.pa - rollPayload.paCost);
      }
      if (rollPayload.scCost > 0 && curRes.sc !== undefined) {
        nextRes.sc = Math.max(0, curRes.sc - rollPayload.scCost);
      }
      workingDraft = { ...workingDraft, data: { ...workingDraft.data, resources: nextRes } };
      setDraft(workingDraft);
      needsSave = true;
    }
    if (needsSave) {
      try {
        await onSave(workingDraft);
      } catch {
        // continue with roll even if auto-deduct save fails
      }
    }
    await onRoll(rollPayload.formula, rollPayload.label, rollPayload.mod, rollPayload.vis, draft.id);
    if (autoMinimize) setMinimized(true);
  };

  const renderStatGroup = (grp: StatGroup) => (
    <div key={grp.title}>
      <div className="section-label">{grp.title}</div>
      <div className="grid-2">
        {grp.keys.map((k) => {
          const starLocked = draft.system_id.startsWith("bloodhound") && k.endsWith("*") && (attrs[k] ?? 0) < 4;
          return (
          <div key={k} className="card row-between" style={{ padding: "6px 8px" }}>
            {grp.rollFormula ? (
              <button
                className="stat-roll-btn"
                disabled={starLocked}
                title={starLocked ? "Perícia especializada (*): exige no mínimo 4 pontos investidos para ser usada" : `Rolar ${k}`}
                onClick={() =>
                  triggerRoll(
                    grp.rollFormula!
                      .replace("{mod_key}", `{mod:${k}}`)
                      .replace("{zero_key}", `{zero:${k}}`)
                      .replace("{key}", `{${k}}`),
                    k
                  )
                }
              >
                <IconDice size={12} />
                <span>{k}</span>
              </button>
            ) : (
              <span style={{ fontSize: 12 }}>{k}</span>
            )}
            <input
              type="number"
              style={{ width: 54, padding: "4px 6px" }}
              disabled={locked}
              value={attrs[k] ?? 0}
              onChange={(e) => setAttr(k, Number(e.target.value))}
            />
          </div>
          );
        })}
      </div>
    </div>
  );

  const filteredPowers = powers.filter(
    (p) => powerFilter === "Todos" || p.category === powerFilter
  );

  const updatePower = (id: string, patch: Partial<PowerItem>) =>
    setDraft((d) => {
      const nextPowers = (d.data.powers ?? []).map((p) => (p.id === id ? { ...p, ...patch } : p));
      return syncBloodhoundDerived(d, nextPowers);
    });

  if (minimized) {
    return (
      <div className="sheet-minimized-bar">
        <strong>{draft.name}</strong>
        <span className="badge">{system?.name ?? draft.system_id}</span>
        <button className="primary" onClick={() => setMinimized(false)}>
          Maximizar
        </button>
        <button onClick={onClose}>Fechar</button>
      </div>
    );
  }

  return (
    <>
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="false"
        aria-label={`Ficha de ${draft.name}`}
        className="modal sheet-modal"
        style={{
          position: "fixed",
          left: winPos.x,
          top: winPos.y,
          zIndex: 45,
          boxShadow: "0 18px 48px rgba(0,0,0,0.65)",
          border: dragOverItem ? "2px dashed var(--accent)" : undefined,
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("application/x-vtt-compendium")) {
            e.preventDefault();
            setDragOverItem(true);
          }
        }}
        onDragLeave={() => setDragOverItem(false)}
        onDrop={async (e) => {
          const raw = e.dataTransfer.getData("application/x-vtt-compendium");
          setDragOverItem(false);
          if (!raw) return;
          e.preventDefault();
          try {
            const item = JSON.parse(raw) as CompendiumItem;
            if (!item.data?.power) return;
            const updated: Entity = {
              ...draft,
              data: {
                ...draft.data,
                powers: [...(draft.data.powers ?? []), { ...item.data.power, id: `cmp-${Date.now()}` }],
              },
            };
            setDraft(updated);
            await onSave(updated);
          } catch {
            // ignore invalid drop payload
          }
        }}
      >
        <div
          className="row-between sheet-modal-header"
          style={{ cursor: "move", userSelect: "none" }}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("button, label, input")) return;
            dragWinRef.current = { sx: e.clientX, sy: e.clientY, wx: winPos.x, wy: winPos.y };
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {(() => {
              const avatarNode =
                draft.avatar && !avatarError ? (
                  <img
                    src={draft.avatar}
                    alt={draft.name}
                    className="avatar-circle"
                    style={{ width: 40, height: 40, opacity: avatarUploading ? 0.5 : 1 }}
                    onError={() => setAvatarError(true)}
                  />
                ) : (
                  <span className="avatar-fallback" style={{ width: 40, height: 40, fontSize: 13, opacity: avatarUploading ? 0.5 : 1 }}>
                    {avatarUploading ? "..." : draft.name.slice(0, 2).toUpperCase()}
                  </span>
                );
              if (readOnly) return avatarNode;
              return (
                <label
                  className="avatar-upload-trigger"
                  aria-label="Enviar ou trocar foto de perfil"
                  title={avatarUploading ? "Enviando foto..." : "Clique para enviar ou trocar foto de perfil"}
                >
                  {avatarNode}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={avatarUploading}
                    style={{ display: "none" }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      setAvatarUploading(true);
                      setResError(null);
                      try {
                        const form = new FormData();
                        form.append("file", file);
                        const res = await fetch("/api/upload", { method: "POST", body: form });
                        if (!res.ok) throw new Error("upload failed");
                        const data = await res.json();
                        const nextDraft: Entity = { ...draft, avatar: data.url };
                        setDraft(nextDraft);
                        if (locked) await onSave(nextDraft);
                      } catch {
                        setResError("Não foi possível enviar a foto de perfil.");
                      } finally {
                        setAvatarUploading(false);
                      }
                    }}
                  />
                </label>
              );
            })()}
            <strong style={{ fontSize: 18 }}>{draft.name}</strong>
            <span className="badge">{system?.name ?? draft.system_id}</span>
            {!locked && !readOnly && draft.avatar && (
              <button
                type="button"
                className="btn-danger"
                style={{ padding: "3px 7px", fontSize: 11 }}
                title="Remover foto de perfil"
                onClick={() => setDraft((d) => ({ ...d, avatar: "" }))}
              >
                Remover foto
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {readOnly ? (
              <span className="badge">Somente leitura</span>
            ) : (
            <button
              className={locked ? "" : "primary"}
              style={locked ? { color: "var(--text-muted)", borderColor: "var(--slate)" } : undefined}
              onClick={() => {
                if (!locked && isDirty) {
                  setConfirmAction("discard");
                  return;
                }
                setConfirmAction(null);
                setLocked((v) => !v);
              }}
              title={locked ? "Desbloquear edição da ficha" : "Travar edição da ficha"}
            >
              {locked ? <IconLock /> : <IconUnlock />}
              <span>{locked ? "Travada" : "Editável"}</span>
            </button>
            )}
            {!locked && (
              <button
                className="primary"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    if (activeTab === "json") {
                      let parsed;
                      try {
                        parsed = JSON.parse(jsonText);
                      } catch {
                        setJsonError("JSON inválido. Corrija a sintaxe antes de salvar.");
                        return;
                      }
                      await onSave({ ...draft, data: parsed });
                    } else {
                      await onSave(draft);
                    }
                    setLocked(true);
                  } catch {
                    setResError("Não foi possível salvar a ficha.");
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                {saving ? "Salvando..." : isDirty ? "Salvar *" : "Salvar"}
              </button>
            )}
            <button
              className={autoMinimize ? "btn-active" : undefined}
              title="Minimizar ficha automaticamente ao rolar"
              onClick={() => {
                setAutoMinimize((v) => {
                  const next = !v;
                  localStorage.setItem("edimar_vtt_automin", next ? "1" : "0");
                  return next;
                });
              }}
            >
              Auto-min
            </button>
            <button onClick={() => setMinimized(true)}>Minimizar</button>
            <button
              aria-label="Fechar ficha"
              onClick={() => {
                if (isDirty) {
                  setConfirmAction("close");
                  return;
                }
                onClose();
              }}
            >
              Fechar
            </button>
          </div>
        </div>

        {confirmAction && (
          <div className="row-between" style={{ background: "#7f1d1d", border: "1px solid #f87171", color: "#fee2e2", padding: "6px 10px", borderRadius: 6, fontSize: 12 }}>
            <span>Há alterações não salvas. {confirmAction === "discard" ? "Descartar e travar?" : "Fechar mesmo assim?"}</span>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="btn-danger-solid"
                onClick={() => {
                  const act = confirmAction;
                  setConfirmAction(null);
                  if (act === "discard") {
                    setLocked(true);
                    setJsonText(JSON.stringify(entity.data, null, 2));
                    setJsonError(null);
                  } else {
                    onClose();
                  }
                }}
              >
                Confirmar
              </button>
              <button type="button" onClick={() => setConfirmAction(null)}>Cancelar</button>
            </div>
          </div>
        )}

        {!readOnly && !locked && (
          <div style={{ fontSize: 11.5, color: "var(--accent)", background: "rgba(91, 192, 190, 0.1)", border: "1px solid var(--slate)", borderRadius: 4, padding: "4px 8px" }}>
            Modo edição ativo — clique em <strong>Salvar</strong> ao concluir.
          </div>
        )}

        {resDefs.length > 0 && (
          <>
          <div className="res-grid">
            {resDefs.map((r) => {
              const curVal = resources[r.key] ?? 0;
              const maxVal = resources[r.maxKey] ?? 0;
              const cap = draft.system_id.startsWith("bloodhound") && r.key === "sc" && resources.st !== undefined
                ? Math.min(maxVal > 0 ? maxVal : resources.st, resources.st)
                : maxVal;
              const adjustRes = async (delta: number) => {
                const curRes = draft.data.resources ?? {};
                let nextVal = Math.max(0, curVal + delta);
                if (delta > 0 && cap > 0) nextVal = Math.min(cap, nextVal);
                const nextRes = { ...curRes, [r.key]: nextVal };
                if (draft.system_id.startsWith("bloodhound")) {
                  if (r.key === "st") {
                    nextRes.sc_max = nextVal;
                    if ((nextRes.sc ?? nextVal) > nextVal) nextRes.sc = nextVal;
                  } else if (r.key === "sc" && curRes.st !== undefined) {
                    nextVal = Math.min(nextVal, curRes.st);
                    nextRes.sc = nextVal;
                  }
                }
                const nextDraft: Entity = {
                  ...draft,
                  data: { ...draft.data, resources: nextRes },
                };
                await applyQuickSave(nextDraft, r.label);
              };
              return (
                <div key={r.key} className="card" style={{ minWidth: 0, padding: "6px 8px", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 4 }}>
                  <div className="section-label" style={{ marginBottom: 2, fontSize: 10.5, letterSpacing: "0.04em", whiteSpace: "normal", lineHeight: 1.2 }}>{r.label}</div>
                  <div style={{ display: "flex", gap: 3, alignItems: "center" }}>
                    <button type="button" aria-label={`Reduzir ${r.label}`} disabled={saving || readOnly || curVal <= 0} style={{ padding: "2px 6px" }} title={`Ajuste rápido: reduzir ${r.label}`} onClick={() => adjustRes(-1)}>-</button>
                    <input
                      type="number"
                      className="num-no-spin"
                      aria-label={`${r.label} atual`}
                      style={{
                        width: `${Math.max(2, String(curVal).length) + 1.4}ch`,
                        minWidth: 36,
                        padding: "3px 4px",
                      }}
                      disabled={locked || readOnly}
                      value={curVal}
                      onChange={(e) => {
                        const next = Math.max(0, Number(e.target.value) || 0);
                        e.currentTarget.value = String(next);
                        setRes(r.key, next);
                      }}
                    />
                    <button type="button" aria-label={`Aumentar ${r.label}`} disabled={saving || readOnly || (cap > 0 && curVal >= cap)} style={{ padding: "2px 6px" }} title={`Ajuste rápido: aumentar ${r.label}`} onClick={() => adjustRes(1)}>+</button>
                    <span style={{ color: "var(--text-muted)" }}>/</span>
                    <input
                      type="number"
                      className="num-no-spin"
                      aria-label={`${r.label} máximo`}
                      style={{
                        width: `${Math.max(2, String(resources[r.maxKey] ?? 0).length) + 1.4}ch`,
                        minWidth: 36,
                        padding: "3px 4px",
                      }}
                      disabled={locked || readOnly}
                      value={resources[r.maxKey] ?? 0}
                      onChange={(e) => {
                        const next = Math.max(0, Number(e.target.value) || 0);
                        e.currentTarget.value = String(next);
                        setRes(r.maxKey, next);
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {!readOnly && draft.system_id.startsWith("bloodhound") && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {[2, 3, 5].map((cost) => (
                <button
                  key={cost}
                  type="button"
                  disabled={saving || (resources.pa ?? 0) <= 0}
                  style={{ padding: "3px 8px", fontSize: 11.5 }}
                  title={`Descontar ${cost} PA`}
                  onClick={() => {
                    const curRes = draft.data.resources ?? {};
                    const nextPa = Math.max(0, (curRes.pa ?? 0) - cost);
                    void applyQuickSave(
                      { ...draft, data: { ...draft.data, resources: { ...curRes, pa: nextPa } } },
                      `-${cost} PA`,
                      `-${cost} PA ✓`,
                    );
                  }}
                >
                  -{cost} PA
                </button>
              ))}
              <button
                type="button"
                disabled={saving}
                style={{ padding: "3px 9px", fontSize: 11.5 }}
                title="Restaurar PA para o máximo (virada de turno)"
                onClick={() => {
                  const curRes = draft.data.resources ?? {};
                  const paMax = curRes.pa_max ?? curRes.pa ?? 0;
                  void applyQuickSave(
                    { ...draft, data: { ...draft.data, resources: { ...curRes, pa: paMax } } },
                    "PA",
                    "PA restaurado ✓",
                  );
                }}
              >
                ↺ PA ({resources.pa_max ?? 0})
              </button>
              {draft.system_id === "bloodhound" && (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    style={{ padding: "3px 9px", fontSize: 11.5 }}
                    title="Descanso: restaura SC até ST atual e PA para o máximo"
                    onClick={() => {
                      const curRes = draft.data.resources ?? {};
                      const stCur = curRes.st ?? curRes.sc_max ?? 0;
                      const paMax = curRes.pa_max ?? curRes.pa ?? 0;
                      void applyQuickSave(
                        {
                          ...draft,
                          data: {
                            ...draft.data,
                            resources: { ...curRes, sc: stCur, sc_max: stCur, pa: paMax },
                          },
                        },
                        "Descanso",
                        "Descanso ✓",
                      );
                    }}
                  >
                    Descanso (SC=ST)
                  </button>
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      border: "1px solid var(--slate)",
                      borderRadius: 5,
                      padding: "1px 6px",
                      fontSize: 11.5,
                    }}
                  >
                    <span style={{ color: "var(--text-muted)" }}>EXP</span>
                    <button
                      type="button"
                      aria-label="Reduzir EXP"
                      disabled={saving || (attrs["EXP"] ?? 0) <= 0}
                      style={{ padding: "1px 6px", fontSize: 11.5 }}
                      title="Reduzir 1 ponto de EXP"
                      onClick={() => {
                        const curAttrs = draft.data.attributes ?? {};
                        const nextExp = Math.max(0, (curAttrs["EXP"] ?? 0) - 1);
                        void applyQuickSave(
                          { ...draft, data: { ...draft.data, attributes: { ...curAttrs, EXP: nextExp } } },
                          "EXP",
                          `EXP: ${nextExp} ✓`,
                        );
                      }}
                    >
                      -
                    </button>
                    <strong style={{ fontFamily: "var(--mono)", minWidth: 16, textAlign: "center" }}>
                      {attrs["EXP"] ?? 0}
                    </strong>
                    <button
                      type="button"
                      aria-label="Aumentar EXP"
                      disabled={saving}
                      style={{ padding: "1px 6px", fontSize: 11.5 }}
                      title="Adicionar +1 ponto de EXP"
                      onClick={() => {
                        const curAttrs = draft.data.attributes ?? {};
                        const nextExp = (curAttrs["EXP"] ?? 0) + 1;
                        void applyQuickSave(
                          { ...draft, data: { ...draft.data, attributes: { ...curAttrs, EXP: nextExp } } },
                          "EXP",
                          `+1 EXP (total: ${nextExp}) ✓`,
                        );
                      }}
                    >
                      +
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {locked && !readOnly && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11, color: "var(--text-muted)" }}>
              <span>Modo jogo: botões <code>-</code>/<code>+</code> salvam automaticamente; clique em <strong>Travada</strong> para editar atributos.</span>
              {saving && <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>Salvando...</span>}
              {!saving && resSavedNote && <span style={{ color: "var(--accent)", fontWeight: 600 }}>{resSavedNote}</span>}
              {lastResUndo && (
                <button
                  type="button"
                  style={{ padding: "2px 8px", fontSize: 11 }}
                  disabled={saving}
                  onClick={async () => {
                    const undoTarget = lastResUndo.prev;
                    setSaving(true);
                    setResError(null);
                    try {
                      setDraft(undoTarget);
                      await onSave(undoTarget);
                      setLastResUndo(null);
                      setResSavedNote("Desfeito ✓");
                      window.setTimeout(() => setResSavedNote(null), 1800);
                    } catch {
                      setResError("Erro ao desfazer ajuste.");
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  Desfazer {lastResUndo.label}
                </button>
              )}
            </div>
          )}
          </>
        )}
        {resError && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11.5, color: "#fca5a5" }}>
            <span>{resError}</span>
            {lastFailedDraftRef.current && (
              <button
                type="button"
                style={{ padding: "2px 8px", fontSize: 11 }}
                disabled={saving}
                onClick={async () => {
                  const retryDraft = lastFailedDraftRef.current;
                  if (!retryDraft) return;
                  setSaving(true);
                  setResError(null);
                  try {
                    setDraft(retryDraft);
                    await onSave(retryDraft);
                    lastFailedDraftRef.current = null;
                    setResSavedNote("Salvo ✓");
                    window.setTimeout(() => setResSavedNote(null), 2000);
                  } catch {
                    setResError("Erro ao tentar salvar novamente.");
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                Tentar novamente
              </button>
            )}
          </div>
        )}

        {draft.system_id === "mm3e" && (() => {
          const cap = 2 * (resources.pl ?? 10);
          const esqRes = (attrs["Esquiva"] ?? 0) + (attrs["Resistência"] ?? 0);
          const apaRes = (attrs["Aparar"] ?? 0) + (attrs["Resistência"] ?? 0);
          const fortVon = (attrs["Fortitude"] ?? 0) + (attrs["Vontade"] ?? 0);
          const itemStyle = (v: number) => ({ color: v > cap ? "#f87171" : "var(--accent)", fontFamily: "var(--mono)", fontSize: 11.5 });
          return (
            <div className="row-between" style={{ background: "var(--bg-deep)", border: "1px solid var(--slate)", padding: "5px 10px", borderRadius: 6, flexWrap: "wrap" }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Auditoria 2×NP (Teto {cap}):</span>
              <span style={itemStyle(esqRes)}>Esq+Res: {esqRes}/{cap}</span>
              <span style={itemStyle(apaRes)}>Apa+Res: {apaRes}/{cap}</span>
              <span style={itemStyle(fortVon)}>Fort+Von: {fortVon}/{cap}</span>
            </div>
          );
        })()}

        {draft.system_id === "daggerheart" && (resources.stress_max ?? 0) > 0 && (resources.stress ?? 0) >= (resources.stress_max ?? 0) && (
          <div style={{ background: "#7f1d1d", border: "1px solid #f87171", color: "#fee2e2", padding: "5px 10px", borderRadius: 6, fontSize: 12 }}>
            Fadiga no máximo: personagem está automaticamente <strong>Vulnerável</strong>.
          </div>
        )}

        {draft.system_id.startsWith("bloodhound") && (() => {
          const modOf = (v: number) => (v <= 0 ? -1 : Math.floor(v / 2));
          const agi = attrs["AGI"] ?? 0;
          const san = attrs["SAN"] ?? 0;
          const fo = attrs["FOR"] ?? 0;
          const vig = attrs["VIG"] ?? 0;
          const paCalc = 10 + Math.floor(agi / 2) + Math.floor(san / 2);
          const hp = resources.hp ?? 0;
          const hpMax = resources.hp_max ?? 0;
          const sc = resources.sc ?? 0;
          const scMax = resources.sc_max ?? 0;
          const load = calcBloodhoundLoad(powers, fo, vig);
          const overloaded = load.used > load.max;
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ background: "var(--bg-deep)", border: "1px solid var(--slate)", padding: "5px 10px", borderRadius: 6, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 10px", fontSize: 11.5, fontFamily: "var(--mono)" }}>
                <span style={{ color: "var(--text-muted)", fontFamily: "inherit" }}>Mods:</span>
                <span>FOR {modOf(fo) >= 0 ? `+${modOf(fo)}` : modOf(fo)}</span>
                <span>AGI {modOf(agi) >= 0 ? `+${modOf(agi)}` : modOf(agi)}</span>
                <span>VIG {modOf(vig) >= 0 ? `+${modOf(vig)}` : modOf(vig)}</span>
                <span>INT {modOf(attrs["INT"] ?? 0) >= 0 ? `+${modOf(attrs["INT"] ?? 0)}` : modOf(attrs["INT"] ?? 0)}</span>
                <span>SAN {modOf(san) >= 0 ? `+${modOf(san)}` : modOf(san)}</span>
                <span style={{ color: overloaded ? "#f59e0b" : "var(--accent)" }}>
                  PA Calc: {paCalc} · Carga: {load.used}/{load.max}{overloaded ? " (Sobrepeso: 4 PA/3m)" : ""}
                </span>
              </div>
              {hpMax > 0 && hp <= 0 && (
                <div style={{ background: "#7f1d1d", border: "1px solid #f87171", color: "#fee2e2", padding: "5px 10px", borderRadius: 6, fontSize: 12 }}>
                  <strong>Morrendo (0 PV):</strong> Teste de morte <code>1d6</code> (5–6 sucesso, 1–2 falha).
                </div>
              )}
              {hpMax > 0 && hp > 0 && hp <= hpMax / 2 && (
                <div style={{ background: "#78350f", border: "1px solid #f59e0b", color: "#fef3c7", padding: "5px 10px", borderRadius: 6, fontSize: 12 }}>
                  <strong>Machucado (≤ 50% PV):</strong> -3 contra efeitos mentais e rúnicos.
                </div>
              )}
              {scMax > 0 && sc <= 0 && (
                <div style={{ background: "#7f1d1d", border: "1px solid #f87171", color: "#fee2e2", padding: "5px 10px", borderRadius: 6, fontSize: 12 }}>
                  <strong>Loucura (0 SC):</strong> Máx. 3 turnos antes de fuga forçada (-3 ST/turno extra).
                </div>
              )}
              {scMax > 0 && sc > 0 && sc <= scMax / 2 && (
                <div style={{ background: "#78350f", border: "1px solid #f59e0b", color: "#fef3c7", padding: "5px 10px", borderRadius: 6, fontSize: 12 }}>
                  <strong>Perturbação (≤ 50% SC):</strong> Sanidade Total em risco.
                </div>
              )}
            </div>
          );
        })()}

        <div className="sheet-tabs" style={{ flexWrap: "wrap" }}>
          {tabs.map((t) => (
            <button
              key={t.id}
              className={`sheet-tab-btn ${activeTab === t.id ? "active" : ""}`}
              onClick={() => setActiveTab(t.id)}
            >
              {t.label}
            </button>
          ))}
          <button
            className={`sheet-tab-btn ${activeTab === "notes" ? "active" : ""}`}
            onClick={() => setActiveTab("notes")}
          >
            Notas
          </button>
          {isGm && (
            <button
              className={`sheet-tab-btn ${activeTab === "json" ? "active" : ""}`}
              onClick={() => {
                setJsonText(JSON.stringify(draft.data, null, 2));
                setJsonError(null);
                setActiveTab("json");
              }}
            >
              JSON
            </button>
          )}
        </div>

        <div className="sheet-modal-body">
        {currentTab && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {currentTab.groups?.map(renderStatGroup)}

            {currentTab.attributes && currentTab.attributes.length > 0 && (
              <div className="grid-2">
                {currentTab.attributes.map((k) => (
                  <div key={k} className="card row-between">
                    <span style={{ fontSize: 12 }}>{k}</span>
                    <input
                      type="number"
                      style={{ width: 58 }}
                      disabled={locked}
                      value={attrs[k] ?? 0}
                      onChange={(e) => setAttr(k, Number(e.target.value))}
                    />
                  </div>
                ))}
              </div>
            )}

            {currentTab.toggles && (
              <div>
                <div className="section-label">{currentTab.toggles.title}</div>
                {currentTab.toggles.options.length > 8 ? (() => {
                  const groups: { title: string; items: string[] }[] = [
                    { title: "Físicas / Dano", items: [] },
                    { title: "Combate / Movimento", items: [] },
                    { title: "Mentais / Sanidade", items: [] },
                    { title: "Gerais", items: [] },
                  ];
                  for (const opt of currentTab.toggles.options) {
                    if (/sangra|envenen|queim|asfix|exaust|cansad|ferid|machuc|doen|morrend|hemorrag|incendi|intoxic/i.test(opt)) groups[0].items.push(opt);
                    else if (/atord|caíd|caid|imobil|agarr|desarm|ceg|surd|derrub|paralis|incapac|inconscien/i.test(opt)) groups[1].items.push(opt);
                    else if (/amedront|confus|enlouqu|loucur|alucin|perturb|pânico|panico|insan|fúria|furia/i.test(opt)) groups[2].items.push(opt);
                    else groups[3].items.push(opt);
                  }
                  return (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {groups.filter((g) => g.items.length > 0).map((g) => (
                        <div key={g.title}>
                          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{g.title}</div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {g.items.map((opt) => (
                              <button
                                key={opt}
                                disabled={readOnly}
                                className={`chip-toggle ${toggles[opt] ? "active" : ""}`}
                                onClick={() => toggleFlag(opt)}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })() : (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {currentTab.toggles.options.map((opt) => (
                      <button
                        key={opt}
                        disabled={readOnly}
                        className={`chip-toggle ${toggles[opt] ? "active" : ""}`}
                        onClick={() => toggleFlag(opt)}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {currentTab.actions && currentTab.actions.length > 0 && (
              <div>
                <div className="section-label">Rolagens Rápidas</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {currentTab.actions.map((act) => (
                    <button key={act.label} onClick={() => triggerRoll(act.formula, act.label)}>
                      <IconDice />
                      <span>{act.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {currentTab.listKey === "powers" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="row-between" style={{ flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    {["Todos", ...(currentTab.categories ?? ["Poder", "Vantagem", "Equipamento"])].map((cat) => (
                      <button
                        key={cat}
                        className={powerFilter === cat ? "primary" : ""}
                        onClick={() => setPowerFilter(cat)}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                  {!locked && (
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      <input
                        placeholder="Novo item..."
                        value={newPowerName}
                        onChange={(e) => setNewPowerName(e.target.value)}
                        style={{ width: 150 }}
                      />
                      <select value={newPowerCat} onChange={(e) => setNewPowerCat(e.target.value)}>
                        {(currentTab.categories ?? ["Poder", "Vantagem", "Equipamento"]).map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <button
                        className="primary"
                        onClick={() => {
                          if (!newPowerName.trim()) return;
                          const isBhSys = draft.system_id.startsWith("bloodhound");
                          const isRuneCat = /runa/i.test(newPowerCat);
                          const isWeapCat = /arma/i.test(newPowerCat);
                          const defaultFormula = isBhSys
                            ? isRuneCat
                              ? "bh+{Runomância*}+{mod:SAN}{zero:SAN}"
                              : isWeapCat
                                ? "bh+{Combate}+{mod:FOR}{zero:FOR}"
                                : ""
                            : "1d20";
                          const item: PowerItem = {
                            id: `item-${Date.now()}`,
                            name: newPowerName.trim(),
                            category: newPowerCat,
                            active: true,
                            rank: 1,
                            cost: isBhSys ? (isRuneCat ? 3 : 0) : 1,
                            action: isBhSys ? (isRuneCat || isWeapCat ? "5 PA" : "-") : "Padrão",
                            range: "Perto",
                            duration: "Instantâneo",
                            extras: "",
                            flaws: "",
                            formula: defaultFormula,
                            description: "",
                          };
                          setDraft((d) => syncBloodhoundDerived(d, [...(d.data.powers ?? []), item]));
                          setNewPowerName("");
                        }}
                      >
                        + Add
                      </button>
                    </div>
                  )}
                </div>

                {filteredPowers.map((p) => (
                  <div key={p.id} className="card" style={{ opacity: p.active ? 1 : 0.55 }}>
                    <div className="row-between" style={{ marginBottom: 6, flexWrap: "wrap", gap: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={p.active}
                          disabled={locked}
                          onChange={(e) => updatePower(p.id, { active: e.target.checked })}
                          title="Ativar / Desativar"
                        />
                        <strong>{p.name}</strong>
                        <span className="badge">{p.category}</span>
                        {p.cost > 0 && (
                          <span className="badge">
                            {draft.system_id.startsWith("bloodhound")
                              ? /runa/i.test(p.category)
                                ? `${p.cost} SC`
                                : `${p.cost} Td`
                              : `Grad. ${p.rank} · ${p.cost} PP`}
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: 4 }}>
                        {p.formula && (() => {
                          const isBhSys = draft.system_id.startsWith("bloodhound");
                          const isRune = /runa/i.test(p.category);
                          const runeLocked = isBhSys && isRune && (attrs["Runomância*"] ?? 0) < 4;
                          const paMatch = p.action?.match(/(\d+)\s*PA/i);
                          const paCost = isBhSys && paMatch ? parseInt(paMatch[1], 10) : 0;
                          const scCost = isBhSys && isRune ? (p.cost || 0) : 0;
                          return (
                            <button
                              disabled={runeLocked}
                              title={runeLocked ? "Requer Runomância* >= 4 pontos para conjurar runas" : undefined}
                              onClick={() => triggerRoll(p.formula, p.name, false, { paCost, scCost })}
                            >
                              <IconDice size={12} />
                              <span>{p.damage_formula ? "Atacar" : "Rolar"}</span>
                            </button>
                          );
                        })()}
                        {p.damage_formula && (
                          <>
                            <button
                              className="primary"
                              onClick={() => triggerRoll(p.damage_formula!, `${p.name} (Dano)`, false, { isDamage: true })}
                            >
                              <IconDice size={12} />
                              <span>Dano</span>
                            </button>
                            {draft.system_id === "coc7e" && (
                              <button
                                onClick={() => triggerRoll(`${p.damage_formula!} imp`, `${p.name} (Empalar)`, true)}
                                title="Dano Extremo / Empalamento"
                              >
                                Empalar
                              </button>
                            )}
                          </>
                        )}
                        {!locked && (
                          confirmPowerId === p.id ? (
                            <>
                              <button
                                type="button"
                                className="btn-danger-solid"
                                onClick={() => {
                                  setConfirmPowerId(null);
                                  setDraft((d) => syncBloodhoundDerived(d, (d.data.powers ?? []).filter((x) => x.id !== p.id)));
                                }}
                              >
                                Confirmar
                              </button>
                              <button type="button" onClick={() => setConfirmPowerId(null)}>Cancelar</button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn-danger"
                              onClick={() => setConfirmPowerId(p.id)}
                            >
                              Remover
                            </button>
                          )
                        )}
                      </div>
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", display: "flex", gap: 10, flexWrap: "wrap" }}>
                      {p.action !== "-" && <span>Ação: {p.action}</span>}
                      {p.range !== "-" && <span>Alcance: {p.range}</span>}
                      {p.duration !== "-" && (
                        <span>{p.duration.startsWith("Crítico") ? p.duration : `Duração: ${p.duration}`}</span>
                      )}
                      {p.extras && <span style={{ color: "var(--accent)" }}>Extras: {p.extras}</span>}
                      {p.flaws && <span style={{ color: "#f87171" }}>Falhas: {p.flaws}</span>}
                    </div>
                    {p.description && <div style={{ fontSize: 12, marginTop: 4 }}>{p.description}</div>}
                  </div>
                ))}
              </div>
            )}

            {currentTab.fields && (() => {
              const shortCount = currentTab.fields.filter((x) => !x.multiline).length;
              return (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
                {currentTab.fields.map((f, idx) => (
                  <div key={f.key} className="card" style={f.multiline || (shortCount % 2 === 1 && idx === shortCount - 1) ? { gridColumn: "1 / -1" } : undefined}>
                    <div className="section-label">{f.label}</div>
                    {f.multiline ? (
                      <textarea
                        rows={3}
                        style={{ width: "100%" }}
                        disabled={locked}
                        value={fields[f.key] ?? ""}
                        onChange={(e) => setField(f.key, e.target.value)}
                      />
                    ) : (
                      <input
                        style={{ width: "100%" }}
                        disabled={locked}
                        value={fields[f.key] ?? ""}
                        onChange={(e) => setField(f.key, e.target.value)}
                      />
                    )}
                  </div>
                ))}
              </div>
              );
            })()}
          </div>
        )}

        {activeTab === "notes" && (
          <textarea
            rows={7}
            style={{ width: "100%" }}
            disabled={locked}
            value={draft.data.notes ?? ""}
            onChange={(e) =>
              setDraft((d) => ({ ...d, data: { ...d.data, notes: e.target.value } }))
            }
          />
        )}

        {activeTab === "json" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <textarea
              rows={14}
              style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 12 }}
              disabled={locked}
              value={jsonText}
              onChange={(e) => {
                setJsonText(e.target.value);
                setJsonError(null);
              }}
            />
            {jsonError && <div style={{ color: "#f87171", fontSize: 12 }}>{jsonError}</div>}
            <div className="row-between">
              <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                {locked ? "Desbloqueie a ficha para editar o JSON." : "Edite livremente attributes, resources, powers, fields ou notes em JSON."}
              </span>
              {!locked && (
                <button
                  onClick={() => {
                    try {
                      const parsed = JSON.parse(jsonText);
                      setDraft((d) => ({ ...d, data: parsed }));
                      setJsonError(null);
                    } catch {
                      setJsonError("JSON inválido. Verifique vírgulas e aspas.");
                    }
                  }}
                >
                  Aplicar JSON
                </button>
              )}
            </div>
          </div>
        )}
        </div>
      </div>

      {pendingRoll && (() => {
        const lower = pendingRoll.formula.trim().toLowerCase();
        const isCoc = lower.startsWith("coc");
        const isDh = lower.startsWith("dh");
        const isMmRes = lower.startsWith("mmres");
        const isBh = lower.startsWith("bh");
        return (
          <div className="modal-backdrop" style={{ zIndex: 60 }} onClick={() => setPendingRoll(null)}>
            <form
              role="dialog"
              aria-modal="true"
              aria-label={`Rolagem: ${pendingRoll.label}`}
              className="modal"
              style={{ width: 380, maxWidth: "92vw", gap: 12 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                confirmPendingRoll();
              }}
            >
              <div className="row-between">
                <strong style={{ fontSize: 15 }}>Rolagem: {pendingRoll.label}</strong>
                <button type="button" onClick={() => setPendingRoll(null)}>Cancelar</button>
              </div>

              {!pendingRoll.isDamage && !isCoc && !isMmRes && (
                <div>
                  <div className="section-label">Condição</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                    {(["normal", "adv", "dis"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={pendingRoll.mode === m ? "primary" : ""}
                        onClick={() => setPendingRoll((p) => (p ? { ...p, mode: m } : p))}
                      >
                        {m === "normal" ? "Normal" : m === "adv" ? "Vantagem" : "Desvantagem"}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid-2">
                <div>
                  <div className="section-label">
                    {isCoc ? "Dados Bônus/Penalidade (-2 a +2)" : "Modificador (nº ou dado)"}
                  </div>
                  {isCoc ? (
                    <input
                      type="number"
                      autoFocus
                      min={-2}
                      max={2}
                      style={{ width: "100%" }}
                      value={Number(pendingRoll.mod) || 0}
                      onChange={(e) =>
                        setPendingRoll((p) => (p ? { ...p, mod: e.target.value } : p))
                      }
                    />
                  ) : (
                    <input
                      type="text"
                      autoFocus
                      placeholder="0, +2 ou +1d4"
                      style={{ width: "100%" }}
                      value={pendingRoll.mod}
                      onChange={(e) =>
                        setPendingRoll((p) => (p ? { ...p, mod: e.target.value } : p))
                      }
                    />
                  )}
                </div>

                {!pendingRoll.isDamage && !isCoc && !isDh && (
                  <div>
                    <div className="section-label">{isBh ? "GD (Grau de Dificuldade)" : "CD (Dificuldade)"}</div>
                    <input
                      type="number"
                      placeholder={isBh ? "I=6, II=8, III=13, IV=17, V=19" : "Opcional (ex: 8)"}
                      style={{ width: "100%" }}
                      value={pendingRoll.dc}
                      onChange={(e) =>
                        setPendingRoll((p) => (p ? { ...p, dc: e.target.value } : p))
                      }
                    />
                  </div>
                )}
              </div>

              {!readOnly && ((pendingRoll.paCost ?? 0) > 0 || (pendingRoll.scCost ?? 0) > 0) && (() => {
                const paCost = pendingRoll.paCost ?? 0;
                const scCost = pendingRoll.scCost ?? 0;
                const nextSc = (resources.sc ?? 0) - scCost;
                const scMax = resources.sc_max ?? 0;
                const scWarn = scCost > 0 && scMax > 0
                  ? nextSc <= 0
                    ? "Atenção: gastará toda a SC (Loucura!)."
                    : nextSc <= Math.floor(scMax / 2)
                      ? "Atenção: SC cairá para <= 50% (Perturbação)."
                      : null
                  : null;
                return (
                  <div className="card" style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={Boolean(pendingRoll.deductCosts)}
                        onChange={(e) => setPendingRoll((p) => (p ? { ...p, deductCosts: e.target.checked } : p))}
                      />
                      <span>
                        Descontar {[paCost > 0 ? `${paCost} PA` : "", scCost > 0 ? `${scCost} SC` : ""].filter(Boolean).join(" e ")} automaticamente
                      </span>
                    </label>
                    {pendingRoll.deductCosts && scWarn && (
                      <div style={{ fontSize: 11, color: "#f59e0b" }}>{scWarn}</div>
                    )}
                  </div>
                );
              })()}

              <div>
                <div className="section-label">Visibilidade</div>
                <select
                  style={{ width: "100%" }}
                  value={pendingRoll.vis}
                  onChange={(e) =>
                    setPendingRoll((p) => (p ? { ...p, vis: e.target.value as "public" | "gm" } : p))
                  }
                >
                  <option value="public">Rolagem Pública</option>
                  <option value="gm">{isGm ? "Privada (GM)" : "Cega pro Mestre"}</option>
                </select>
              </div>

              <div className="row-between" style={{ marginTop: 4 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Pressione Enter para rolar direto
                </span>
                <button type="submit" className="primary">
                  <IconDice size={13} />
                  <span>Rolar</span>
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </>
  );
}

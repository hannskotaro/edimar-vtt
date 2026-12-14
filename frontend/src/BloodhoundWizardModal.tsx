import { useEffect, useMemo, useState } from "react";
import { CompendiumItem, Entity, PowerItem } from "./types";

interface Props {
  compendium: CompendiumItem[];
  onClose: () => void;
  onCreate: (entity: Partial<Entity>) => Promise<void>;
}

const ATTRS = ["FOR", "AGI", "VIG", "INT", "SAN"] as const;
const SKILL_GROUPS: { attr: (typeof ATTRS)[number]; skills: string[] }[] = [
  { attr: "FOR", skills: ["Atletismo", "Combate", "Intimidação", "Presença", "Tenacidade"] },
  { attr: "AGI", skills: ["Acrobacia", "Furtividade", "Pontaria", "Reflexos", "Prestidigitação*"] },
  { attr: "VIG", skills: ["Fortitude", "Sobrevivência*", "Resistência Oculta", "Postura*", "Impulso"] },
  { attr: "INT", skills: ["Ciência*", "Diplomacia", "Percepção", "Medicina*", "História"] },
  { attr: "SAN", skills: ["Runomância*", "Religião", "Vontade", "Instinto", "Investigação"] },
];
const ALL_SKILLS = SKILL_GROUPS.flatMap((g) => g.skills);

const modOf = (v: number) => (v <= 0 ? -1 : Math.floor(v / 2));

const SIMPLE_RANGED = new Set(["Estilingue", "Machadinha", "Arco Curto", "Besta de Mão"]);
const CLASS_EQUIP: Record<
  string,
  { wealthDice: number; armorTypes: string[]; allowWeapon: (w: CompendiumItem) => boolean; label: string }
> = {
  "bh-cl-academico": {
    wealthDice: 4,
    armorTypes: ["leve"],
    allowWeapon: (w) =>
      w.summary.startsWith("Simples") || w.summary.startsWith("Duplo") || SIMPLE_RANGED.has(w.name),
    label: "Armaduras Leves · Armas Corpo a Corpo Simples/Duplas ou Distância Simples",
  },
  "bh-cl-inventor": {
    wealthDice: 6,
    armorTypes: ["leve", "media"],
    allowWeapon: (w) => !w.summary.startsWith("Pesado"),
    label: "Armaduras Leves/Médias · Armas Simples/Duplas ou à Distância",
  },
  "bh-cl-cacador": {
    wealthDice: 3,
    armorTypes: ["leve"],
    allowWeapon: (w) =>
      w.summary.startsWith("Simples") ||
      w.summary.startsWith("Distância") ||
      w.summary.startsWith("Arremesso") ||
      w.summary.startsWith("Fogo"),
    label: "Armaduras Leves · Corpo a Corpo Simples e todas à Distância",
  },
  "bh-cl-guardiao": {
    wealthDice: 4,
    armorTypes: ["leve", "media", "pesada", "escudo"],
    allowWeapon: (w) =>
      w.summary.startsWith("Simples") ||
      w.summary.startsWith("Duplo") ||
      w.summary.startsWith("Pesado") ||
      SIMPLE_RANGED.has(w.name),
    label: "Todas as Armaduras e Escudos · Todas Corpo a Corpo e Distância Simples",
  },
};

export function BloodhoundWizardModal({ compendium, onClose, onCreate }: Props) {
  const speciesList = useMemo(
    () => compendium.filter((c) => c.system_id === "bloodhound" && c.category === "especie"),
    [compendium]
  );
  const classList = useMemo(
    () => compendium.filter((c) => c.system_id === "bloodhound" && c.category === "classe"),
    [compendium]
  );
  const weaponList = useMemo(
    () => compendium.filter((c) => c.system_id === "bloodhound" && c.category === "arma"),
    [compendium]
  );
  const armorList = useMemo(
    () => compendium.filter((c) => c.system_id === "bloodhound" && c.category === "armadura"),
    [compendium]
  );

  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [origin, setOrigin] = useState("");
  const [speciesId, setSpeciesId] = useState(speciesList[0]?.id ?? "");
  const [classId, setClassId] = useState(classList[0]?.id ?? "");
  const [zeroAttr, setZeroAttr] = useState<string>("");
  const [baseAttrs, setBaseAttrs] = useState<Record<string, number>>({
    FOR: 1, AGI: 1, VIG: 1, INT: 1, SAN: 1,
  });
  const [stBase, setStBase] = useState<"VIG" | "INT">("VIG");
  const [spSkills, setSpSkills] = useState<string[]>([]);
  const [clSkills, setClSkills] = useState<string[]>([]);
  const [freeSkills, setFreeSkills] = useState<Record<string, number>>({});
  const [kitName, setKitName] = useState("");
  const [weaponId, setWeaponId] = useState("");
  const [armorId, setArmorId] = useState("");
  const [showAllEquip, setShowAllEquip] = useState(false);
  const [wealthTd, setWealthTd] = useState<number>(140);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const freeSkillPtsUsed = Object.values(freeSkills).reduce((a, b) => a + b, 0);
  const isDirty = Boolean(name.trim() || origin.trim() || spSkills.length || clSkills.length || freeSkillPtsUsed > 0);
  const requestClose = () => {
    if (isDirty) setConfirmClose(true);
    else onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmClose) {
        setConfirmClose(false);
        return;
      }
      if (isDirty) setConfirmClose(true);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmClose, isDirty, onClose]);

  const species = speciesList.find((s) => s.id === speciesId) ?? speciesList[0];
  const cls = classList.find((c) => c.id === classId) ?? classList[0];
  const classRule = CLASS_EQUIP[cls?.id ?? ""] ?? CLASS_EQUIP["bh-cl-cacador"];
  const spBonus: Record<string, number> = species?.data?.attr_bonus ?? {};

  const filteredWeapons = useMemo(
    () => (showAllEquip ? weaponList : weaponList.filter(classRule.allowWeapon)),
    [weaponList, showAllEquip, classRule]
  );
  const filteredArmors = useMemo(
    () => (showAllEquip ? armorList : armorList.filter((a) => classRule.armorTypes.includes(a.data?.mp_type ?? "leve"))),
    [armorList, showAllEquip, classRule]
  );

  const handleZeroAttrChange = (nextZero: string) => {
    setZeroAttr(nextZero);
    setBaseAttrs((prev) => {
      const next = { ...prev };
      for (const k of ATTRS) {
        if (k === nextZero) next[k] = 0;
        else if ((next[k] ?? 0) < 1) next[k] = 1;
      }
      const limit = nextZero ? 7 : 6;
      let sum = ATTRS.reduce((acc, k) => acc + (k === nextZero ? 0 : next[k]), 0);
      while (sum > limit) {
        const hi = ATTRS.find((k) => k !== nextZero && next[k] > 1);
        if (!hi) break;
        next[hi] -= 1;
        sum -= 1;
      }
      return next;
    });
  };

  const rollWealth = (diceCount: number) => {
    let sum = 0;
    for (let i = 0; i < diceCount; i++) sum += 1 + Math.floor(Math.random() * 6);
    setWealthTd(sum * 10);
  };

  const maxAttrPts = zeroAttr ? 7 : 6;
  const usedAttrPts = ATTRS.reduce((acc, k) => acc + (zeroAttr === k ? 0 : (baseAttrs[k] ?? 0)), 0);
  const finalAttrs = useMemo(() => {
    const out: Record<string, number> = {};
    for (const k of ATTRS) {
      const base = zeroAttr === k ? 0 : (baseAttrs[k] ?? 0);
      out[k] = base + (spBonus[k] ?? 0);
    }
    return out;
  }, [baseAttrs, zeroAttr, spBonus]);

  const totalSkillPts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const sk of ALL_SKILLS) out[sk] = freeSkills[sk] ?? 0;
    for (const sk of spSkills) out[sk] = (out[sk] ?? 0) + 2;
    for (const sk of clSkills) out[sk] = (out[sk] ?? 0) + 2;
    return out;
  }, [spSkills, clSkills, freeSkills]);

  const armorItem = armorList.find((a) => a.id === armorId);
  const weaponItem = weaponList.find((w) => w.id === weaponId);
  const equipCostTd = (weaponItem?.data?.power?.cost ?? 0) + (armorItem?.data?.power?.cost ?? 0);
  const remainingTd = wealthTd - equipCostTd;

  const rnAttr: string = species?.data?.rn_attr ?? "FOR";
  const rnVal = finalAttrs[rnAttr] ?? 0;
  const aaTotal = rnVal + (armorItem?.data?.aa_bonus ?? 0);
  const mpType = armorItem?.data?.mp_type ?? "leve";
  const mpTotal =
    mpType === "pesada"
      ? 5 + modOf(finalAttrs.VIG)
      : mpType === "media"
        ? 7 + modOf(finalAttrs.AGI) * 2
        : 9 + modOf(finalAttrs.AGI) * 2;
  const paTotal = 10 + Math.floor(finalAttrs.AGI / 2) + Math.floor(finalAttrs.SAN / 2);
  const hpTotal = Math.max(
    1,
    finalAttrs.VIG * (cls?.data?.hp_vig_mult ?? 2) +
      modOf(finalAttrs.FOR) * (cls?.data?.hp_for_mod_mult ?? 0) +
      (species?.data?.dv_base ?? 6)
  );
  const stTotal = 1 + (finalAttrs.SAN + finalAttrs[stBase]) * 3;
  const trValKey: string = cls?.data?.tr_val ?? "INT";
  const trModKey: string = cls?.data?.tr_mod ?? "SAN";
  const trTotal = 6 + (finalAttrs[trValKey] ?? 0) + modOf(finalAttrs[trModKey] ?? 0);

  const togglePick = (list: string[], setList: (v: string[]) => void, sk: string, max: number) => {
    if (list.includes(sk)) setList(list.filter((x) => x !== sk));
    else if (list.length < max) setList([...list, sk]);
  };

  const handleCreate = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    const powers: PowerItem[] = [];
    if (weaponItem?.data?.power) {
      powers.push({ ...weaponItem.data.power, id: `bh-w-${Date.now()}` });
    }
    if (armorItem?.data?.power) {
      powers.push({ ...armorItem.data.power, id: `bh-a-${Date.now() + 1}` });
    }
    const chosenKit = kitName || (cls?.data?.kits?.[0] ?? "");
    if (chosenKit) {
      const kitItem = compendium.find((c) => c.system_id === "bloodhound" && c.category === "kit" && c.name === chosenKit);
      powers.push(
        kitItem?.data?.power
          ? { ...kitItem.data.power, id: `bh-k-${Date.now() + 2}` }
          : {
              id: `bh-k-${Date.now() + 2}`,
              name: chosenKit,
              category: "Kit / Consumível",
              active: true,
              rank: 1,
              cost: 0,
              action: "-",
              range: "-",
              duration: "-",
              extras: "",
              flaws: "",
              formula: "",
              description: "Kit inicial de classe.",
            }
      );
    }

    const usedSpaces = powers.reduce((acc, p) => {
      const m = `${p.extras ?? ""} ${p.flaws ?? ""} ${p.description ?? ""}`.match(/(?:^|[^+\d])(\d+(?:[.,]\d+)?)\s*esp(?:aços?)?/i);
      return acc + (m ? parseFloat(m[1].replace(",", ".")) : 0);
    }, 0);

    const attributes: Record<string, number> = {
      ...finalAttrs,
      MP: mpTotal,
      AA: aaTotal,
      TR: trTotal,
      RN: rnVal,
      Nível: 1,
      EXP: 0,
      "Deslocamento (m)": 3,
      ...totalSkillPts,
    };

    try {
      await onCreate({
        system_id: "bloodhound",
        name: name.trim(),
        role: "pc",
        data: {
          attributes,
          resources: {
            hp: hpTotal, hp_max: hpTotal,
            sc: stTotal, sc_max: stTotal,
            st: stTotal, st_max: stTotal,
            pa: paTotal, pa_max: paTotal,
            pi: 1, pi_max: 1,
          },
          toggles: {},
          fields: {
            especie_rn: `${species?.name ?? "Espécie"} (RN = ${rnAttr} ${rnVal}) · ${species?.data?.dv_label ?? ""}`,
            classe_prof_spec: `${cls?.name ?? "Classe"} (Nv. 1)`,
            origem_idiomas: `${origin.trim() || "Sobrevivente"} · ${species?.data?.idiomas ?? "Comum"}`,
            dv_info: species?.data?.dv_label ?? "",
            armadura_mp_rule: armorItem ? `${armorItem.name} (+${armorItem.data?.aa_bonus ?? 0} AA)` : "Sem armadura",
            carga_mochila: `${Number(usedSpaces.toFixed(1))} / ${finalAttrs.FOR + finalAttrs.VIG} espaços (FOR + VIG)`,
            cunhagem: `${Math.max(0, remainingTd)} Td · 0 Tp · 0 Tc · 0 Tk`,
            tracos_habilidades: `${species?.data?.trait ?? ""}\n${cls?.data?.ability ?? ""}`.trim(),
            cicatrizes_anotacoes: "",
          },
          powers,
          notes: `Criado pelo Wizard Bloodhound · ST baseada em SAN + ${stBase}.`,
        },
      });
      onClose();
    } catch {
      // erro exibido pelo toast em App.tsx
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={requestClose}>
      <div role="dialog" aria-modal="true" aria-label="Criador de Ficha Bloodhound RPG" className="modal sheet-modal" style={{ width: 680, maxWidth: "95vw" }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <div>
            <strong style={{ fontSize: 16 }}>Criador de Ficha · Bloodhound RPG</strong>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Passo {step} de 4</div>
          </div>
          <button onClick={requestClose}>Fechar</button>
        </div>

        {confirmClose && (
          <div className="row-between" style={{ background: "#7f1d1d", border: "1px solid #f87171", color: "#fee2e2", padding: "6px 10px", borderRadius: 6, fontSize: 12 }}>
            <span>Descartar a criação deste personagem?</span>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="btn-danger-solid" onClick={onClose}>Confirmar</button>
              <button type="button" onClick={() => setConfirmClose(false)}>Cancelar</button>
            </div>
          </div>
        )}

        <div className="sheet-tabs">
          {[
            [1, "1. Identidade & Espécie"],
            [2, "2. Atributos"],
            [3, "3. Classe & Perícias"],
            [4, "4. Equipamento & Resumo"],
          ].map(([n, label]) => {
            const num = Number(n);
            const tabDisabled =
              (num > 1 && !name.trim()) ||
              (num > 2 && usedAttrPts !== maxAttrPts) ||
              (num > 3 && (spSkills.length < 3 || clSkills.length < 3 || freeSkillPtsUsed < 22));
            return (
              <button
                key={n}
                className={`sheet-tab-btn ${step === n ? "active" : ""}`}
                disabled={tabDisabled}
                onClick={() => setStep(num)}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="sheet-modal-body">
        {step === 1 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="grid-2">
              <div>
                <div className="section-label">Nome do Personagem *</div>
                <input
                  autoFocus
                  style={{ width: "100%" }}
                  placeholder="Ex: Vesper"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div>
                <div className="section-label">Origem / Conceito</div>
                <input
                  style={{ width: "100%" }}
                  placeholder="Ex: Caçador da Capela Submersa"
                  value={origin}
                  onChange={(e) => setOrigin(e.target.value)}
                />
              </div>
            </div>
            <div className="section-label">Espécie</div>
            <div className="grid-2">
              {speciesList.map((sp) => (
                <button
                  key={sp.id}
                  className={species?.id === sp.id ? "primary" : ""}
                  style={{ flexDirection: "column", alignItems: "flex-start", textAlign: "left", padding: 10 }}
                  onClick={() => {
                    setSpeciesId(sp.id);
                    setSpSkills([]);
                  }}
                >
                  <strong>{sp.name}</strong>
                  <span style={{ fontSize: 11, opacity: 0.85 }}>{sp.summary}</span>
                </button>
              ))}
            </div>
            {species && (
              <div className="card" style={{ fontSize: 12 }}>
                <strong>Traço Nv. 1:</strong> {species.data?.trait} · <strong>Idiomas:</strong> {species.data?.idiomas}
              </div>
            )}
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Siglas: <strong>DV</strong> = Dado de Vida · <strong>RN</strong> = Resistência Natural (soma na Armadura Ativa).
            </div>
            {!name.trim() && (
              <div style={{ fontSize: 11.5, color: "#f59e0b" }}>
                Preencha o <strong>Nome do Personagem</strong> para avançar.
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="row-between" style={{ fontSize: 12, flexWrap: "wrap", gap: 6 }}>
              <span>
                Pontos distribuídos:{" "}
                <strong style={{ color: usedAttrPts === maxAttrPts ? "var(--accent)" : "#f59e0b" }}>
                  {usedAttrPts} / {maxAttrPts}
                </strong>{" "}
                (mín. 1, máx. 3 antes da espécie)
              </span>
              <select
                value={zeroAttr}
                onChange={(e) => handleZeroAttrChange(e.target.value)}
                title="Zerar 1 atributo dá +1 ponto extra, mas rolagens ligadas a ele usam 1d6"
              >
                <option value="">Sem atributo zerado (6 pts)</option>
                {ATTRS.map((k) => (
                  <option key={k} value={k}>Zerar {k} (+1 pt → 7 pts)</option>
                ))}
              </select>
            </div>
            <div className="card row-between" style={{ fontSize: 11.5, color: "var(--text-muted)", gap: 8 }}>
              <div>
                <strong>Regra:</strong> cada atributo começa no mínimo em <strong>1</strong> (máx. <strong>3</strong>).
                Ao escolher <strong>Zerar</strong> um atributo, ele fica em Base <strong>0</strong> (<code>Mod -1</code>)
                e libera <strong>+1 ponto extra</strong> (7 pts), porém todas as rolagens desse atributo perdem 1 dado (<strong>1d6</strong> em vez de 2d6).
              </div>
              <button
                type="button"
                style={{ flexShrink: 0 }}
                onClick={() => {
                  setZeroAttr("");
                  setBaseAttrs({ FOR: 1, AGI: 1, VIG: 1, INT: 1, SAN: 1 });
                }}
              >
                Resetar
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {ATTRS.map((k) => {
                const isZero = zeroAttr === k;
                const base = isZero ? 0 : (baseAttrs[k] ?? 1);
                const bonus = spBonus[k] ?? 0;
                const tot = finalAttrs[k];
                return (
                  <div key={k} className="card row-between">
                    <div>
                      <strong>{k}</strong>
                      <span style={{ fontSize: 11.5, color: "var(--text-muted)", marginLeft: 8 }}>
                        Base {base}{bonus ? ` + ${bonus} (${species?.name})` : ""} ={" "}
                        <strong style={{ color: "var(--accent)" }}>{tot}</strong> (Mod{" "}
                        {modOf(tot) >= 0 ? `+${modOf(tot)}` : modOf(tot)})
                        {isZero && <span style={{ color: "#f59e0b", marginLeft: 6 }}>· Zerado (1d6)</span>}
                      </span>
                    </div>
                    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                      <button
                        aria-label={`Diminuir ${k}`}
                        disabled={isZero || base <= 1}
                        onClick={() => setBaseAttrs((a) => ({ ...a, [k]: Math.max(1, base - 1) }))}
                      >
                        -
                      </button>
                      <span style={{ width: 22, textAlign: "center", fontFamily: "var(--mono)" }}>{base}</span>
                      <button
                        aria-label={`Aumentar ${k}`}
                        disabled={isZero || base >= 3 || usedAttrPts >= maxAttrPts}
                        onClick={() => setBaseAttrs((a) => ({ ...a, [k]: Math.min(3, base + 1) }))}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {step === 3 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {classList.map((c) => (
                <button
                  key={c.id}
                  className={cls?.id === c.id ? "primary" : ""}
                  style={{ flexDirection: "column", alignItems: "flex-start", textAlign: "left", padding: 10 }}
                  onClick={() => {
                    setClassId(c.id);
                    setClSkills([]);
                    setKitName(c.data?.kits?.[0] ?? "");
                    setWeaponId("");
                    setArmorId("");
                    const rule = CLASS_EQUIP[c.id];
                    if (rule) setWealthTd(Math.round(rule.wealthDice * 3.5) * 10);
                  }}
                >
                  <strong>{c.name}</strong>
                  <span style={{ fontSize: 11, opacity: 0.85 }}>{c.summary}</span>
                </button>
              ))}
            </div>

            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Siglas: <strong>PV</strong> = Pontos de Vida · <strong>DV</strong> = Dado de Vida da Espécie ·{" "}
              <strong>TR</strong> = Teste de Resistência · <strong>SI</strong> = Surto de Informação.
            </div>

            <div className="row-between" style={{ fontSize: 12, flexWrap: "wrap", gap: 6 }}>
              <div>
                <span>Base de Sanidade Total (<strong>ST</strong>):</span>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Fórmula: <code>1 + (SAN + VIG ou INT) × 3</code>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {(["VIG", "INT"] as const).map((b) => (
                  <button
                    key={b}
                    className={stBase === b ? "primary" : ""}
                    onClick={() => setStBase(b)}
                  >
                    SAN + {b} ({1 + (finalAttrs.SAN + finalAttrs[b]) * 3})
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div className="card">
                <div className="section-label">Espécie: {species?.name ?? "Espécie"} ({spSkills.length}/3 · +2)</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {(species?.data?.skills ?? []).map((sk: string) => (
                    <button
                      key={sk}
                      className={`chip-toggle ${spSkills.includes(sk) ? "active" : ""}`}
                      onClick={() => togglePick(spSkills, setSpSkills, sk, 3)}
                    >
                      {sk}
                    </button>
                  ))}
                </div>
              </div>
              <div className="card">
                <div className="section-label">Classe: {cls?.name ?? "Classe"} ({clSkills.length}/3 · +2)</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {(cls?.data?.skills ?? []).map((sk: string) => (
                    <button
                      key={sk}
                      className={`chip-toggle ${clSkills.includes(sk) ? "active" : ""}`}
                      onClick={() => togglePick(clSkills, setClSkills, sk, 3)}
                    >
                      {sk}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <div className="row-between" style={{ marginBottom: 4, flexWrap: "wrap", gap: 6 }}>
                <span className="section-label" style={{ margin: 0 }}>
                  Pontos Livres de Perícia: {freeSkillPtsUsed} / 22 (* exige mín. 4 pts)
                </span>
                <span style={{ fontSize: 11, fontFamily: "var(--mono)", color: "var(--text-muted)" }}>
                  {ATTRS.map((k) => `${k} ${modOf(finalAttrs[k]) >= 0 ? `+${modOf(finalAttrs[k])}` : modOf(finalAttrs[k])}`).join(" · ")}
                </span>
              </div>
              {ALL_SKILLS.some((sk) => sk.endsWith("*") && (totalSkillPts[sk] ?? 0) > 0 && (totalSkillPts[sk] ?? 0) < 4) && (
                <div style={{ marginBottom: 6, fontSize: 11.5, color: "#f59e0b" }}>
                  Atenção: perícias marcadas com <strong>*</strong> exigem no mínimo <strong>4 pontos</strong> investidos para poderem ser usadas.
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {SKILL_GROUPS.map((grp) => (
                  <div key={grp.attr}>
                    <div className="section-label" style={{ marginBottom: 4 }}>
                      {grp.attr} (Mod {modOf(finalAttrs[grp.attr]) >= 0 ? `+${modOf(finalAttrs[grp.attr])}` : modOf(finalAttrs[grp.attr])})
                    </div>
                    <div className="grid-2">
                      {grp.skills.map((sk) => {
                        const tot = totalSkillPts[sk] ?? 0;
                        const starWarn = sk.endsWith("*") && tot > 0 && tot < 4;
                        return (
                          <div key={sk} className="card row-between" style={{ padding: "4px 8px", fontSize: 12 }}>
                            <span style={{ color: starWarn ? "#f59e0b" : undefined }}>{sk}</span>
                            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                              <button
                                aria-label={`Diminuir ${sk}`}
                                style={{ padding: "1px 6px" }}
                                disabled={(freeSkills[sk] ?? 0) <= 0}
                                onClick={() =>
                                  setFreeSkills((f) => ({ ...f, [sk]: Math.max(0, (f[sk] ?? 0) - 1) }))
                                }
                              >
                                -
                              </button>
                              <span style={{ width: 18, textAlign: "center", fontFamily: "var(--mono)" }}>{tot}</span>
                              <button
                                aria-label={`Aumentar ${sk}`}
                                style={{ padding: "1px 6px" }}
                                disabled={freeSkillPtsUsed >= 22}
                                onClick={() => setFreeSkills((f) => ({ ...f, [sk]: (f[sk] ?? 0) + 1 }))}
                              >
                                +
                              </button>
                              <button
                                aria-label={`Adicionar 4 em ${sk}`}
                                style={{ padding: "1px 5px", fontSize: 10.5 }}
                                title="Adicionar 4 pontos de uma vez"
                                disabled={freeSkillPtsUsed + 4 > 22}
                                onClick={() => setFreeSkills((f) => ({ ...f, [sk]: (f[sk] ?? 0) + 4 }))}
                              >
                                +4
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {step === 4 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="row-between" style={{ flexWrap: "wrap", gap: 6 }}>
                <div style={{ fontSize: 12 }}>
                  <strong>Riqueza Inicial ({cls?.name}):</strong> {classRule.wealthDice}d6 × 10 Td
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    type="number"
                    style={{ width: 76, padding: "4px 6px" }}
                    value={wealthTd}
                    onChange={(e) => setWealthTd(Math.max(0, Number(e.target.value) || 0))}
                  />
                  <span style={{ fontSize: 12 }}>Td</span>
                  <button type="button" onClick={() => rollWealth(classRule.wealthDice)}>
                    Rolar {classRule.wealthDice}d6×10
                  </button>
                </div>
              </div>
              <div className="row-between" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                <span>Proficiência: {classRule.label}</span>
                <span style={{ color: remainingTd < 0 ? "#f87171" : "var(--accent)", fontFamily: "var(--mono)" }}>
                  Gasto: {equipCostTd} Td · Saldo: {remainingTd} Td
                </span>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                Dica: role sua riqueza inicial acima; começar <strong>Sem armadura</strong> é válido no Nv. 1 para priorizar arma e kits.
              </div>
              {remainingTd < 0 && (
                <div style={{ fontSize: 11.5, color: "#f87171" }}>
                  Equipamento excede a riqueza inicial em {Math.abs(remainingTd)} Td (você ainda pode ajustar ou negociar com o Mestre).
                </div>
              )}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div>
                <div className="section-label">Arma Inicial</div>
                <select
                  style={{ width: "100%", height: 34 }}
                  value={weaponId}
                  onChange={(e) => setWeaponId(e.target.value)}
                >
                  <option value="">Nenhuma (Desarmado · 0 Td)</option>
                  {filteredWeapons.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.data?.power?.cost ?? 0} Td)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="section-label">Armadura / Escudo</div>
                <select
                  style={{ width: "100%", height: 34 }}
                  value={armorId}
                  onChange={(e) => setArmorId(e.target.value)}
                >
                  <option value="">Sem armadura (0 Td)</option>
                  {filteredArmors.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} (+{a.data?.aa_bonus ?? 0} AA · {a.data?.power?.cost ?? 0} Td)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--text-muted)", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={showAllEquip}
                onChange={(e) => setShowAllEquip(e.target.checked)}
              />
              Mostrar equipamentos fora da proficiência da classe
            </label>

            <div>
              <div className="section-label">Kit Inicial de Classe</div>
              <select
                style={{ width: "100%", height: 34 }}
                value={kitName || (cls?.data?.kits?.[0] ?? "")}
                onChange={(e) => setKitName(e.target.value)}
              >
                {(cls?.data?.kits ?? ["Kit Básico"]).map((k: string) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </div>

            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="section-label">Resumo Calculado da Ficha</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontFamily: "var(--mono)", fontSize: 12 }}>
                <span className="badge" title="Pontos de Vida">PV: {hpTotal}</span>
                <span className="badge" title="Sanidade de Contato / Sanidade Total">SC/ST: {stTotal}</span>
                <span className="badge" title="Pontos de Ação por turno">PA: {paTotal}</span>
                <span className="badge" title="Manejo de Postura (defesa contra ataques)">MP: {mpTotal}</span>
                <span className="badge" title="Armadura Ativa (redução de dano físico)">AA: {aaTotal}</span>
                <span className="badge" title="Teste de Resistência (dificuldade das suas habilidades)">TR: {trTotal}</span>
                <span className="badge" title="Resistência Natural da Espécie">RN ({rnAttr}): {rnVal}</span>
                <span className="badge" title="Capacidade de espaços na mochila (FOR + VIG)">Carga: {finalAttrs.FOR + finalAttrs.VIG}</span>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                PV: Vida · SC/ST: Sanidade · PA: Ações/turno · MP: Defesa · AA: Redução de Dano · TR: Resistência · RN: Res. Natural
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                {name.trim() || "Sem nome"} · {species?.name} · {cls?.name} (Nv. 1)
              </div>
              {ALL_SKILLS.some((sk) => sk.endsWith("*") && (totalSkillPts[sk] ?? 0) > 0 && (totalSkillPts[sk] ?? 0) < 4) && (
                <div style={{ marginTop: 6, fontSize: 11.5, color: "#f59e0b" }}>
                  Atenção: perícias marcadas com <strong>*</strong> exigem no mínimo <strong>4 pontos</strong> investidos para poderem ser usadas.
                </div>
              )}
            </div>
          </div>
        )}
        </div>

        {step === 2 && usedAttrPts !== maxAttrPts && (
          <div style={{ fontSize: 11.5, color: "#f59e0b" }}>
            Distribua todos os {maxAttrPts} pontos de atributo antes de avançar ({maxAttrPts - usedAttrPts} restante(s)).
          </div>
        )}
        {step === 3 && (spSkills.length < 3 || clSkills.length < 3 || freeSkillPtsUsed < 22) && (
          <div style={{ fontSize: 11.5, color: "#f59e0b" }}>
            Escolha 3 perícias de espécie, 3 de classe e distribua os 22 pontos livres para avançar.
          </div>
        )}

        <div className="row-between" style={{ marginTop: 4 }}>
          <button disabled={step === 1} onClick={() => setStep((s) => Math.max(1, s - 1))}>
            ← Voltar
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            {step < 4 ? (
              <button
                className="primary"
                disabled={
                  (step === 1 && !name.trim()) ||
                  (step === 2 && usedAttrPts !== maxAttrPts) ||
                  (step === 3 && (spSkills.length < 3 || clSkills.length < 3 || freeSkillPtsUsed < 22))
                }
                onClick={() => setStep((s) => Math.min(4, s + 1))}
              >
                Próximo →
              </button>
            ) : (
              <button className="primary" disabled={!name.trim() || saving} onClick={handleCreate}>
                {saving ? "Criando..." : "Criar Ficha"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// @ts-expect-error @3d-dice/dice-box ships without TypeScript declarations
import DiceBox from "@3d-dice/dice-box";

const POLYHEDRA = new Set([4, 6, 8, 10, 12, 20, 100]);

let boxPromise: Promise<any> | null = null;
let clearTimer: number | undefined;

async function getBox() {
  if (!boxPromise) {
    boxPromise = (async () => {
      const box = new DiceBox("#dice-box-overlay", {
        assetPath: "/assets/dice-box/",
        theme: "default",
        themeColor: "#5BC0BE",
        scale: 6,
        throwForce: 5,
        spinForce: 5,
      });
      await box.init();
      return box;
    })().catch((err) => {
      boxPromise = null;
      throw err;
    });
  }
  return boxPromise;
}

interface RollSpec {
  qty: number;
  sides: number;
  themeColor?: string;
}

function buildDiceSpecs(
  formula: string,
  modifier: number | string,
  attrs?: Record<string, number>
): { main: RollSpec[]; bonus: RollSpec[] } | null {
  const f = formula.trim();
  const low = f.toLowerCase();
  const main: RollSpec[] = [];

  if (low.startsWith("bh")) {
    const hasAdv = /\s+(?:adv|dis)\b/i.test(f);
    let hasZero = /\s+zero\b/i.test(f);
    const zm = f.match(/\{zero:([^}]+)\}/i);
    if (zm && attrs && (attrs[zm[1]] ?? 0) <= 0) hasZero = true;
    main.push({ qty: hasAdv ? 3 : hasZero ? 1 : 2, sides: 6 });
  } else if (/^(?:2d12)?dhr?/i.test(low)) {
    main.push({ qty: 1, sides: 12, themeColor: "#5BC0BE" });
    main.push({ qty: 1, sides: 12, themeColor: "#7c3aed" });
    if (/\s+(?:adv|dis)\b/i.test(f)) main.push({ qty: 1, sides: 6, themeColor: "#f59e0b" });
  } else if (low.startsWith("coc")) {
    const modNum = typeof modifier === "number" ? modifier : parseInt(String(modifier), 10) || 0;
    const count = 1 + Math.min(2, Math.abs(modNum));
    main.push({ qty: count, sides: 100 });
  } else if (low.startsWith("mmres")) {
    main.push({ qty: 1, sides: 20 });
  } else {
    const terms = Array.from(f.matchAll(/(\d*)d(\d+)/gi));
    if (!terms.length) return null;
    const advFlag = /\s+(?:adv|dis)\b/i.test(f);
    for (const m of terms) {
      const qty = advFlag && terms.length === 1 && !m[1] ? 2 : Number(m[1] || 1);
      const sides = Number(m[2]);
      if (!POLYHEDRA.has(sides) || qty > 20) return null;
      main.push({ qty, sides });
    }
  }

  const bonus: RollSpec[] = [];
  if (typeof modifier === "string" && /d/i.test(modifier)) {
    for (const m of modifier.matchAll(/(\d*)d(\d+)/gi)) {
      const qty = Number(m[1] || 1);
      const sides = Number(m[2]);
      if (!POLYHEDRA.has(sides) || qty > 20) return null;
      bonus.push({ qty, sides, themeColor: "#f59e0b" });
    }
  }

  return main.length ? { main, bonus } : null;
}

export async function roll3DForExpression(
  formula: string,
  modifier: number | string,
  attrs?: Record<string, number>
): Promise<{ forced_rolls: number[]; forced_bonus_rolls: number[] } | null> {
  const specs = buildDiceSpecs(formula, modifier, attrs);
  if (!specs) return null;

  try {
    const box = await getBox();
    window.clearTimeout(clearTimer);
    box.clear();

    const allSpecs = [...specs.main, ...specs.bonus];
    const mainCount = specs.main.reduce((a, s) => a + s.qty, 0);
    const results: Array<{ value?: number; rolls?: Array<{ value: number }> }> = await box.roll(allSpecs);
    const flat = results.flatMap((item) =>
      Array.isArray(item?.rolls)
        ? item.rolls.map((r) => r.value)
        : typeof item?.value === "number"
          ? [item.value]
          : []
    );

    clearTimer = window.setTimeout(() => {
      try {
        box.clear();
      } catch {
        // ignore cleanup error
      }
    }, 2200);

    if (flat.length < mainCount) return null;
    return {
      forced_rolls: flat.slice(0, mainCount),
      forced_bonus_rolls: flat.slice(mainCount),
    };
  } catch {
    return null;
  }
}

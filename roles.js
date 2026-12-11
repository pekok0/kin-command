// Roles from the database (Petr 2026-12-11, hub/specs/sprava-roli, migration 078): the command changes a role in the War
// Room and the page prices it right away from the game catalog (content items), exactly like build.py _enrich_gear prices
// squady.toml. test_build.py test_role_overlay_matches_build checks every role of today against build.py.
(() => {
  const SLOTS = ["slot1", "slot2", "slot3", "helmet", "armor", "vest", "backpack", "traversal", "sling"];  // build.py CLASS_SLOTS
  // Python round(): half to even (build.py _cost, kit weights)
  const roundEven = x => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1; };
  // Python round(x, 1) works on the exact stored value: 23.95 is 23.9499..., down; only an exact tie (2.25) goes to even
  const round1 = x => /^\d+\.\d50{19}$/.test(x.toFixed(21)) ? roundEven(x * 10) / 10 : Number(x.toFixed(1));
  const cost = (it, qty) => roundEven((it.price || 0) * qty / it.per);
  const weight = it => it.per === 1 ? it.weight || 0 : 0;
  const maxUnlocks = us => {  // build.py _max_unlocks: the highest level per track, highest first
    const best = new Map();
    for (const u of us) if (!best.has(u.track) || u.level > best.get(u.track).level) best.set(u.track, u);
    return [...best.values()].sort((a, b) => b.level - a.level);
  };

  function enrichGear(gear, items) {
    const kit = { min: 0, ideal: 0, weight_min: 0, weight_ideal: 0, partial: false, unlocks_min: [], unlocks_ideal: [] };
    for (const g of gear) {
      const base = "item" in g ? items[g.item] : null, ideal = items["ideal" in g ? g.ideal : g.item];
      if (("item" in g && !base) || !ideal || ("std" in g && !items[g.std])) throw new Error(`neznámý předmět v ${g.slot}`);
      g.price = base ? base.price : null;
      g.ideal_price = ideal.price;
      g.icon = base && base.icon ? base.icon : null;
      g.ideal_icon = ideal.icon || null;
      g.unlock = base ? base.unlock : null;
      g.ideal_unlock = ideal.unlock;
      g.stack = base ? base.stack ?? null : null;
      if ("std" in g) { const std = items[g.std]; g.std_price = std.price; g.std_unlock = std.unlock; g.std_icon = std.icon || null; }
      if (!("qty" in g)) g.qty = 1;
      if (g.qty === "?") { kit.partial = true; continue; }
      if (!("ideal_qty" in g)) g.ideal_qty = g.qty;
      const iq = g.ideal_qty;
      g.cost = base ? cost(base, g.qty) : null;
      g.ideal_cost = cost(ideal, iq);
      if (base) {
        kit.min += g.cost;
        kit.weight_min += weight(base) * g.qty;
        if (g.unlock) kit.unlocks_min.push(g.unlock);
      }
      kit.ideal += g.ideal_cost;
      kit.weight_ideal += weight(ideal) * iq;
      if (g.ideal_unlock && iq) kit.unlocks_ideal.push(g.ideal_unlock);
    }
    kit.weight_min = round1(kit.weight_min);
    kit.weight_ideal = round1(kit.weight_ideal);
    kit.unlocks_min = maxUnlocks(kit.unlocks_min);
    kit.unlocks_ideal = maxUnlocks(kit.unlocks_ideal);
    return kit;
  }

  // the raw role (squady.toml [[class]] without id and squad) -> the class object of the content (build.py enrich_classes)
  function enrichRole(id, grp, raw, items) {
    const copy = x => JSON.parse(JSON.stringify(x));
    const gear = [...SLOTS.filter(k => raw[k]).map(k => ({ slot: k, ...copy(raw[k]) })),
      ...(raw.storage || []).map(g => ({ slot: "storage", ...copy(g) }))].filter(g => "item" in g || "ideal" in g);
    const kit = enrichGear(gear, items);
    return { id, name: raw.name, job: raw.job, status: raw.status ?? null, squad: grp, screenshot: raw.screenshot ?? null,
      gear, quick: raw.quick || [], kit, ...(raw.mapy ? { mapy: true } : {}) };
  }

  globalThis.KIN_ROLES = { enrichRole, SLOTS };
})();

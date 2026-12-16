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

  const gearOf = (x, k) => (x ? x.gear : []).filter(g => g.slot === k);
  const gearKey = (x, k) => JSON.stringify(gearOf(x, k).map(g => ["item", "std", "ideal", "qty", "ideal_qty"].map(f => g[f] ?? null)));
  const sameGear = (a, b, k) => gearKey(a, k) === gearKey(b, k);

  // The ladders Vybava, the lobby and Logistika draw a role from (Dreams 2026-12-16: a weapon saved in Sprava roli never
  // showed, the page kept the built ladders). A slot left as it was built keeps its ladder from zebricky.toml; a slot the
  // command changed (the backpack's content as a whole) gets its steps from the role: minimum, standard, ideal. A thing
  // only in the minimum or only in the ideal, or in another count there, is a step with `kit`: app.js myKit shows it by the
  // weapon I carry. like = the built class whose ladders the role takes, known = item -> its built step.
  // ponytail: one kind of spare magazine per weapon (the first row that fits it)
  function roleLadders(c, like, items, known) {
    const base = like ? like.ladders || [] : [];
    const supply = n => { const it = items[n];  // build.py _supply
      return { item: n, unlock: it.unlock, price: it.price, per: it.per, capacity: it.capacity, grid: it.grid, stack: it.stack, icon: it.icon,
        kg: it.file === "ammunition" && it.weight == null ? 0 : it.per === 1 ? it.weight : null }; };
    const step = (n, qty, kit) => { const it = items[n], k = known[n] || {};
      return { ...supply(n), qty, cost: cost(it, qty), why: k.why, source: k.source, n: k.n, ...(kit ? { kit } : {}),
        ...Object.fromEntries(["mags", "ammo", "rockets"].filter(f => it[f]).map(f => [f, it[f].map(supply)])),
        ...(it.bag ? { bag: it.bag, slings: it.slings } : {}) }; };
    const cells = n => (items[n].bag || []).reduce((a, [w, h]) => a + w * h, 0);
    const steps = g => {
      const q = g.qty === "?" ? 1 : g.qty, iq = g.ideal_qty ?? q, min = g.item && q ? g.item : null, ideal = iq ? g.ideal || g.item : null;
      // an ideal bag smaller than the minimum one holds only the ideal kit (Combat Sniper: Ruck, then Assault)
      const byKit = !min || !ideal || (min === ideal ? q !== iq : cells(ideal) < cells(min));
      if (min === ideal && !byKit) return [step(min, q)];
      return [...(min ? [step(min, q, byKit && "min")] : []), ...(g.std && g.std !== min && g.std !== ideal ? [step(g.std, q)] : []),
        ...(ideal ? [step(ideal, iq, byKit && "ideal")] : [])];
    };
    const ownMain = base.some(l => l.klic && l.slot !== "slot1" && l.slot !== "armor");  // the Rocketeer's MAAWS (build.py hlavni)
    const ladder = (slot, group, st, of) => {
      const klic = slot === "armor" || (slot === "slot1" && !ownMain) || (slot !== "storage" && slot !== "slot1" && base.some(l => l.slot === slot && l.klic));
      return { slot, group, note: null, steps: st, klic, free: false, optional: false, ...(of ? { of } : {}),
        vaha: klic ? 8 : ["slot1", "slot2", "sling"].includes(slot) ? 4 : st.every(x => items[x.item].sub === "Medical") ? 1 : 2 };
    };
    const out = SLOTS.flatMap(k => sameGear(c, like, k) ? base.filter(l => l.slot === k)
      : gearOf(c, k).map(g => ladder(k, null, steps(k === "slot1" ? { ...g, qty: 1, ideal_qty: 1 } : g))));
    if (sameGear(c, like, "storage")) return out.concat(base.filter(l => l.slot === "storage"));
    // spare magazines go with the weapon they fit, rounds with its calibre
    const bag = gearOf(c, "storage").map(steps), used = new Set();
    const guns = ["slot1", "slot2", "sling"].map(k => [k, out.findIndex(l => l.slot === k)]).filter(([, i]) => i >= 0);
    const fits = (gun, st) => (gun.mags || []).some(m => m.item === st.item);
    for (const [, i] of guns) {
      const mine = bag.filter(b => b.some(st => out[i].steps.some(gun => fits(gun, st))));
      if (!mine.length) continue;
      mine.forEach(b => used.add(b));
      out[i] = { ...out[i], steps: out[i].steps.map(gun => { const st = mine.flat().find(x => fits(gun, x));
        return !gun.mags || !gun.mags.length ? gun : { ...gun, spare: st ? { item: st.item, qty: st.qty } : { qty: mine[0][0].qty } }; }) };
    }
    const takesRounds = (i, st) => out[i].steps.some(gun => (gun.ammo || []).some(a => items[a.item].sub === items[st.item].sub));
    for (const b of bag.filter(b => !used.has(b))) {
      const n = b[0].item, at = (guns.find(([, i]) => b.some(st => takesRounds(i, st))) || [])[0];
      out.push(at ? ladder("storage", at === "slot2" ? "Munice pistole" : "Munice", b, at)
        : ladder("storage", (known[n] || {}).group || (items[n].sub === "Medical" ? "Lékárna" : "Ostatní"), b));
    }
    return out;
  }

  globalThis.KIN_ROLES = { enrichRole, roleLadders, sameGear, SLOTS };
})();

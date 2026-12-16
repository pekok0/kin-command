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

  const gearOf = (x, k) => x.gear.filter(g => g.slot === k);
  // the same loadout is the same text: an ideal like the minimum, a standard like one of them and a count of 1 say nothing
  const rowKey = g => { const ideal = g.ideal ?? g.item, qty = g.qty ?? 1;
    return JSON.stringify([g.item, g.std === g.item || g.std === ideal ? null : g.std, ideal, qty, g.ideal_qty ?? qty]); };
  // a built ladder as a row of the editor. ponytail: three columns, a longer ladder (the Medic's, the Swarmer's backpack)
  // shows its first, middle and last step and keeps the others until somebody changes the row
  const asRow = lad => {
    const a = lad.steps[0], z = lad.steps.at(-1), n = st => lad.stacks && st.stack ? lad.stacks * st.stack : st.qty;
    return { item: a.item, ...(lad.steps.length > 2 ? { std: lad.steps[(lad.steps.length - 1) >> 1].item } : {}), ...(z !== a ? { ideal: z.item } : {}),
      ...(lad.slot === "storage" ? { qty: n(a) } : {}), ...(n(z) !== n(a) ? { ideal_qty: n(z) } : {}) };
  };

  // One truth for the editor and the page (Wampali 2026-12-15: "bere to predelane vybavy"): the roles came to the database
  // from squady.toml, but the page draws them from the ladders of zebricky.toml, and the two differ. What is still as it
  // came is read as the page draws it, so the command edits what it sees. like = the built class of the same id, mags =
  // the spare magazines the page gives it; seeded = nobody saved the role yet (after that a slot says what was typed).
  function asShown(raw, like, seeded, mags) {
    if (!like) return raw;
    const out = { ...raw }, lads = k => (like.ladders || []).filter(l => l.slot === k && l.steps.length), keys = gs => gs.map(rowKey).join();
    for (const k of SLOTS) {
      if (!seeded || keys(raw[k] ? [raw[k]] : []) !== keys(gearOf(like, k))) continue;
      const [l] = lads(k);
      if (l) out[k] = asRow(l); else delete out[k];
    }
    if (keys(raw.storage || []) === keys(gearOf(like, "storage"))) {
      out.storage = lads("storage").map(asRow);
      if (!out.mags && lads("slot1").length) out.mags = mags;
    }
    const carried = new Set([...SLOTS.map(k => out[k]).filter(Boolean), ...(out.storage || [])].flatMap(g => [g.item, g.ideal]));
    if (out.quick) out.quick = out.quick.filter(n => carried.has(n));  // the page shows only those, the database refuses others
    return out;
  }

  // The ladders Vybava, the lobby and Logistika draw a role from (Dreams 2026-12-16: a weapon saved in Sprava roli never
  // showed, the page kept the built ladders). A slot or a thing in the backpack left as the page draws it keeps its ladder
  // from zebricky.toml; what the command changed gets its steps from the role: minimum, standard, ideal. A thing only in the
  // minimum or only in the ideal, or in another count there, is a step with `kit`: app.js myKit shows it by the weapon I
  // carry. like = the built class of the same id (a new role has none), known = item -> its built step.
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
    const left = base.slice(), built = g => { const i = left.findIndex(l => l.slot === g.slot && l.steps.length && rowKey(asRow(l)) === rowKey(g));
      return i < 0 ? null : left.splice(i, 1)[0]; };
    const out = SLOTS.flatMap(k => { const gs = gearOf(c, k);
      return gs.length ? gs.map(g => built(g) || ladder(k, null, steps(k === "slot1" ? { ...g, qty: 1, ideal_qty: 1 } : g)))
        : base.filter(l => l.slot === k && l.free); });  // an empty weapon of a role the clan prescribes none
    // spare magazines go with the weapon they fit, rounds with its calibre
    const bag = gearOf(c, "storage").map(g => built(g) || steps(g)), used = new Set(bag.filter(b => !Array.isArray(b)));
    const guns = ["slot1", "slot2", "sling"].map(k => [k, out.findIndex(l => l.slot === k)]).filter(([, i]) => i >= 0);
    const fits = (gun, st) => (gun.mags || []).some(m => m.item === st.item);
    for (const [, i] of guns) {
      const mine = bag.filter(b => !used.has(b) && b.some(st => out[i].steps.some(gun => fits(gun, st))));
      if (!mine.length) continue;
      mine.forEach(b => used.add(b));
      out[i] = { ...out[i], steps: out[i].steps.map(gun => { const st = mine.flat().find(x => fits(gun, x));
        return !gun.mags || !gun.mags.length ? gun : { ...gun, spare: st ? { item: st.item, qty: st.qty } : { qty: mine[0][0].qty } }; }) };
    }
    const takesRounds = (i, st) => out[i].steps.some(gun => (gun.ammo || []).some(a => items[a.item].sub === items[st.item].sub));
    for (const b of bag) {
      if (!Array.isArray(b)) { out.push(b); continue; }
      if (used.has(b)) continue;
      const n = b[0].item, at = (guns.find(([, i]) => b.some(st => takesRounds(i, st))) || [])[0];
      out.push(at ? ladder("storage", at === "slot2" ? "Munice pistole" : "Munice", b, at)
        : ladder("storage", (known[n] || {}).group || (items[n].sub === "Medical" ? "Lékárna" : "Ostatní"), b));
    }
    // app.js turns the rounds of a ladder into my weapon's calibre, so two rows (5.45 for the AK74, 5.56 for the M4) would
    // show the same rounds twice: `only` = the weapons of the slot a row is for; a weapon without its own row takes the first
    const calibre = (gun, l) => (gun.ammo || []).some(a => l.steps.some(st => items[st.item].sub === items[a.item].sub));
    for (const [k, i] of guns) {
      const mine = out.filter(l => l.slot === "storage" && (l.of || (l.group === "Munice" ? "slot1" : null)) === k);
      if (mine.length < 2) continue;
      for (const l of mine) out[out.indexOf(l)] = { ...l, of: k, only: out[i].steps.filter(gun =>
        calibre(gun, l) || (l === mine[0] && !mine.some(x => calibre(gun, x)))).map(gun => gun.item) };
    }
    return out;
  }

  globalThis.KIN_ROLES = { enrichRole, roleLadders, asShown, SLOTS };
})();

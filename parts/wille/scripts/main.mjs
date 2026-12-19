import { HOST_ID, partHandle, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("wille");
const __part = partHandle("wille");

const MOD = "pokerole-wille";
const PENDING_TTL = 120_000;
const DIALOG_WINDOW = 30_000;

let pending = null;

let calcDual = null;
let calcTriple = null;

const t = (key, data) => data
  ? game.i18n.format(`PW.${key}`, data)
  : game.i18n.localize(`PW.${key}`);

Hooks.once("init", async () => {
  __settings.register("allowAuto", {
    name: "PW.Settings.AllowAuto.Name", hint: "PW.Settings.AllowAuto.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  __settings.register("allowReroll", {
    name: "PW.Settings.AllowReroll.Name", hint: "PW.Settings.AllowReroll.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  __settings.register("rerollMode", {
    name: "PW.Settings.RerollMode.Name", hint: "PW.Settings.RerollMode.Hint",
    scope: "world", config: true, type: String, default: "round",
    choices: { round: "PW.Settings.RerollMode.Round", die: "PW.Settings.RerollMode.Die" }
  });
  __settings.register("maxAuto", {
    name: "PW.Settings.MaxAuto.Name", hint: "PW.Settings.MaxAuto.Hint",
    scope: "world", config: true, type: Number, default: 1,
    range: { min: 1, max: 5, step: 1 }
  });
  __settings.register("trainerWill", {
    name: "PW.Settings.TrainerWill.Name", hint: "PW.Settings.TrainerWill.Hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  __settings.register("damageReroll", {
    name: "PW.Settings.DamageReroll.Name", hint: "PW.Settings.DamageReroll.Hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  __settings.register("rerollRerolled", {
    name: "PW.Settings.RerollRerolled.Name", hint: "PW.Settings.RerollRerolled.Hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  __settings.register("lockMode", {
    name: "PW.Settings.LockMode.Name", hint: "PW.Settings.LockMode.Hint",
    scope: "world", config: true, type: String, default: "actor",
    choices: {
      actor: "PW.Settings.LockMode.Actor",
      any: "PW.Settings.LockMode.Any",
      none: "PW.Settings.LockMode.None"
    }
  });

  try {
    const cfg = await import("../../../../../systems/pokerole/module/helpers/config.mjs");
    calcDual = cfg.calcDualTypeMatchupScore ?? null;
    calcTriple = cfg.calcTripleTypeMatchupScore ?? null;
  } catch (err) {
    console.warn(`${MOD} | Typ-Tabelle des Systems nicht ladbar – Effektivität wird aus dem Chat gelesen.`, err);
  }
});

Hooks.once("ready", () => {
  document.addEventListener("click", onCaptureClick, true);

  __part.api = {
    setTrainer: async (pokemon, trainer) => {
      const target = pokemon?.isToken ? (pokemon.token?.baseActor ?? pokemon) : pokemon;
      if (!target) return;
      if (!trainer) return target.unsetFlag(HOST_ID, "trainer");
      return target.setFlag(HOST_ID, "trainer", trainer.uuid);
    },
    getTrainer: (pokemon) => findTrainer(pokemon),
    getWillSources: (actor) => getWillSources(actor)
  };
});

function getState(message) {
  return message?.getFlag?.(HOST_ID, "state") ?? null;
}

function actorFromUuid(uuid) {
  if (!uuid) return null;
  try {
    const doc = fromUuidSync(uuid);
    if (!doc) return null;
    return doc instanceof Actor ? doc : (doc.actor ?? null);
  } catch {
    return null;
  }
}

const willOf = (actor) => Number(actor?.system?.will?.value ?? 0);
const willMaxOf = (actor) => Number(actor?.system?.will?.max ?? 0);

const roundMode = () => __settings.get("rerollMode") === "round";

function roundKey() {
  const c = game.combat;
  if (c?.started) return `${c.id}:${c.round}`;
  return `scene:${canvas?.scene?.id ?? "none"}`;
}

function rerollsOf(actor) {
  const f = actor?.getFlag?.(HOST_ID, "willRerolls");
  return f?.key === roundKey() ? (Number(f.count) || 0) : 0;
}

async function addRerolls(actor, n = 1) {
  if (!actor) return;
  await actor.setFlag(HOST_ID, "willRerolls", { key: roundKey(), count: rerollsOf(actor) + n });
}

function fateUsed(actor) {
  return actor?.getFlag?.(HOST_ID, "willFate") === roundKey();
}

async function markFate(actor) {
  if (actor) await actor.setFlag(HOST_ID, "willFate", roundKey());
}

async function payOne(actor, n = 1) {
  const sources = getWillSources(actor).filter(s => willOf(s.actor) >= 1);
  if (!sources.length) {
    ui.notifications.warn(t("NoWillSource"));
    return null;
  }
  if (sources.length === 1) {
    if (willOf(sources[0].actor) < n) {
      ui.notifications.warn(t("NotEnoughTotal", { needed: n, available: willOf(sources[0].actor) }));
      return null;
    }
    await spendWill(sources[0].actor, n);
    return [{ actor: sources[0].actor, amount: n }];
  }
  const split = await chooseSplit(actor, n);
  if (!split) return null;
  for (const part of split) await spendWill(part.actor, part.amount);
  return split;
}

function findTrainer(actor) {
  if (!actor || actor.type !== "pokemon") return null;
  const base = actor.isToken ? (actor.token?.baseActor ?? actor) : actor;
  const flagged = actor.getFlag(HOST_ID, "trainer") ?? base?.getFlag?.(HOST_ID, "trainer");
  if (flagged) {
    const tr = actorFromUuid(flagged);
    if (tr) return tr;
  }
  const col = game.modules.get("pokerole-collection");
  if (col?.active && typeof col.api?.trainerOf === "function") return col.api.trainerOf(actor) ?? null;
  const owner = game.users.find(u => !u.isGM
    && u.character?.type === "trainer"
    && actor.testUserPermission(u, "OWNER"));
  return owner?.character ?? null;
}

function getWillSources(actor) {
  if (!actor) return [];
  const list = [{ actor, role: actor.type === "trainer" ? "trainer" : "pokemon" }];

  if (actor.type === "pokemon" && __settings.get("trainerWill")) {
    const trainer = findTrainer(actor);
    if (trainer) {
      list.push({ actor: trainer, role: "trainer" });
    } else if (game.user.isGM) {
      for (const token of canvas?.tokens?.placeables ?? []) {
        const a = token.actor;
        if (a?.type === "trainer" && !list.some(s => s.actor.uuid === a.uuid)) {
          list.push({ actor: a, role: "guess" });
        }
      }
    }
  }
  return list.filter(s => s.actor.isOwner);
}

function sourceLabel(src) {
  const role = src.role === "trainer" ? t("RoleTrainer")
    : src.role === "guess" ? t("RoleGuess") : t("RolePokemon");
  return `${src.actor.name} (${role}) – ${willOf(src.actor)}/${willMaxOf(src.actor)}`;
}

async function spendWill(actor, amount = 1) {
  const cur = willOf(actor);
  if (cur < amount) throw new Error(t("NotEnoughWill", { name: actor.name }));
  await actor.update({ "system.will.value": cur - amount });
}

function totalWill(actor) {
  return getWillSources(actor).reduce((sum, s) => sum + willOf(s.actor), 0);
}

async function chooseSplit(actor, needed) {
  const sources = getWillSources(actor).filter(s => willOf(s.actor) >= 1);
  const available = sources.reduce((sum, s) => sum + willOf(s.actor), 0);
  if (!sources.length || available < needed) {
    ui.notifications.warn(t("NotEnoughTotal", { needed, available }));
    return null;
  }

  let rest = needed;
  const preset = sources.map(s => {
    const take = Math.min(willOf(s.actor), rest);
    rest -= take;
    return take;
  });

  const rows = sources.map((s, i) => `
    <div class="form-group">
      <label>${foundry.utils.escapeHTML(sourceLabel(s))}</label>
      <input type="number" name="src${i}" value="${preset[i]}" min="0" max="${willOf(s.actor)}" step="1"/>
    </div>`).join("");
  const content = `<p>${t("SplitHint", { n: needed })}</p>${rows}<p class="pw-split-sum"></p>`;

  const read = (root) => sources.map((s, i) => {
    const v = Math.floor(Number(root.querySelector(`[name=src${i}]`)?.value) || 0);
    return Math.max(0, Math.min(v, willOf(s.actor)));
  });

  while (true) {
    const result = await foundry.applications.api.DialogV2.wait({
      window: { title: t("ChooseTitle") },
      content,
      modal: true,
      rejectClose: false,
      buttons: [
        { action: "ok", label: t("SpendButton"), icon: "fa-solid fa-fire", default: true,
          callback: (event, button) => read(button.form) },
        { action: "cancel", label: t("Cancel"), icon: "fa-solid fa-xmark" }
      ],
      render: (event, dialog) => {
        const root = dialog.element;
        const info = root.querySelector(".pw-split-sum");
        const ok = root.querySelector('[data-action="ok"]');
        const update = () => {
          const sum = read(root).reduce((a, b) => a + b, 0);
          if (info) info.textContent = t("SplitSum", { sum, n: needed });
          if (ok) ok.disabled = sum !== needed;
        };
        root.querySelectorAll("input[type=number]").forEach(i => i.addEventListener("input", update));
        update();
      }
    });
    if (!Array.isArray(result)) return null;
    const sum = result.reduce((a, b) => a + b, 0);
    if (sum !== needed) {
      ui.notifications.warn(t("SplitSum", { sum, n: needed }));
      continue;
    }
    return sources.map((s, i) => ({ actor: s.actor, amount: result[i] })).filter(x => x.amount > 0);
  }
}

function isRerollResult(li) {
  if (li.classList.contains("pw-new")) return true;
  const ol = li.parentElement;
  if (!ol) return false;
  const all = [...ol.children].filter(x => !x.classList.contains("pw-new"));
  const n = all.filter(x => x.classList.contains("rerolled") && !x.classList.contains("pw-old")).length;
  return n > 0 && all.indexOf(li) >= all.length - n;
}

function isFailDie(li) {
  const c = li.classList;
  if (!c.contains("die")) return false;
  if (c.contains("max") || c.contains("rerolled") || c.contains("pw-old")
    || c.contains("maxcd") || c.contains("failcd")) return false;
  if (!__settings.get("rerollRerolled") && isRerollResult(li)) return false;
  const v = parseInt(li.textContent, 10);
  return Number.isFinite(v) && v <= 3;
}

const SUCCESS_RE = /-?\d+\s+(?:total\s+)?success/i;

function fieldRerollData(message) {
  const d = message?.flags?.["pokerole-field"]?.reroll;
  return d && Array.isArray(d.blocks) && d.blocks.length ? d : null;
}

function updateFieldDamage(doc, newCounts, data) {
  const lines = [...doc.querySelectorAll("p.pkf-dmg-line")];
  if (lines.length !== data.blocks.length) return data;
  const btn = doc.querySelector("[data-action=applyDamage]");
  let updates = [];
  try { updates = btn ? JSON.parse(btn.getAttribute("data-damage-updates") || "[]") : []; } catch (err) { updates = []; }
  const factor = Number(data.factor) || 1;
  data.blocks.forEach((b, k) => {
    const succ = newCounts[k];
    if (succ === undefined) return;
    const nb = succ > 0 ? Math.max(Math.floor(succ * factor), 1) : 1;
    const delta = nb - b.base;
    if (delta <= 0) return;
    b.base = nb;
    if (b.immune || !b.dmg) return;
    b.dmg += delta;
    const span = lines[k].querySelector(".pkf-i18n");
    if (span?.dataset.pkfF) {
      try {
        const f = JSON.parse(span.dataset.pkfF);
        f.a = { ...(f.a ?? {}), n: b.dmg };
        span.dataset.pkfF = JSON.stringify(f);
        const args = Object.fromEntries(Object.entries(f.a).map(([x, v]) => [x, typeof v === "object" ? "" : v]));
        span.textContent = game.i18n.format(f.k, args);
      } catch (err) { }
    }
    const u = b.target && updates.find(x => x.tokenUuid === b.target.tokenUuid && x.actorId === b.target.actorId);
    if (u) u.damage = b.dmg;
  });
  if (btn) btn.setAttribute("data-damage-updates", JSON.stringify(updates));
  const rb = doc.querySelector("[data-action=recoil]");
  if (rb) rb.setAttribute("data-damage-before-effectiveness", String(data.blocks.at(-1)?.base ?? 1));
  if (data.leech && !doc.querySelector(".pw-leech")) {
    const p = document.createElement("p");
    p.className = "pw-leech";
    p.append(locEl("i", "LeechNote"));
    doc.append(p);
  }
  return data;
}

function findBlocks(root) {
  const order = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.classList?.contains("dice-tooltip")) order.push({ type: "t", el: n });
    else if (n.tagName === "B" && SUCCESS_RE.test(n.textContent ?? "")) order.push({ type: "b", el: n });
  }
  const tipIdx = order.map((x, i) => x.type === "t" ? i : -1).filter(i => i >= 0);
  const used = new Set();
  return tipIdx.map((ti, k) => {
    const prevTip = k > 0 ? tipIdx[k - 1] : -1;
    const nextTip = k + 1 < tipIdx.length ? tipIdx[k + 1] : order.length;
    let b = null;
    for (let i = ti - 1; i > prevTip; i--) {
      if (order[i].type === "b" && !used.has(order[i].el)) { b = order[i].el; break; }
    }
    if (!b) {
      for (let i = ti + 1; i < nextTip; i++) {
        if (order[i].type === "b" && !used.has(order[i].el)) { b = order[i].el; break; }
      }
    }
    if (b) used.add(b);
    const m = b?.textContent.match(/-?\d+/);
    return { tooltip: order[ti].el, b, count: m ? parseInt(m[0], 10) : 0 };
  });
}

function sameSpeaker(a, b) {
  if (!a || !b) return false;
  if (a.token && b.token) return a.token === b.token;
  return !!a.actor && a.actor === b.actor;
}

function isChanceMessage(m) {
  const c = m.content ?? "";
  return c.includes("dice-rolls") && /\b(maxcd|failcd)\b/.test(c);
}

function isRollMessage(m) {
  if (isChanceMessage(m)) return false;
  return (m.rolls?.length > 0) || (m.content ?? "").includes("dice-rolls");
}

function isLocked(message) {
  const mode = __settings.get("lockMode");
  if (mode === "none") return false;
  const msgs = game.messages.contents;
  const idx = msgs.findIndex(m => m.id === message.id);
  if (idx < 0) return false;
  for (let i = idx + 1; i < msgs.length; i++) {
    const m = msgs[i];
    if (!isRollMessage(m)) continue;
    if (mode === "any") return true;
    if (sameSpeaker(m.speaker, message.speaker)) return true;
  }
  return false;
}

function attackWillUsed(cardId, exceptId = null) {
  if (!cardId) return false;
  return game.messages.contents.some(m => {
    if (m.id === exceptId) return false;
    const s = getState(m);
    return s?.cardId === cardId && (s.auto || s.reroll);
  });
}

function rerollBlockReason(message, state) {
  if (!state) return "Used";
  if (state.auto) return "Used";
  if (state.kind === "damage" && !__settings.get("damageReroll")) return "DamageRule";
  if (state.external && !fieldRerollData(message)) return "External";
  if (roundMode() && fateUsed(actorFromUuid(state.actorUuid))) return "FateRound";
  if (!roundMode() && state.cardId && attackWillUsed(state.cardId, message.id)) return "AttackUsed";
  if (state.damageApplied) return "Applied";
  if (isLocked(message)) return "Locked";
  return null;
}

const EFF_KEYS = { 1: "Eff1", 2: "Eff2", 3: "Eff3", [-1]: "EffM1", [-2]: "EffM2", [-3]: "EffM3" };
function effKey(eff) {
  if (eff === -Infinity) return "Chat.Immune";
  const key = EFF_KEYS[eff];
  return key ? `Chat.${key}` : null;
}

function locEl(tag, key, data = null, className = "") {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.setAttribute("data-pw-i18n", key);
  if (data) el.setAttribute("data-pw-args", JSON.stringify(data));
  el.textContent = t(key, data ?? undefined);
  return el;
}

function localizeTree(root) {
  for (const el of root.querySelectorAll("[data-pw-i18n]")) {
    let data;
    try {
      data = el.dataset.pwArgs ? JSON.parse(el.dataset.pwArgs) : undefined;
    } catch {
      data = undefined;
    }
    el.textContent = t(el.dataset.pwI18n, data);
  }
}

const EFF_SELECT = {
  tripleNotVeryEffective: -3, doubleNotVeryEffective: -2, notVeryEffective: -1, neutral: 0,
  superEffective: 1, doubleSuperEffective: 2, tripleSuperEffective: 3, immune: -Infinity
};

function matchupFor(type, defender) {
  if (!calcDual || !defender?.system) return null;
  try {
    const s = defender.system;
    return s.hasThirdType && calcTriple
      ? calcTriple(type, s.type1, s.type2, s.type3)
      : calcDual(type, s.type1, s.type2);
  } catch {
    return null;
  }
}

function onCaptureClick(event) {
  try {
    const btn = event.target?.closest?.("button");
    if (!btn) return;
    const action = btn.dataset.action;
    const msgEl = btn.closest("[data-message-id]");
    const message = msgEl ? game.messages.get(msgEl.dataset.messageId) : null;

    const card = btn.closest(".chat-card");
    if (card && btn.closest(".card-buttons") && (action === "accuracy" || action === "damage")) {
      return captureCardContext(action, card, message);
    }

    if (!btn.classList.contains("chat-action")) return;

    if (action === "clash" || action === "evade") {
      const actor = canvas?.tokens?.controlled?.[0]?.actor ?? game.user.character ?? null;
      if (!actor) return;
      pending = { kind: action, actorUuid: actor.uuid, time: Date.now() };
      return;
    }

    if (action === "applyDamage" && message) {
      const s = getState(message);
      if (s?.kind === "damage" && !s.damageApplied && message.canUserModify(game.user, "update")) {
        message.setFlag(HOST_ID, "state.damageApplied", true);
      }
    }
  } catch (err) {
    console.error(`${MOD} |`, err);
  }
}

function captureCardContext(kind, card, message) {
  let actor = null;
  if (card.dataset.tokenId) actor = actorFromUuid(card.dataset.tokenId);
  if (!actor) actor = game.actors.get(card.dataset.actorId) ?? null;
  if (!actor) return;

  const itemDoc = actor.items.get(card.dataset.itemId);
  const itemSys = itemDoc?.system ?? message?.getFlag("pokerole", "itemData")?.system ?? {};

  const ctx = {
    kind,
    time: Date.now(),
    actorUuid: actor.uuid,
    cardId: message?.id ?? null,
    itemUuid: itemDoc?.uuid ?? null
  };

  if (kind === "accuracy") {
    ctx.canBeClashed = !!card.dataset.canBeClashed;
    ctx.canBeEvaded = !!card.dataset.canBeEvaded;
    ctx.required = Math.max(Number(actor.system?.actionCount?.value ?? 0) + 1, 0);
  }

  if (kind === "damage") {
    let tokens = Array.from(game.user.targets).filter(tk => tk.actor);
    if (["Foe", "Random Foe", "All Foes", "Battlefield (Foes)"].includes(itemSys.target)) {
      tokens = tokens.filter(tk => tk.actor._id !== actor.id);
    }
    ctx.targets = tokens.map(tk => ({
      tokenUuid: tk.document.uuid,
      actorId: tk.actor.id,
      name: tk.actor.name,
      matchup: matchupFor(itemSys.type, tk.actor)
    }));
    ctx.recoil = itemSys.attributes?.recoil
      ? { actorId: actor.id, tokenUuid: card.dataset.tokenId || null }
      : null;
  }

  pending = ctx;
}

function dialogButtons(app) {
  const b = app.options?.buttons ?? app.data?.buttons ?? {};
  return Array.isArray(b) ? b : Object.entries(b).map(([action, cfg]) => ({ action, ...cfg }));
}

function detectDialogKind(app, form) {
  if (form.querySelector("[name=requiredSuccesses]")) return "accuracy";
  if (dialogButtons(app).some(b => b.action === "holdBack")
    || form.querySelector('[data-action="holdBack"]')) return "damage";
  if (form.querySelector("[name=moveId]")) return "clash";
  const attr = form.querySelector("input[name=attribute]");
  if (attr && /^Evade/i.test(attr.value ?? "")) return "evade";
  return null;
}

function onRenderRollDialog(app, html) {
  try {
    if (!pending || Date.now() - pending.time > DIALOG_WINDOW) return;
    const appKey = app.id ?? app.appId;
    if (pending.dialogAppId && pending.dialogAppId !== appKey) return;

    const root = html instanceof HTMLElement ? html : (html?.[0] ?? app.element);
    const form = root?.matches?.("form") ? root : root?.querySelector("form");
    if (!form) return;
    if (detectDialogKind(app, form) !== pending.kind) return;
    if (form.querySelector("fieldset.pw-will")) return;

    const ctx = pending;
    ctx.dialogAppId = appKey;

    if (!app._pwWrapped) {
      app._pwWrapped = true;
      const remember = (action) => {
        if (pending !== ctx) return;
        ctx.submitted = true;
        ctx.time = Date.now();
        const req = form.querySelector("[name=requiredSuccesses]");
        if (req && req.value !== "") ctx.required = Number(req.value);
        const eff = form.querySelector("[name=effectiveness]");
        if (eff) ctx.noTargetEff = EFF_SELECT[eff.value] ?? 0;
        const fallback = dialogButtons(app).find(b => b.default)?.action;
        const a = action ?? fallback;
        ctx.damageType = a === "holdBack" ? "holdBack" : a === "crit" ? "crit" : "normal";
      };
      root.addEventListener("click", (ev) => {
        const btn = ev.target.closest?.("button[data-action], [data-button]");
        if (btn && root.contains(btn)) remember(btn.dataset.action ?? btn.dataset.button);
      }, true);
      form.addEventListener("submit", (ev) => remember(ev.submitter?.dataset?.action ?? ev.submitter?.dataset?.button), true);
    }

    const actor = actorFromUuid(ctx.actorUuid);
    const showAuto = __settings.get("allowAuto") && ctx.kind !== "damage";
    const showRound = roundMode() && __settings.get("allowReroll")
      && (ctx.kind !== "damage" || __settings.get("damageReroll"));
    if (!showAuto && !showRound) return;

    const fieldset = document.createElement("fieldset");
    fieldset.className = "pw-will";
    fieldset.innerHTML = `<legend><i class="fa-solid fa-fire"></i> ${t("Legend")}</legend>`;

    const sources = getWillSources(actor).filter(s => willOf(s.actor) >= 1);
    const rerollInput = form.querySelector("[name=rerollBonus]");

    if (showRound) {
      const have = rerollsOf(actor);
      if (rerollInput && have && !ctx.rrApplied) {
        rerollInput.value = (Number(rerollInput.value) || 0) + have;
        ctx.rrApplied = true;
      }
      const info = document.createElement("p");
      info.className = "pw-hint pw-round-info";
      const refreshInfo = () => { info.textContent = t("RoundRerolls", { n: rerollsOf(actor) }); };
      refreshInfo();
      fieldset.append(info);
      if (fateUsed(actor)) {
        fieldset.insertAdjacentHTML("beforeend", `<p class="pw-hint">${t("FateBlocksChances")}</p>`);
      } else if (sources.length && rerollInput) {
        const buy = document.createElement("button");
        buy.type = "button";
        buy.className = "pw-buy-reroll";
        buy.innerHTML = `<i class="fa-solid fa-dice"></i> ${t("RoundBuy")}`;
        buy.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          buy.disabled = true;
          try {
            const paid = await payOne(actor);
            if (!paid) return;
            await addRerolls(actor, 1);
            rerollInput.value = (Number(rerollInput.value) || 0) + 1;
            refreshInfo();
            const sel = fieldset.querySelector(".pw-auto-source");
            if (sel) {
              if (sel.value) { sel.value = ""; sel.dispatchEvent(new Event("change")); }
              sel.disabled = true;
            }
          } catch (err) {
            ui.notifications.error(err.message);
          } finally {
            buy.disabled = (ctx.autoAmount ?? 0) > 0;
          }
        });
        fieldset.append(buy);
      }
    }

    if (showAuto && roundMode() && rerollsOf(actor) > 0) {
      fieldset.insertAdjacentHTML("beforeend", `<p class="pw-hint">${t("ChancesBlocksFate")}</p>`);
    } else if (showAuto && ctx.cardId && attackWillUsed(ctx.cardId)) {
      fieldset.insertAdjacentHTML("beforeend", `<p class="pw-hint">${t("AttackUsed")}</p>`);
    } else if (!sources.length) {
      fieldset.insertAdjacentHTML("beforeend", `<p class="pw-hint">${t("NoWillSource")}</p>`);
    } else if (showAuto) {
      const opts = sources.map(s =>
        `<option value="${s.actor.uuid}">${foundry.utils.escapeHTML(sourceLabel(s))}</option>`).join("");
      fieldset.insertAdjacentHTML("beforeend", `
        <div class="form-group">
          <label>${t("AutoLabel")}</label>
          <select class="pw-auto-source"><option value="">${t("AutoNone")}</option>${opts}</select>
        </div>
        <p class="pw-hint">${t("AutoHint")}</p>`);

      const maxAuto = Math.max(1, Math.floor(Number(__settings.get("maxAuto")) || 1));
      if (maxAuto > 1) {
        fieldset.insertAdjacentHTML("beforeend", `
          <div class="form-group">
            <label>${t("AutoAmount")}</label>
            <input type="number" class="pw-auto-amount" value="1" min="1" max="${maxAuto}" step="1"/>
          </div>`);
      }
      const select = fieldset.querySelector(".pw-auto-source");
      const amountInput = fieldset.querySelector(".pw-auto-amount");
      const bonus = form.querySelector("[name=constantBonus]");
      let applied = 0;
      const apply = () => {
        let n = 0;
        if (select.value) {
          const src = actorFromUuid(select.value);
          const want = amountInput ? Math.floor(Number(amountInput.value) || 1) : 1;
          n = Math.max(1, Math.min(want, maxAuto, willOf(src)));
          if (amountInput && Number(amountInput.value) !== n) amountInput.value = n;
        }
        if (bonus) bonus.value = (Number(bonus.value) || 0) - applied + n;
        applied = n;
        ctx.autoSource = select.value || null;
        ctx.autoAmount = n;
        const buy = fieldset.querySelector(".pw-buy-reroll");
        if (buy) buy.disabled = n > 0;
      };
      select.addEventListener("change", apply);
      amountInput?.addEventListener("input", apply);
    }

    const anchor = form.querySelector("[name=poolBonus]")?.closest(".form-group");
    if (anchor) anchor.before(fieldset);
    else form.append(fieldset);
    app.setPosition?.({ height: "auto" });
  } catch (err) {
    console.error(`${MOD} |`, err);
  }
}

Hooks.on("renderDialogV2", onRenderRollDialog);
Hooks.on("renderDialog", onRenderRollDialog);

const FIELD_DAMAGE_KEY = "PKF.Damage.DialogTitle";

const FLAVOR_MATCH = {
  accuracy: f => /^Accuracy roll:/i.test(f),
  damage: f => /^Damage roll:/i.test(f) || f.includes(FIELD_DAMAGE_KEY),
  clash: f => / to clash /i.test(f),
  evade: f => /^Evade$/i.test(f.trim())
};

function fateFloor(data) {
  try {
    const ctx = pending;
    if (!ctx?.submitted || !ctx.autoSource || !__settings.get("allowAuto")) return;
    if (!["accuracy", "clash", "evade"].includes(ctx.kind)) return;
    if (Date.now() - ctx.time > PENDING_TTL) return;
    if (!data || typeof data !== "object" || data instanceof foundry.abstract.DataModel) return;
    const content = String(data.content ?? "");
    if (!content.includes("dice-rolls") || isChanceMessage({ content })) return;
    if (!FLAVOR_MATCH[ctx.kind]?.(String(data.flavor ?? ""))) return;
    const amount = Math.max(1, Number(ctx.autoAmount) || 1);
    const doc = document.createElement("div");
    doc.innerHTML = content;
    const blocks = findBlocks(doc);
    const blk = blocks[0];
    if (!blk?.b) return;
    const old = blk.count;
    if (old - amount >= 0) return;
    blk.b.innerHTML = blk.b.innerHTML.replace(/-?\d+/, String(amount));
    let out = doc;
    if (ctx.kind === "accuracy") {
      updateAccuracy(doc, {
        required: ctx.required ?? 1, canBeClashed: !!ctx.canBeClashed, canBeEvaded: !!ctx.canBeEvaded,
        actorUuid: ctx.actorUuid, itemUuid: ctx.itemUuid ?? null
      }, amount);
    } else if (ctx.kind === "clash") {
      out = updateClash(doc, blocks, data, old, amount);
    }
    data.content = out.innerHTML;
    ctx.fateFloor = { before: old, after: amount };
  } catch (err) {
    console.error(`${MOD} |`, err);
  }
}

Hooks.once("init", () => {
  const cls = globalThis.ChatMessage;
  if (!cls || cls._pwFateWrapped) return;
  const orig = cls.createDocuments;
  cls.createDocuments = function (data = [], operation = {}) {
    for (const d of (Array.isArray(data) ? data : [data])) fateFloor(d);
    return orig.call(this, data, operation);
  };
  cls._pwFateWrapped = true;
});

Hooks.on("preCreateChatMessage", (message) => {
  try {
    if (!pending) return;
    if (Date.now() - pending.time > PENDING_TTL) { pending = null; return; }
    const content = message.content ?? "";
    if (!content.includes("dice-rolls")) return;
    if (isChanceMessage(message)) return;
    if (!FLAVOR_MATCH[pending.kind]?.(message.flavor ?? "")) return;

    const ctx = pending;
    pending = null;

    const state = {
      kind: ctx.kind,
      actorUuid: ctx.actorUuid,
      cardId: ctx.cardId ?? null,
      itemUuid: ctx.itemUuid ?? null
    };
    if (ctx.kind === "accuracy") {
      Object.assign(state, {
        canBeClashed: !!ctx.canBeClashed,
        canBeEvaded: !!ctx.canBeEvaded,
        required: ctx.required ?? 1
      });
    }
    if (ctx.kind === "damage") {
      Object.assign(state, {
        targets: ctx.targets ?? [],
        recoil: ctx.recoil ?? null,
        damageType: ctx.damageType ?? "normal",
        noTargetEff: ctx.noTargetEff ?? 0,
        leech: /healed \d+ HP|already has full HP|didn't heal any HP/.test(content),
        external: (message.flavor ?? "").includes(FIELD_DAMAGE_KEY) ? "pokerole-field" : null
      });
      if (state.noTargetEff === -Infinity) state.noTargetEff = "immune";
      for (const tg of state.targets) if (tg.matchup === -Infinity) tg.matchup = "immune";
    }

    if (ctx.submitted && ctx.autoSource && __settings.get("allowAuto")) {
      const src = actorFromUuid(ctx.autoSource);
      const amount = Math.max(1, Number(ctx.autoAmount) || 1);
      if (src) {
        state.auto = { source: src.uuid, sourceName: src.name, amount };
        if (ctx.fateFloor) state.auto.floor = ctx.fateFloor;
        spendWill(src, amount).catch(err => ui.notifications.error(err.message));
        if (roundMode()) markFate(actorFromUuid(ctx.actorUuid)).catch(() => {});
      }
    }

    message.updateSource({ [`flags.${HOST_ID}.state`]: state });
  } catch (err) {
    console.error(`${MOD} |`, err);
  }
});

Hooks.on("createChatMessage", (message) => {
  if (!isRollMessage(message)) return;
  for (const bar of document.querySelectorAll(".pw-bar[data-message-id]")) {
    const m = game.messages.get(bar.dataset.messageId);
    if (!m || m.id === message.id) continue;
    if (rerollBlockReason(m, getState(m))) bar.remove();
  }
});

Hooks.on("renderChatMessageHTML", (message, html) => {
  try {
    localizeTree(html);

    const state = getState(message);
    if (!state) return;
    const content = html.querySelector(".message-content");
    if (!content) return;

    if (state.auto) {
      if (state.auto.floor) content.insertAdjacentHTML("beforeend",
        `<div class="pw-tag"><i class="fa-solid fa-shield"></i>${foundry.utils.escapeHTML(t("TagFateFloor", { before: state.auto.floor.before, after: state.auto.floor.after }))}</div>`);
      content.insertAdjacentHTML("afterbegin",
        `<div class="pw-tag"><i class="fa-solid fa-fire"></i>${foundry.utils.escapeHTML((state.auto.amount ?? 1) > 1 ? t("TagAutoN", { name: state.auto.sourceName, n: state.auto.amount }) : t("TagAuto", { name: state.auto.sourceName }))}</div>`);
    }
    if (state.reroll) {
      content.insertAdjacentHTML("afterbegin",
        `<div class="pw-tag"><i class="fa-solid fa-fire"></i>${foundry.utils.escapeHTML(t("TagReroll", {
          sources: (state.reroll.sources ?? []).map(x => `${x.name} ${x.amount}`).join(", "),
          count: state.reroll.count, gained: state.reroll.gained, rounds: state.reroll.rounds ?? 1
        }))}</div>`);
    }

    if (!__settings.get("allowReroll")) return;
    if (!(game.user.isGM || message.isAuthor)) return;
    if (rerollBlockReason(message, state)) return;
    if (![...content.querySelectorAll(".dice-tooltip ol.dice-rolls > li")].some(isFailDie)) return;
    const actor = actorFromUuid(state.actorUuid);
    if (!getWillSources(actor).some(s => willOf(s.actor) >= 1)) return;

    const bar = document.createElement("div");
    bar.className = "pw-bar";
    bar.dataset.messageId = message.id;
    content.append(bar);
    showIdleBar(message, html, content, bar);
  } catch (err) {
    console.error(`${MOD} |`, err);
  }
});

function showIdleBar(message, html, content, bar) {
  bar.innerHTML = `<button type="button" data-pw="start"><i class="fa-solid fa-fire"></i> ${t(roundMode() ? "RerollRoundButton" : "RerollButton")}</button>`;
  bar.querySelector("[data-pw=start]").addEventListener("click", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    startSelection(message, html, content, bar);
  });
}

function startSelection(message, html, content, bar) {
  const reason = rerollBlockReason(message, getState(message));
  if (reason) {
    ui.notifications.warn(t(reason));
    bar.remove();
    return;
  }

  html.classList.add("pw-selecting");
  const dice = [];
  content.querySelectorAll(".dice-tooltip").forEach((tooltip, b) => {
    tooltip.querySelectorAll("ol.dice-rolls > li").forEach((li, i) => {
      if (!isFailDie(li)) return;
      li.classList.add("pw-selectable");
      li.dataset.pwB = b;
      li.dataset.pwI = i;
      dice.push(li);
    });
  });

  bar.innerHTML = `
    <span class="pw-hint">${t("SelectHint")}</span>
    <button type="button" data-pw="all"><i class="fa-solid fa-check-double"></i> ${t("SelectAll")}</button>
    <button type="button" data-pw="go"><i class="fa-solid fa-dice"></i> <span></span></button>
    <button type="button" data-pw="cancel"><i class="fa-solid fa-xmark"></i> ${t("Cancel")}</button>`;
  const goLabel = bar.querySelector("[data-pw=go] span");
  const maxDice = totalWill(actorFromUuid(getState(message)?.actorUuid));
  const selectedCount = () => dice.filter(d => d.classList.contains("pw-selected")).length;
  const refresh = () => {
    goLabel.textContent = roundMode() ? t("ConfirmRound", { n: selectedCount(), max: maxDice }) : t("Confirm", { n: selectedCount(), max: maxDice });
  };
  refresh();

  const toggle = ev => {
    ev.preventDefault();
    ev.stopPropagation();
    const li = ev.currentTarget;
    if (!li.classList.contains("pw-selected") && selectedCount() >= maxDice) {
      return ui.notifications.warn(t("TooMany", { max: maxDice }));
    }
    li.classList.toggle("pw-selected");
    refresh();
  };
  dice.forEach(li => li.addEventListener("click", toggle));

  const cleanup = () => {
    html.classList.remove("pw-selecting");
    dice.forEach(li => {
      li.removeEventListener("click", toggle);
      li.classList.remove("pw-selectable", "pw-selected");
    });
  };

  bar.querySelector("[data-pw=all]").addEventListener("click", ev => {
    ev.preventDefault();
    const allOn = dice.every(d => d.classList.contains("pw-selected"));
    if (allOn) {
      dice.forEach(d => d.classList.remove("pw-selected"));
    } else {
      let free = maxDice - selectedCount();
      for (const d of dice) {
        if (free <= 0) break;
        if (!d.classList.contains("pw-selected")) { d.classList.add("pw-selected"); free--; }
      }
      if (dice.some(d => !d.classList.contains("pw-selected"))) ui.notifications.info(t("TooMany", { max: maxDice }));
    }
    refresh();
  });
  bar.querySelector("[data-pw=cancel]").addEventListener("click", ev => {
    ev.preventDefault();
    cleanup();
    showIdleBar(message, html, content, bar);
  });
  bar.querySelector("[data-pw=go]").addEventListener("click", async ev => {
    ev.preventDefault();
    const selected = dice.filter(d => d.classList.contains("pw-selected"))
      .map(d => ({ b: Number(d.dataset.pwB), i: Number(d.dataset.pwI) }));
    if (!selected.length) return ui.notifications.warn(t("NoSelection"));
    bar.querySelectorAll("button").forEach(b => b.disabled = true);
    const done = await performReroll(message, selected);
    if (!done) {
      bar.querySelectorAll("button").forEach(b => b.disabled = false);
    } else {
      cleanup();
    }
  });
}

async function performReroll(message, selected) {
  const spent = [];
  try {
    if (!(game.user.isGM || message.isAuthor)) {
      ui.notifications.warn(t("NoPermission"));
      return false;
    }
    const state = getState(message);
    const reason = rerollBlockReason(message, state);
    if (reason) {
      ui.notifications.warn(t(reason));
      return false;
    }

    const doc = document.createElement("div");
    doc.innerHTML = message.content;
    const blocks = findBlocks(doc);
    const picks = [];
    for (const sel of selected) {
      const li = blocks[sel.b]?.tooltip.querySelectorAll("ol.dice-rolls > li")[sel.i];
      if (li && isFailDie(li)) picks.push({ b: sel.b, li });
    }
    if (!picks.length) {
      ui.notifications.warn(t("NoSelection"));
      return false;
    }

    const actor = actorFromUuid(state.actorUuid);
    const round = roundMode();
    let split;
    if (round) {
      split = await payOne(actor, picks.length);
      if (!split) return false;
      spent.push(...split);
      await addRerolls(actor, picks.length);
    } else {
      split = await chooseSplit(actor, picks.length);
      if (!split) return false;
      for (const part of split) {
        await spendWill(part.actor, part.amount);
        spent.push(part);
      }
    }

    const roll = await new Roll(`${picks.length}d6`).evaluate();
    const values = roll.dice[0].results.map(r => r.result);
    if (game.dice3d?.showForRoll) {
      const whisper = message.whisper?.length ? message.whisper : null;
      await game.dice3d.showForRoll(roll, game.user, true, whisper, message.blind).catch(() => {});
    }

    const oldCounts = blocks.map(b => b.count);
    const gainedPerBlock = blocks.map(() => 0);
    picks.forEach((p, idx) => {
      const v = values[idx];
      p.li.classList.add("rerolled", "pw-old");
      const neu = document.createElement("li");
      neu.className = `roll die d6 pw-new${v > 3 ? " max" : ""}`;
      neu.textContent = String(v);
      p.li.after(neu);
      if (v > 3) gainedPerBlock[p.b] += 1;
    });
    const newCounts = oldCounts.map((c, k) => c + gainedPerBlock[k]);
    blocks.forEach((blk, k) => {
      if (blk.b && gainedPerBlock[k]) blk.b.innerHTML = blk.b.innerHTML.replace(/-?\d+/, String(newCounts[k]));
    });

    let finalDoc = doc;
    const extra = {};
    switch (state.kind) {
      case "accuracy": updateAccuracy(doc, state, newCounts[0] ?? 0); break;
      case "damage": {
        const fd = state.external ? fieldRerollData(message) : null;
        if (fd) extra["flags.pokerole-field.reroll"] = updateFieldDamage(doc, newCounts, foundry.utils.deepClone(fd));
        else updateDamage(doc, blocks, newCounts, state);
        break;
      }
      case "clash": finalDoc = updateClash(doc, blocks, message, oldCounts[0] ?? 0, newCounts[0] ?? 0); break;
      default: break;
    }

    const gained = gainedPerBlock.reduce((a, b) => a + b, 0);
    await message.update({
      ...extra,
      content: finalDoc.innerHTML,
      [`flags.${HOST_ID}.state.reroll`]: mergeReroll(state.reroll, split, picks.length, gained)
    });
    return true;
  } catch (err) {
    console.error(`${MOD} |`, err);
    ui.notifications.error(t("Error", { msg: err.message }));
    for (const part of spent) {
      await part.actor.update({ "system.will.value": willOf(part.actor) + part.amount }).catch(() => {});
    }
    return false;
  }
}

function mergeReroll(prev, split, count, gained) {
  const sources = (prev?.sources ?? []).map(x => ({ ...x }));
  for (const part of split) {
    const hit = sources.find(x => x.uuid === part.actor.uuid);
    if (hit) hit.amount += part.amount;
    else sources.push({ uuid: part.actor.uuid, name: part.actor.name, amount: part.amount });
  }
  return {
    rounds: (prev?.rounds ?? 0) + 1,
    count: (prev?.count ?? 0) + count,
    gained: (prev?.gained ?? 0) + gained,
    sources
  };
}

function updateAccuracy(doc, state, newCount) {
  let bar = doc.querySelector(".pokerole .action-buttons");
  const clashBtn = bar?.querySelector("[data-action=clash]");
  if (clashBtn) clashBtn.setAttribute("data-expected-successes", String(newCount));

  if (newCount < (state.required ?? 1)) return;
  if (!state.canBeClashed && !state.canBeEvaded) return;

  if (!bar) {
    doc.insertAdjacentHTML("beforeend", `<div class="pokerole"><div class="action-buttons"></div></div>`);
    bar = doc.querySelector(".pokerole .action-buttons");
  }

  if (state.canBeEvaded && !bar.querySelector("[data-action=evade]")) {
    const ev = document.createElement("button");
    ev.className = "chat-action";
    ev.setAttribute("data-action", "evade");
    ev.setAttribute("data-pw-i18n", "Chat.Evade");
    ev.textContent = t("Chat.Evade");
    bar.prepend(ev);
  }
  if (state.canBeClashed && !clashBtn) {
    const attacker = actorFromUuid(state.actorUuid);
    const moveUuid = state.itemUuid;
    if (attacker && moveUuid) {
      const cb = document.createElement("button");
      cb.className = "chat-action";
      cb.setAttribute("data-action", "clash");
      cb.setAttribute("data-attacker-id", attacker.uuid);
      cb.setAttribute("data-move-id", moveUuid);
      cb.setAttribute("data-expected-successes", String(newCount));
      cb.setAttribute("data-pw-i18n", "Chat.Clash");
      cb.textContent = t("Chat.Clash");
      bar.prepend(cb);
    }
  }
}

function updateClash(doc, blocks, message, oldCount, newCount) {
  const cd = message.flags?.clashData;
  if (!cd?.successHtml) return doc;
  const expected = Number(cd.expectedSuccesses ?? 1);
  if (oldCount >= expected || newCount < expected) return doc;

  const sdoc = document.createElement("div");
  sdoc.innerHTML = cd.successHtml;
  const sBlock = findBlocks(sdoc)[0];
  const nBlock = blocks[0];
  if (!sBlock || !nBlock) return doc;
  if (sBlock.b && nBlock.b) sBlock.b.replaceWith(nBlock.b.cloneNode(true));
  sBlock.tooltip.replaceWith(nBlock.tooltip.cloneNode(true));
  return sdoc;
}

function updateDamage(doc, blocks, newCounts, state) {
  const prefixKey = state.damageType === "crit" ? "Chat.Crit"
    : state.damageType === "holdBack" ? "Chat.HoldBack" : null;
  const factor = state.damageType === "holdBack" ? 0.5 : 1;
  const targets = state.targets ?? [];
  const toNum = v => v === "immune" ? -Infinity : Number(v ?? 0);

  const updates = [];
  let lastDamage = 0;
  let lastBefore = 0;

  blocks.forEach((blk, k) => {
    let n = blk.tooltip.nextElementSibling;
    if (n?.tagName === "P" && n.children.length === 1 && n.firstElementChild.tagName === "B"
      && n.textContent.trim() === n.firstElementChild.textContent.trim()) {
      const next = n.nextElementSibling;
      n.remove();
      n = next;
    }
    if (n?.tagName === "P") n.remove();

    const succ = newCounts[k];
    const tgt = targets.length ? targets[k] : null;
    let eff = tgt ? toNum(tgt.matchup) : toNum(state.noTargetEff);
    if (!Number.isFinite(eff) && eff !== -Infinity) eff = 0;

    const base = succ > 0 ? Math.max(Math.floor(succ * factor), 1) : 1;
    if (succ <= 0 && eff > 0) eff = 0;
    const dmg = Math.max(base + eff, 0);

    const nodes = [];
    const ek = eff !== 0 ? effKey(eff) : null;
    if (ek) {
      const p = document.createElement("p");
      p.append(locEl("b", ek));
      nodes.push(p);
    }
    const line = document.createElement("p");
    if (prefixKey) line.append(locEl("span", prefixKey));
    if (tgt) {
      if (dmg > 0) {
        line.append(locEl("span", "Chat.Took", { name: tgt.name, damage: dmg }));
        updates.push({ actorId: tgt.actorId, tokenUuid: tgt.tokenUuid, damage: dmg });
      } else {
        line.append(locEl("span", "Chat.NoDamage", { name: tgt.name }));
      }
    } else {
      line.append(locEl("span", "Chat.Deals", { damage: dmg }));
    }
    nodes.push(line);
    blk.tooltip.after(...nodes);

    lastDamage = dmg;
    lastBefore = base;
  });

  const oldRecoil = doc.querySelector("[data-action=recoil]");
  const recoil = state.recoil ?? (oldRecoil
    ? { actorId: oldRecoil.dataset.actorId, tokenUuid: oldRecoil.dataset.tokenUuid || null, label: oldRecoil.textContent }
    : null);
  for (const div of [...doc.children]) {
    if (div.matches("div.pokerole") && div.querySelector("[data-action=applyDamage],[data-action=recoil]")) div.remove();
  }
  if (lastDamage > 0 && (updates.length || recoil)) {
    const wrap = document.createElement("div");
    wrap.className = "pokerole";
    const bar = document.createElement("div");
    bar.className = "action-buttons";
    wrap.append(bar);

    if (updates.length) {
      const b = document.createElement("button");
      b.className = "chat-action";
      b.setAttribute("data-action", "applyDamage");
      b.setAttribute("data-damage-updates", JSON.stringify(updates));
      b.setAttribute("data-pw-i18n", "Chat.ApplyDamage");
      b.textContent = t("Chat.ApplyDamage");
      bar.append(b);
    }
    if (recoil) {
      const b = document.createElement("button");
      b.className = "chat-action";
      b.setAttribute("data-action", "recoil");
      b.setAttribute("data-actor-id", recoil.actorId);
      if (recoil.tokenUuid) b.setAttribute("data-token-uuid", recoil.tokenUuid);
      b.setAttribute("data-damage-before-effectiveness", String(lastBefore));
      if (recoil.label && !state.recoil) {
        b.textContent = recoil.label;
      } else {
        b.setAttribute("data-pw-i18n", "Chat.Recoil");
        b.textContent = t("Chat.Recoil");
      }
      bar.append(b);
    }
    doc.append(wrap);
  }

  if (state.leech && !doc.querySelector(".pw-leech")) {
    const p = document.createElement("p");
    p.className = "pw-leech";
    p.append(locEl("i", "LeechNote"));
    doc.append(p);
  }
}

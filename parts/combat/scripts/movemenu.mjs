import { MOD, setting, isActive, nextActionDifficulty, t } from "./state.mjs";
import { trainerActorOf } from "./trainers.mjs";
import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("combat");

const ARGON = "enhancedcombathud";
const CATEGORY_IMAGES = {
  physical: "systems/pokerole/images/icons/moves/physical.svg",
  special: "systems/pokerole/images/icons/moves/special.svg",
  support: "systems/pokerole/images/icons/moves/status.svg"
};

function menuEnabled() {
  const mode = setting("moveMenu");
  if (mode === "off") return false;
  if (mode === "auto") return !game.modules.get(ARGON)?.active;
  return true;
}

function localizeType(type) {
  const key = CONFIG.POKEROLE?.i18n?.types?.[type];
  return key ? game.i18n.localize(key) : type;
}

function plain(html, max = 600) {
  const div = document.createElement("div");
  div.innerHTML = html ?? "";
  const text = (div.textContent ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function selectedPokemon() {
  const combat = game.combat;
  if (!isActive(combat)) return null;
  const controlled = canvas?.tokens?.controlled ?? [];
  if (controlled.length !== 1) return null;
  const token = controlled[0];
  const actor = token.actor;
  if (!actor || actor.type === "trainer" || !actor.isOwner) return null;
  const combatant = combat.combatants.find(c => c.tokenId === token.id || c.token?.id === token.id);
  if (!combatant) return null;
  return { actor, combatant, combat };
}

const isManeuver = i => !!i.system?.attributes?.maneuver || i.system?.rank === "maneuver";

export function movesFor(actor, view = "moves") {
  return actor.items
    .filter(i => i.type === "move" && (view === "maneuvers" ? isManeuver(i) : (i.system?.learned && !isManeuver(i))))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
    .map(move => {
      const sys = move.system ?? {};
      const attrs = sys.attributes ?? {};
      const category = String(sys.category ?? "").split("/")[0];
      const reaction = Math.max(Number(attrs.reactionMove) || 0, Number(attrs.lateReactionMove) || 0);
      let pool = null;
      try { pool = actor.getAccuracyPoolForMove?.(move); } catch (e) { pool = null; }
      let damage = null;
      try { damage = actor.getDamagePoolForMove?.(move); } catch (e) { damage = null; }
      let disabled = false;
      try { disabled = !!actor.isMoveDisabled?.(move); } catch (e) { disabled = false; }
      return {
        uuid: move.uuid,
        name: move.name,
        type: sys.type ?? "none",
        typeLabel: localizeType(sys.type),
        categoryImg: CATEGORY_IMAGES[category] ?? CATEGORY_IMAGES.support,
        categoryLabel: game.i18n.localize(`PKCOMBAT.MoveBar.Category.${category || "support"}`),
        power: Number(sys.power) || 0,
        damage: Number.isFinite(damage) && damage > 0 ? damage : null,
        pool: Number.isFinite(pool) ? pool : null,
        lowAcc: Number(attrs.accuracyReduction) || 0,
        reaction,
        used: !!sys.usedInRound,
        disabled,
        target: sys.target ?? null,
        maxTargets: maxTargetsFor(actor),
        effect: plain(sys.effect)
      };
    });
}

const BAG_POCKETS = ["medicine", "berry", "battle"];

function pocketLabel(pocket) {
  const label = CONFIG.POKEROLE?.itemCategory?.[pocket];
  const key = `PKCOMBAT.MoveMenu.Pocket.${pocket}`;
  return game.i18n.has(key) ? game.i18n.localize(key) : (label ?? pocket);
}

export function itemsFor(actor, combatant, combat) {
  const list = [];
  const held = actor.activeItem;
  if (held) list.push({ item: held, source: "held", owner: actor.name });
  for (const i of actor.items.filter(i => i.type === "item" && i !== held && BAG_POCKETS.includes(i.system?.pocket) && (i.system?.quantity ?? 0) > 0)) {
    list.push({ item: i, source: "own", owner: actor.name });
  }
  const trainer = combatant ? trainerActorOf(combatant, combat) : null;
  if (trainer && trainer.isOwner) {
    for (const i of trainer.items.filter(i => i.type === "item" && BAG_POCKETS.includes(i.system?.pocket) && (i.system?.quantity ?? 0) > 0)) {
      list.push({ item: i, source: "bag", owner: trainer.name });
    }
  }
  return list.map(({ item, source, owner }) => ({
    isItem: true,
    uuid: item.uuid,
    name: item.name,
    img: item.img,
    pocket: item.system?.pocket ?? "item",
    pocketLabel: pocketLabel(item.system?.pocket ?? "item"),
    quantity: Number(item.system?.quantity ?? 1),
    source,
    sourceLabel: t(`MoveMenu.Source.${source}`, { name: owner }),
    effect: plain(item.system?.description, 600)
  }));
}

function itemBoxHtml(it, index) {
  return `<button type="button" class="pkc-mm-move pkc-mm-item pocket-${esc(it.pocket)}" data-uuid="${esc(it.uuid)}" data-index="${index}">
    <img class="pkc-mm-cat" src="${esc(it.img)}" alt="">
    <span class="pkc-mm-item-name">${esc(it.name)}</span>
    ${it.source !== "held" ? `<span class="pkc-mm-qty">×${it.quantity}</span>` : ""}
  </button>`;
}

function itemsGridHtml(items) {
  let html = "";
  let lastGroup = null;
  items.forEach((it, i) => {
    const group = `${it.source}|${it.sourceLabel}`;
    if (group !== lastGroup) {
      const icon = it.source === "held" ? "fa-hand-holding" : it.source === "bag" ? "fa-briefcase" : "fa-box";
      html += `<div class="pkc-mm-group"><i class="fa-solid ${icon}"></i> ${esc(it.source === "held" ? t("MoveMenu.Held") : it.sourceLabel)}</div>`;
      lastGroup = group;
    }
    html += itemBoxHtml(it, i);
  });
  return `<div class="pkc-mm-grid wide items">${html}</div>`;
}

function itemInfoHtml(it) {
  return `<div class="pkc-mm-info-name">${esc(it.name)} <span class="pkc-mm-info-kind">${esc(it.pocketLabel)}</span></div>
    <div class="pkc-mm-info-facts"><span>${esc(it.sourceLabel)}</span>${it.source !== "held" ? `<span>×${it.quantity}</span>` : ""}</div>
    ${it.effect ? `<div class="pkc-mm-info-effect">${esc(it.effect)}</div>` : ""}
    <div class="pkc-mm-info-effect pkc-mm-info-hint">${t("MoveMenu.ItemHint")}</div>`;
}

let root = null;

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

const TARGET_ICONS = {
  "Foe": "fa-crosshairs", "Random Foe": "fa-shuffle", "All Foes": "fa-users",
  "Self": "fa-user", "Ally": "fa-handshake", "All Allies": "fa-people-group",
  "Area": "fa-circle-dot", "Battlefield": "fa-mountain-sun",
  "Foe's Battlefield": "fa-mountain-sun", "Ally's Battlefield": "fa-mountain-sun"
};
const SINGLE_TARGET = new Set(["Foe", "Ally"]);
const MULTI_TARGET = new Set(["All Foes", "All Allies", "Area", "Random Foe"]);
const RANK_TARGETS = { starter: 1, rookie: 2, standard: 3, advanced: 4, expert: 5, ace: 6, master: 8, champion: 10 };

function maxTargetsFor(actor) {
  const rank = String(actor?.system?.rank ?? "").toLowerCase();
  return RANK_TARGETS[rank] ?? null;
}

function targetLabel(target) {
  const key = CONFIG.POKEROLE?.i18n?.targets?.[target];
  return key && game.i18n.has(key) ? game.i18n.localize(key) : (target ?? "");
}

function targetWarning(target, max) {
  if (!setting("moveMenuTargetHint")) return "";
  const n = game.user.targets?.size ?? 0;
  if (SINGLE_TARGET.has(target) && n !== 1) return t(n === 0 ? "MoveMenu.TargetNone" : "MoveMenu.TargetTooMany", { n });
  if (MULTI_TARGET.has(target) && n === 0) return t("MoveMenu.TargetNone", { n });
  if (max && (target === "All Foes" || target === "Area") && n > max) return t("MoveMenu.TargetOverMax", { n, max });
  if (max && target === "All Allies") {
    const selfMarked = [...(game.user.targets ?? [])].some(tk => tk.actor && tk.actor === selectedActor);
    const count = selfMarked ? n : n + 1;
    if (count > max) return t("MoveMenu.TargetOverMax", { n: count, max });
  }
  return "";
}

let selectedActor = null;

function targetHtml(m) {
  if (!m.target || !TARGET_ICONS[m.target]) return "";
  const warn = targetWarning(m.target, m.maxTargets);
  const label = targetLabel(m.target) + (m.maxTargets && MULTI_TARGET.has(m.target) && m.target !== "Random Foe" ? ` (max. ${m.maxTargets})` : "");
  return `<span class="pkc-mm-target ${warn ? "warn" : ""}" data-tooltip="${esc(warn ? `${label} – ${warn}` : label)}"><i class="fa-solid ${TARGET_ICONS[m.target]}"></i></span>`;
}

function boxHtml(m, index) {
  const stats = [
    m.pool !== null ? `<span><i class="fa-solid fa-dice"></i> ${m.pool}${m.lowAcc ? ` <small>−${m.lowAcc}</small>` : ""}</span>` : "",
    m.damage !== null ? `<span><i class="fa-solid fa-burst"></i> ${m.damage}</span>` : "",
    m.reaction ? `<span><i class="fa-solid fa-arrow-up"></i> ${m.reaction}</span>` : ""
  ].join("");
  return `<button type="button" class="pkc-mm-move pkmn-type-${esc(m.type)} ${m.used ? "used" : ""} ${m.disabled ? "disabled" : ""}"
      data-uuid="${esc(m.uuid)}" data-index="${index}">
    <span class="pkc-mm-catwrap"><img class="pkc-mm-cat" src="${esc(m.categoryImg)}" alt="${esc(m.categoryLabel)}">${targetHtml(m)}</span>
    <span class="pkc-mm-main">
      <span class="pkc-mm-name">${esc(m.name)}</span>
      <span class="pkc-mm-stats"><span class="pkc-mm-type">${esc(m.typeLabel)}</span>${stats}</span>
    </span>
    ${m.used ? `<i class="fa-solid fa-check pkc-mm-used"></i>` : ""}
  </button>`;
}

function infoHtml(m) {
  const facts = [
    `<span class="pkc-mm-info-type pkmn-type-${esc(m.type)}">${esc(m.typeLabel)}</span>`,
    `<span><img src="${esc(m.categoryImg)}" alt=""> ${esc(m.categoryLabel)}</span>`,
    m.target ? `<span class="${targetWarning(m.target, m.maxTargets) ? "pkc-mm-info-disabled" : ""}"><i class="fa-solid ${TARGET_ICONS[m.target] ?? "fa-crosshairs"}"></i> ${esc(targetLabel(m.target))}${m.maxTargets && MULTI_TARGET.has(m.target) && m.target !== "Random Foe" ? ` (max. ${m.maxTargets})` : ""}${targetWarning(m.target, m.maxTargets) ? ` – ${esc(targetWarning(m.target, m.maxTargets))}` : ""}</span>` : "",
    m.pool !== null ? `<span><i class="fa-solid fa-dice"></i> ${t("MoveMenu.AccuracyTip", { dice: m.pool })}${m.lowAcc ? ` (−${m.lowAcc})` : ""}</span>` : "",
    m.damage !== null ? `<span><i class="fa-solid fa-burst"></i> ${t("MoveMenu.DamageTip", { dice: m.damage, power: m.power })}</span>` : "",
    m.reaction ? `<span><i class="fa-solid fa-arrow-up"></i> ${t("MoveBar.Reaction", { n: m.reaction })}</span>` : "",
    m.used ? `<span class="pkc-mm-info-used"><i class="fa-solid fa-check"></i> ${t("MoveBar.Used")}</span>` : "",
    m.disabled ? `<span class="pkc-mm-info-disabled"><i class="fa-solid fa-ban"></i> ${t("MoveBar.Disabled")}</span>` : ""
  ].filter(Boolean).join("");
  return `<div class="pkc-mm-info-name">${esc(m.name)}</div>
    <div class="pkc-mm-info-facts">${facts}</div>
    ${m.effect ? `<div class="pkc-mm-info-effect">${esc(m.effect)}</div>` : ""}
`;
}

function abilityOf(actor) {
  const ability = actor.activeAbility ?? actor.items.find(i => i.type === "ability");
  if (!ability) return null;
  return { uuid: ability.uuid, name: ability.name, text: plain(ability.system?.description, 900) };
}

function abilityInfoHtml(a) {
  return `<div class="pkc-mm-info-name"><i class="fa-solid fa-bolt pkc-mm-ability-icon"></i> ${esc(a.name)}
      <span class="pkc-mm-info-kind">${t("MoveMenu.Ability")}</span></div>
    ${a.text ? `<div class="pkc-mm-info-effect">${esc(a.text)}</div>` : ""}`;
}

function headerHtml(actor, collapsed, view) {
  const ac = actor.system?.actionCount ?? {};
  const max = Number(ac.max ?? 5) || 5;
  const used = Math.min(Number(ac.value ?? 0) || 0, max);
  const pips = Array.from({ length: max }, (_, i) => `<span class="pkc-pip${i < used ? " used" : ""}"></span>`).join("");
  const diff = nextActionDifficulty(used);
  const next = used >= max ? t("HUD.NoActions")
    : `${t("HUD.NextAction")}: <strong>${diff.successes}</strong> ${t("HUD.Successes")}`;
  const sys = actor.system ?? {};
  const ce = `<span class="pkc-ce">`
    + `<span class="pkc-ce-badge ${sys.canClash ? "active" : ""}" data-tooltip="${t(sys.canClash ? "Tracker.ClashReady" : "Tracker.ClashUsed")}">C</span>`
    + `<span class="pkc-ce-badge ${sys.canEvade ? "active" : ""}" data-tooltip="${t(sys.canEvade ? "Tracker.EvadeReady" : "Tracker.EvadeUsed")}">E</span>`
    + `</span>`;
  return `<div class="pkc-mm-head">
    <i class="fa-solid fa-grip-vertical pkc-mm-grip" data-tooltip="${t("MoveMenu.DragHint")}"></i>
    <img src="${esc(actor.img)}" alt="">
    <span class="pkc-mm-title">${esc(actor.name)}</span>
    <span class="pkc-pips">${pips}</span>
    ${ce}
    <span class="pkc-mm-next">${next}</span>
    ${(() => {
      const key = actor.system?.painPenalty ?? "none";
      const n = Number(CONFIG.POKEROLE?.painPenalties?.[key] ?? 0) || 0;
      return n > 0 ? `<span class="pkc-mm-pain" data-tooltip="${t("MoveMenu.PainTooltip", { n })}"><i class="fa-solid fa-heart-crack"></i> ${t("MoveMenu.Pain", { n })}</span>` : "";
    })()}
    ${(() => {
      const will = actor.system?.will;
      if (!will || !Number.isFinite(Number(will.max)) || Number(will.max) <= 0) return "";
      const v = Number(will.value) || 0;
      return `<span class="pkc-mm-will ${v <= 0 ? "empty" : ""}" data-tooltip="${t("MoveMenu.WillTooltip", { value: v, max: will.max })}"><i class="fa-solid fa-fire-flame-curved"></i> ${v}/${will.max}</span>`;
    })()}
    ${(() => {
      const a = abilityOf(actor);
      return a ? `<span class="pkc-mm-ability" data-uuid="${esc(a.uuid)}"><i class="fa-solid fa-bolt"></i> ${esc(a.name)}</span>` : "";
    })()}
    <span class="pkc-mm-tabs">
      ${["moves", "maneuvers", "items"].map(v => `<button type="button" class="pkc-mm-tab ${v === view ? "active" : ""}" data-view="${v}" data-tooltip="${t(`MoveMenu.Tab.${v}`)}"><i class="fa-solid ${v === "moves" ? "fa-burst" : v === "maneuvers" ? "fa-person-running" : "fa-briefcase-medical"}"></i></button>`).join("")}
    </span>
    <button type="button" class="pkc-mm-toggle" data-tooltip="${t(collapsed ? "MoveMenu.Expand" : "MoveMenu.Collapse")}">
      <i class="fa-solid ${collapsed ? "fa-chevron-up" : "fa-chevron-down"}"></i>
    </button>
  </div>`;
}

function hideUi(on) {
  document.body.classList.toggle("pkc-movemenu-open", on && !!setting("moveMenuHideUi"));
}

export function renderMoveMenu() {
  const sel = menuEnabled() ? selectedPokemon() : null;
  selectedActor = sel?.actor ?? null;
  if (!sel) {
    root?.remove();
    root = null;
    hideUi(false);
    return;
  }
  const view = ["moves", "maneuvers", "items"].includes(setting("moveMenuView")) ? setting("moveMenuView") : "moves";
  const moves = view === "items" ? itemsFor(sel.actor, sel.combatant, sel.combat) : movesFor(sel.actor, view);
  const collapsed = !!setting("moveMenuCollapsed");
  if (!root) {
    root = document.createElement("section");
    root.id = "pkc-move-menu";
    document.body.append(root);
    root.addEventListener("click", ev => {
      const viewBtn = ev.target.closest(".pkc-mm-tab");
      if (viewBtn) {
        ev.preventDefault();
        __settings.set("moveMenuView", viewBtn.dataset.view);
        if (setting("moveMenuCollapsed")) __settings.set("moveMenuCollapsed", false);
        return;
      }
      const toggle = ev.target.closest(".pkc-mm-toggle");
      if (toggle) {
        ev.preventDefault();
        __settings.set("moveMenuCollapsed", !setting("moveMenuCollapsed"));
        return;
      }
      const box = ev.target.closest(".pkc-mm-move");
      if (!box) return;
      ev.preventDefault();
      useMove(box.dataset.uuid);
    });
    enableDrag(root);
    root.addEventListener("mouseover", ev => {
      if (ev.target.closest(".pkc-mm-ability")) return showInfo(root, "ability");
      const box = ev.target.closest(".pkc-mm-move");
      if (box) showInfo(root, Number(box.dataset.index));
    });
    root.addEventListener("mouseleave", () => root.querySelector(".pkc-mm-info")?.remove());
    root.addEventListener("mouseout", ev => {
      const from = ev.target.closest(".pkc-mm-move, .pkc-mm-ability");
      if (from && !ev.relatedTarget?.closest?.(".pkc-mm-move, .pkc-mm-ability")) {
        root.querySelector(".pkc-mm-info")?.remove();
      }
    });
    root.addEventListener("dblclick", ev => {
      const ab = ev.target.closest(".pkc-mm-ability");
      if (ab) fromUuidSync(ab.dataset.uuid)?.sheet?.render(true);
    });
    root.addEventListener("contextmenu", ev => {
      const box = ev.target.closest(".pkc-mm-move");
      if (!box) return;
      ev.preventDefault();
      fromUuidSync(box.dataset.uuid)?.sheet?.render(true);
    });
  }
  root.classList.toggle("collapsed", collapsed);
  applyPosition(root);
  root.innerHTML = headerHtml(sel.actor, collapsed, view)
    + (collapsed ? "" : moves.length
      ? (view === "items"
        ? itemsGridHtml(moves)
        : `<div class="pkc-mm-grid ${moves.length > 4 ? "wide" : ""}">${moves.map((m, i) => boxHtml(m, i)).join("")}</div>`)
      : `<div class="pkc-mm-empty">${t(view === "maneuvers" ? "MoveMenu.NoManeuvers" : view === "items" ? "MoveMenu.NoItems" : "MoveMenu.NoMoves")}</div>`);
  root._pkcMoves = moves;
  root._pkcAbility = abilityOf(sel.actor);
  hideUi(true);
}

function showInfo(el, index) {
  const m = index === "ability" ? el._pkcAbility : el._pkcMoves?.[index];
  let info = el.querySelector(".pkc-mm-info");
  if (!m) { info?.remove(); return; }
  if (!info) {
    info = document.createElement("div");
    info.className = "pkc-mm-info";
    el.append(info);
  }
  info.innerHTML = index === "ability" ? abilityInfoHtml(m) : m.isItem ? itemInfoHtml(m) : infoHtml(m);
  const rect = el.getBoundingClientRect();
  info.classList.toggle("below", rect.top < info.offsetHeight + 20);
}

function applyPosition(el) {
  const pos = setting("moveMenuPos");
  const hasBottom = pos && Number.isFinite(pos.left) && Number.isFinite(pos.bottom);
  const legacyTop = pos && Number.isFinite(pos.left) && Number.isFinite(pos.top) && !hasBottom;
  if (hasBottom || legacyTop) {
    el.classList.add("positioned");
    const bottom = hasBottom ? pos.bottom : Math.max(window.innerHeight - pos.top - el.offsetHeight, 0);
    const maxLeft = Math.max(window.innerWidth - 120, 0);
    const maxBottom = Math.max(window.innerHeight - 40, 0);
    el.style.left = `${Math.min(Math.max(pos.left, 0), maxLeft)}px`;
    el.style.bottom = `${Math.min(Math.max(bottom, 0), maxBottom)}px`;
    el.style.top = "";
  } else {
    el.classList.remove("positioned");
    el.style.left = "";
    el.style.bottom = "";
    el.style.top = "";
  }
}

function enableDrag(el) {
  let start = null;
  const onMove = ev => {
    if (!start) return;
    const left = Math.min(Math.max(start.left + ev.clientX - start.x, 0), window.innerWidth - 120);
    const bottom = Math.min(Math.max(start.bottom - (ev.clientY - start.y), 0), window.innerHeight - 40);
    el.classList.add("positioned");
    el.style.left = `${left}px`;
    el.style.bottom = `${bottom}px`;
    el.style.top = "";
  };
  const onUp = () => {
    if (!start) return;
    start = null;
    el.classList.remove("dragging");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    const rect = el.getBoundingClientRect();
    __settings.set("moveMenuPos", { left: Math.round(rect.left), bottom: Math.round(window.innerHeight - rect.bottom) });
  };
  el.addEventListener("pointerdown", ev => {
    const head = ev.target.closest(".pkc-mm-head");
    if (!head || ev.button !== 0 || ev.target.closest("button, .pkc-mm-ability")) return;
    ev.preventDefault();
    const rect = el.getBoundingClientRect();
    start = { x: ev.clientX, y: ev.clientY, left: rect.left, bottom: window.innerHeight - rect.bottom };
    el.classList.add("dragging");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
  el.addEventListener("dblclick", ev => {
    if (!ev.target.closest(".pkc-mm-head") || ev.target.closest("button, .pkc-mm-ability")) return;
    __settings.set("moveMenuPos", {});
  });
}

async function useMove(uuid) {
  const item = uuid ? fromUuidSync(uuid) : null;
  if (!item?.isOwner) return;
  if (item.type === "move" && item.parent?.isMoveDisabled?.(item)) {
    ui.notifications.warn(t("MoveBar.DisabledWarn", { move: item.name }));
    return;
  }
  return item.use();
}

export function registerMoveMenu() {
  const refresh = foundry.utils.debounce(() => {
    try { renderMoveMenu(); } catch (err) { console.error(`${MOD} | move menu`, err); }
  }, 60);
  for (const hook of ["controlToken", "updateCombat", "deleteCombat", "createCombatant", "deleteCombatant",
    "updateItem", "createItem", "deleteItem", "updateActor", "canvasReady", "updateToken"]) {
    Hooks.on(hook, refresh);
  }
  Hooks.on("targetToken", user => { if (user === game.user) refresh(); });
  Hooks.once("ready", refresh);
  return refresh;
}

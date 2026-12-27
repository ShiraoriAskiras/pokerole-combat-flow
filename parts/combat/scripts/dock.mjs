import { MOD, setting, isActive, actionInfo, hasPassed, reactionState, t } from "./state.mjs";
import { badgesFor } from "./badges.mjs";
import { endPhaseContext, phaseOrder, phaseStatus, requestEndPhaseTurn, finishEndPhase } from "./endphase.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

const DOCK = "combat-tracker-dock";
let patched = false;

function pokeroleIcons(combatant) {
  const combat = combatant.combat ?? combatant.parent;
  if (!isActive(combat) || !combatant.actor) return [];
  const info = actionInfo(combatant);
  const icons = [];

  for (let i = 0; i < info.max; i++) {
    const used = i < info.used;
    icons.push({
      id: `pkc-action-${i}`,
      icon: used ? "fa-regular fa-circle" : "fa-solid fa-circle",
      color: used ? "#888888" : "#3b82c4",
      enabled: true,
      visible: true
    });
  }

  const reaction = reactionState(combatant, combat);
  const color = reaction === "ready" ? "#f2c94c" : reaction === "used" ? "#d9534f" : "#666666";
  icons.push({ id: "pkc-reaction", icon: "fa-solid fa-bolt", color, enabled: true, visible: true });

  const sys = combatant.actor.system ?? {};
  icons.push({ id: "pkc-clash", icon: "fa-solid fa-c", color: sys.canClash ? "#9fd0ff" : "#555555", enabled: true, visible: true });
  icons.push({ id: "pkc-evade", icon: "fa-solid fa-e", color: sys.canEvade ? "#9fd0ff" : "#555555", enabled: true, visible: true });

  for (const b of badgesFor(combatant.actor, combatant, combat)) {
    icons.push({ id: `pkc-${b.cls.replace(/\s+/g, "-")}-${b.timerId ?? ""}`, icon: b.icon, color: b.color, enabled: true, visible: true });
  }

  if (hasPassed(combatant, combat)) {
    icons.push({ id: "pkc-passed", icon: "fa-solid fa-hand", color: "#cccccc", enabled: true, visible: true });
  }
  return icons;
}

function patchDock(config) {
  if (patched || !config?.CombatantPortrait) return;
  const Base = config.CombatantPortrait;

  class PokerolePortrait extends Base {
    getSystemIcons() {
      const base = super.getSystemIcons();
      if (game.system?.id !== "pokerole" || !setting("dockIcons")) return base;
      let mode = 0;
      try { mode = Number(game.settings.get(DOCK, "showSystemIcons")); } catch (e) { return base; }
      if (!(mode > 0)) return base;

      const icons = [...(this._systemIcons ?? []), ...pokeroleIcons(this.combatant)];
      if (!icons.length) return base;
      const hasPermission = this.hasPermission;
      icons.forEach(icon => {
        if (icon.callback) icon.hasCallback = true;
        icon.visible ??= hasPermission;
      });
      this._systemIcons = icons;
      return {
        resource: mode >= 2 ? icons : null,
        tooltip: mode === 1 || mode === 3 ? icons : null
      };
    }
  }

  config.CombatantPortrait = PokerolePortrait;
  patched = true;
}

export function registerDockIntegration() {
  Hooks.once(`${DOCK}-init`, config => patchDock(config));
}

export function registerDockHooks() {
  if (!patched && CONFIG.combatTrackerDock) patchDock(CONFIG.combatTrackerDock);
  if (!game.modules.get(DOCK)?.active) return;

  const refresh = foundry.utils.debounce(() => {
    if (setting("dockIcons")) ui.combatDock?.updateCombatants?.();
  }, 100);
  Hooks.on("updateCombat", (combat, changes) => {
    if ("turn" in changes || "round" in changes || changes.flags?.[HOST_ID] || changes.flags?.["pokerole-battle-rules"]) refresh();
  });
  const inCombat = (actor) => !!game.combat?.combatants?.some(c => c.actorId === actor.id || c.actor === actor);
  Hooks.on("updateActor", (actor) => { if (inCombat(actor)) refresh(); });

  bindResize();
  const phase = foundry.utils.debounce(() => renderDockPhase(), 50);
  Hooks.on("renderCombatDock", phase);
  Hooks.on("updateCombat", phase);
  Hooks.on("updateActor", (actor) => { if (inCombat(actor)) phase(); });
  Hooks.on("combatDock:playIntroAnimation:finished", phase);
}

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

function pipsHtml(actor) {
  const ac = actor?.system?.actionCount ?? {};
  const max = Number(ac.max ?? 5) || 5;
  const used = Math.min(Number(ac.value ?? 0) || 0, max);
  return Array.from({ length: max }, (_, i) => `<span class="pkc-pip${i < used ? " used" : ""}"></span>`).join("");
}

export function buildPhaseBanner(combat) {
  const ctx = endPhaseContext(combat);
  if (!ctx) return null;
  const trainers = phaseOrder(combat).map(uuid => {
    const actor = fromUuidSync(uuid);
    if (!actor) return "";
    const status = phaseStatus(uuid, combat);
    const icon = status === "done" ? "fa-solid fa-circle-check" : status === "current" ? "fa-solid fa-play" : "fa-regular fa-clock";
    const name = status === "current"
      ? `<div class="pkc-dock-trainer-name"><i class="${icon}"></i> ${esc(actor.name)}</div>` : "";
    const badge = status === "done" ? `<span class="pkc-dock-done"><i class="fa-solid fa-check"></i></span>` : "";
    return `<div class="pkc-dock-trainer ${status}" data-tooltip="${esc(actor.name)}">
      <div class="pkc-dock-img"><img src="${esc(actor.img)}" alt="">${badge}</div>
      ${name}
      <div class="pkc-pips">${pipsHtml(actor)}</div>
    </div>`;
  }).join("");

  const buttons = [];
  if (ctx.current?.canEnd) {
    buttons.push(`<button type="button" data-pkc-dock="end" data-tooltip="${t("EndPhase.EndTrainerTurn")}"><i class="fa-solid fa-forward"></i> ${t("EndPhase.EndShort")}</button>`);
  }
  if (ctx.isGM) {
    buttons.push(`<button type="button" data-pkc-dock="finish" data-tooltip="${t("EndPhase.FinishTooltip")}"><i class="fa-solid fa-flag-checkered"></i></button>`);
  }

  const banner = document.createElement("div");
  banner.className = "pkc-dock-phase";
  banner.innerHTML = `
    <div class="pkc-dock-phase-title" data-tooltip="${t("EndPhase.Short")}">
      <i class="fa-solid fa-right-left"></i>
      <div><div>${t("EndPhase.Compact")}</div><span>${ctx.position}/${ctx.total}</span></div>
    </div>
    <div class="pkc-dock-trainers">${trainers}</div>
    ${buttons.length ? `<div class="pkc-dock-buttons">${buttons.join("")}</div>` : ""}`;
  banner.querySelectorAll("[data-pkc-dock]").forEach(b => b.addEventListener("click", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    if (b.dataset.pkcDock === "end") requestEndPhaseTurn(combat);
    else finishEndPhase(combat);
  }));
  return banner;
}

export function renderDockPhase() {
  const dock = ui.combatDock;
  const el = dock?.element;
  if (!el) return;
  el.querySelectorAll(".pkc-dock-phase").forEach(e => e.remove());
  el.classList.remove("pkc-phase-active");
  if (!setting("dockPhase")) return;

  const combat = dock.combat ?? game.combat;
  const banner = buildPhaseBanner(combat);
  if (!banner) return;
  el.classList.add("pkc-phase-active");
  el.append(banner);
  placeBanner(el, banner);
  requestAnimationFrame(() => placeBanner(el, banner));
  setTimeout(() => placeBanner(el, banner), 450);
}

function placeBanner(el, banner) {
  if (!banner.isConnected) return;
  const host = el.getBoundingClientRect();
  const portraits = [...el.querySelectorAll(".combatant-portrait")]
    .map(p => p.getBoundingClientRect())
    .filter(r => r.width > 0 && r.height > 0);
  const area = portraits.length
    ? {
      top: Math.min(...portraits.map(r => r.top)),
      bottom: Math.max(...portraits.map(r => r.bottom)),
      left: Math.min(...portraits.map(r => r.left)),
      right: Math.max(...portraits.map(r => r.right))
    }
    : el.querySelector("#combatants")?.getBoundingClientRect() ?? host;
  const height = banner.offsetHeight;
  const rowHeight = area.bottom - area.top;
  const top = Math.max(area.top - host.top + (rowHeight - height) / 2, 4);
  const centre = (area.left + area.right) / 2 - host.left;
  banner.style.top = `${Math.round(top)}px`;
  banner.style.left = `${Math.round(centre)}px`;
}

let resizeBound = false;
function bindResize() {
  if (resizeBound) return;
  resizeBound = true;
  window.addEventListener("resize", foundry.utils.debounce(() => {
    const el = ui.combatDock?.element;
    const banner = el?.querySelector(".pkc-dock-phase");
    if (banner) placeBanner(el, banner);
  }, 100));
}

export function dockActive() {
  return !!game.modules.get(DOCK)?.active;
}

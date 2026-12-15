import { MOD, setting, getPass, isActive, actionInfo, hasPassed, reactionState, t } from "./state.mjs";
import { buildBattleContext, dispositionClass } from "./context.mjs";
import { battleActions } from "./actions.mjs";
import { BattleHud } from "./hud.mjs";
import { badgesFor, canAddTimer } from "./badges.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

const PANEL_TEMPLATE = `modules/${HOST_ID}/parts/combat/templates/tracker-panel.hbs`;

function bindActions(container) {
  for (const el of container.querySelectorAll("[data-pkc-action]")) {
    el.addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      const fn = battleActions[el.dataset.pkcAction];
      if (fn) fn(ev, el);
    });
    el.addEventListener("dblclick", ev => ev.stopPropagation());
  }
}

async function renderPanel(root, combat) {
  root.querySelectorAll(".pkc-tracker-panel").forEach(e => e.remove());
  if (!setting("trackerPanel")) return;
  const list = root.querySelector("ol.combat-tracker, .combat-tracker");
  if (!list) return;

  const panel = document.createElement("div");
  panel.className = "pkc-tracker-panel";
  list.before(panel);

  const context = buildBattleContext(combat);
  if (!context.current) {
    panel.remove();
    return;
  }
  let html = await foundry.applications.handlebars.renderTemplate(PANEL_TEMPLATE, context);
  html = html.replaceAll("data-action=", "data-pkc-action=");
  if (!panel.isConnected) return;
  panel.innerHTML = html;
  bindActions(panel);
}

function button(cls, icon, action, tooltip) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.innerHTML = `<i class="${icon}"></i>`;
  b.dataset.pkcAction = action;
  if (tooltip) b.dataset.tooltip = tooltip;
  return b;
}

function badge(cls, icon, tooltip) {
  const s = document.createElement("span");
  s.className = cls;
  s.innerHTML = `<i class="${icon}"></i>`;
  if (tooltip) s.dataset.tooltip = tooltip;
  return s;
}

function enhanceRow(li, c, combat) {
  const info = actionInfo(c);
  const actor = c.actor;

  li.querySelectorAll(".combat-action-counter, .combat-clash, .combat-evade").forEach(e => e.remove());

  li.classList.add("pkc-tracker-row", `pkc-${dispositionClass(c)}`);
  if (hasPassed(c, combat)) li.classList.add("pkc-passed");
  if (info.remaining <= 0) li.classList.add("pkc-exhausted");

  const status = document.createElement("div");
  status.className = "pkc-row-status";
  status.dataset.combatantId = c.id;

  const pipBox = document.createElement("span");
  pipBox.className = "pkc-pips";
  pipBox.dataset.tooltip = t("Tracker.ActionsTooltip", { remaining: info.remaining, max: info.max });
  for (let i = 0; i < info.max; i++) {
    const pip = document.createElement("span");
    pip.className = `pkc-pip${i < info.used ? " used" : ""}`;
    pipBox.append(pip);
  }
  status.append(pipBox);

  const reaction = reactionState(c, combat);
  const reactionTip = t(`HUD.Reaction.${reaction}`) + (c.isOwner ? ` – ${t("HUD.Reaction.click")}` : "");
  status.append(c.isOwner
    ? button(`pkc-reaction ${reaction}`, "fa-solid fa-bolt", "toggleReaction", reactionTip)
    : badge(`pkc-reaction ${reaction}`, "fa-solid fa-bolt", reactionTip));

  const sys = actor?.system ?? {};
  const ce = document.createElement("span");
  ce.className = "pkc-ce";
  ce.innerHTML = `<span class="pkc-ce-badge ${sys.canClash ? "active" : ""}" data-tooltip="${t(sys.canClash ? "Tracker.ClashReady" : "Tracker.ClashUsed")}">C</span>`
    + `<span class="pkc-ce-badge ${sys.canEvade ? "active" : ""}" data-tooltip="${t(sys.canEvade ? "Tracker.EvadeReady" : "Tracker.EvadeUsed")}">E</span>`;
  status.append(ce);

  for (const b of badgesFor(actor, c, combat)) {
    const el = b.clickable ? button(b.cls, b.icon, b.action, b.tooltip) : badge(b.cls, b.icon, b.tooltip);
    if (b.timerId) el.dataset.timerId = b.timerId;
    if (b.text) el.insertAdjacentHTML("beforeend", `<span>${b.text}</span>`);
    status.append(el);
  }
  if (canAddTimer(actor)) {
    const add = button("pkc-badge pkc-add-timer", "fa-solid fa-stopwatch", "addTimer", t("Timer.AddTooltip"));
    add.insertAdjacentHTML("beforeend", '<i class="fa-solid fa-plus pkc-plus"></i>');
    status.append(add);
  }

  const passed = hasPassed(c, combat);
  if (setting("allowPass") && c.isOwner && info.remaining > 0 && !c.isDefeated) {
    status.append(button(`pkc-pass-toggle ${passed ? "active" : ""}`, "fa-solid fa-hand", "togglePass", t("HUD.PassRoundTooltip")));
  } else if (passed) {
    status.append(badge("pkc-pass-toggle placeholder active", "fa-solid fa-hand", t("HUD.LegendPassed")));
  }

  const nameBox = li.querySelector(".token-name");
  const nameEl = nameBox?.querySelector(".name, strong, h4");
  if (nameEl) nameEl.after(status);
  else if (nameBox) nameBox.append(status);
  else li.append(status);
  bindActions(status);

  hideBooleanResource(li);
  arrangeEffects(li, nameBox, actor);
  letRowGrow(li, nameBox);
}

function hideBooleanResource(li) {
  for (const el of li.querySelectorAll(".token-resource")) {
    const text = el.textContent.trim().toLowerCase();
    if (text === "true" || text === "false") el.style.setProperty("display", "none", "important");
  }
}

function letRowGrow(li, nameBox) {
  for (const [prop, value] of [["height", "auto"], ["max-height", "none"], ["block-size", "auto"], ["contain", "none"]]) {
    li.style.setProperty(prop, value, "important");
  }
  if (nameBox) {
    nameBox.style.setProperty("height", "auto", "important");
    nameBox.style.setProperty("max-height", "none", "important");
    nameBox.style.setProperty("overflow", "visible", "important");
  }
  const list = li.parentElement;
  if (list) list.style.setProperty("grid-auto-rows", "auto", "important");
}

const MAX_EFFECT_ICONS = 14;

function collectEffects(actor) {
  const defeatedId = CONFIG.specialStatusEffects?.DEFEATED;
  const SHOW = CONST.ACTIVE_EFFECT_SHOW_ICON ?? {};
  const source = actor?.appliedEffects ?? actor?.temporaryEffects ?? [];
  const seen = new Set();
  const list = [];
  for (const effect of source) {
    if (!effect?.img || effect.disabled) continue;
    if (defeatedId && effect.statuses?.has?.(defeatedId)) continue;
    const show = effect.showIcon;
    if (SHOW.NEVER !== undefined && show === SHOW.NEVER) continue;
    const iconOnly = effect.getFlag?.("pokerole", "iconOnly");
    if (effect.getFlag?.("pokerole", "iconKey") === "ailment:recharge") continue;
    if (!iconOnly && show !== SHOW.ALWAYS && !effect.isTemporary) continue;
    const key = `${effect.img}|${effect.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ img: effect.img, name: effect.name ?? "" });
  }
  return list;
}

function arrangeEffects(li, nameBox, actor) {
  li.querySelectorAll(".pkc-effects").forEach(e => e.remove());
  const effects = collectEffects(actor);
  if (!effects.length) return;

  const line = document.createElement("div");
  line.className = "pkc-effects";
  line.dataset.tooltip = effects.map(e => e.name).filter(Boolean).join(", ");
  effects.slice(0, MAX_EFFECT_ICONS).forEach(e => {
    const img = document.createElement("img");
    img.src = e.img;
    img.alt = e.name;
    line.append(img);
  });
  if (effects.length > MAX_EFFECT_ICONS) {
    const more = document.createElement("span");
    more.className = "pkc-fx-more";
    more.textContent = `+${effects.length - MAX_EFFECT_ICONS}`;
    line.append(more);
  }
  (nameBox ?? li).append(line);
}

export function registerTrackerHooks() {
  Hooks.on("renderCombatTracker", (app, html) => {
    try {
      const root = html instanceof HTMLElement ? html : html?.[0];
      if (!root) return;
      addHudButton(root);
      root.querySelectorAll(".pkc-tracker-panel").forEach(e => e.remove());
      if (!setting("trackerEnhance")) return;
      const combat = app.viewed ?? game.combat;
      if (!isActive(combat)) return;

      addPassLabel(root, combat);
      for (const li of root.querySelectorAll(".combatant[data-combatant-id]")) {
        const c = combat.combatants.get(li.dataset.combatantId);
        if (c?.actor) enhanceRow(li, c, combat);
      }
      renderPanel(root, combat).catch(err => console.error(`${MOD} | tracker panel`, err));
    } catch (err) {
      console.error(`${MOD} | tracker render`, err);
    }
  });
}

function addPassLabel(root, combat) {
  const title = root.querySelector(".encounter-title, .combat-round, h3.encounter, .encounter-controls h3");
  if (!title) return;
  title.querySelectorAll(".pkc-pass-label").forEach(e => e.remove());
  const span = document.createElement("span");
  span.className = "pkc-pass-label";
  span.dataset.tooltip = t("HUD.PassTooltip");
  span.textContent = ` · ${t("HUD.Pass")} ${getPass(combat)}`;
  title.append(span);
}

function addHudButton(root) {
  if (root.querySelector(".pkc-hud-toggle")) return;
  const anchors = root.querySelectorAll('[data-action="rollNPC"], [data-action="rollAll"]');
  const anchor = anchors[anchors.length - 1];
  if (!anchor) return;
  const btn = document.createElement(anchor.tagName === "A" ? "a" : "button");
  if (btn.tagName === "BUTTON") btn.type = "button";
  btn.className = anchor.className;
  btn.classList.remove(...[...btn.classList].filter(c => c.startsWith("fa-") && c !== "fa-solid"));
  btn.classList.add("pkc-hud-toggle", "fa-solid", "fa-up-right-from-square");
  if (anchor.children.length) {
    btn.className = anchor.className + " pkc-hud-toggle";
    btn.innerHTML = '<i class="fa-solid fa-up-right-from-square"></i>';
  }
  btn.dataset.tooltip = t("HUD.Toggle");
  btn.setAttribute("aria-label", t("HUD.Toggle"));
  btn.addEventListener("click", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    BattleHud.toggle();
  });
  anchor.after(btn);
}

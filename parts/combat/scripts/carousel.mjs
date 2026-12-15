import { MOD, setting, getPass, actionInfo, hasPassed, reactionState, canTakeTurn, t } from "./state.mjs";
import { dispositionClass, combatantImg } from "./context.mjs";
import { takesInitiativeTurn } from "./trainers.mjs";
import { inEndPhase } from "./endphase.mjs";
import { buildPhaseBanner } from "./dock.mjs";
import { battleActions } from "./actions.mjs";

const RIPPER = "combat-tracker-dock";
const MAX_PORTRAITS = 12;
let root = null;

function enabled() {
  const mode = setting("ownCarousel");
  if (mode === "off") return false;
  if (mode === "auto") return !game.modules.get(RIPPER)?.active;
  return true;
}

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

function orderedCombatants(combat) {
  const isGM = game.user.isGM;
  const turns = combat.turns.filter(c => isGM || c.visible);
  const idx = Math.max(turns.findIndex(c => c.id === combat.combatant?.id), 0);
  return [...turns.slice(idx), ...turns.slice(0, idx)];
}

function ceHtml(actor) {
  const sys = actor.system ?? {};
  const badge = (key, ready) => `<span class="pkc-cc-cebadge ${ready ? "ready" : "used"}" data-tooltip="${esc(t(`Tracker.${key}${ready ? "Ready" : "Used"}`))}">${key[0]}</span>`;
  return `<span class="pkc-cc-ce">${badge("Clash", !!sys.canClash)}${badge("Evade", !!sys.canEvade)}</span>`;
}

function portraitHtml(c, combat, isCurrent) {
  const info = actionInfo(c);
  const started = combat.started;
  const passed = started && hasPassed(c, combat);
  const exhausted = started && info.remaining <= 0;
  const waiting = started && !c.isDefeated && !isCurrent && (!canTakeTurn(c, combat) || !takesInitiativeTurn(c, combat));
  const reaction = reactionState(c, combat);
  const pips = Array.from({ length: info.max }, (_, i) => `<span class="pkc-pip${i < info.used ? " used" : ""}"></span>`).join("");
  const classes = [
    "pkc-cc-portrait", `disp-${dispositionClass(c)}`,
    isCurrent ? "current" : "", passed ? "passed" : "", exhausted ? "exhausted" : "",
    c.isDefeated ? "defeated" : "", c.hidden ? "hidden" : "", waiting ? "waiting" : ""
  ].filter(Boolean).join(" ");
  const markers = [
    c.isDefeated ? `<span class="pkc-cc-mark defeated"><i class="fa-solid fa-skull"></i></span>` : "",
    passed && !c.isDefeated ? `<span class="pkc-cc-mark passed"><i class="fa-solid fa-hand"></i></span>` : "",
    !c.isDefeated ? `<span class="pkc-cc-bolt ${reaction}"><i class="fa-solid fa-bolt"></i></span>` : "",
    !c.isDefeated && c.actor ? ceHtml(c.actor) : ""
  ].join("");
  const canRoll = c.initiative === null && c.isOwner && !c.isDefeated;
  const initiative = Number.isFinite(c.initiative) ? `<span class="pkc-cc-init">${c.initiative}</span>`
    : canRoll ? `<a class="pkc-cc-roll" data-pkc-cc="roll" data-id="${c.id}" data-tooltip="${esc(t("Carousel.RollInit"))}"><i class="fa-solid fa-dice-d20"></i></a>` : "";
  return `<div class="${classes}" data-combatant-id="${c.id}" data-tooltip="${esc(c.name)}">
    <div class="pkc-cc-img"><img src="${esc(combatantImg(c))}" alt="">${markers}${initiative}</div>
    ${isCurrent ? `<div class="pkc-cc-name">${esc(c.name)}</div>` : ""}
    <div class="pkc-pips">${pips}</div>
  </div>`;
}

export function renderCarousel() {
  const combat = game.combat;
  if (!enabled() || !combat || !combat.turns.length || (!combat.started && !game.user.isGM && !combat.turns.some(c => c.isOwner))) {
    root?.remove();
    root = null;
    return;
  }

  if (!root) {
    root = document.createElement("section");
    root.id = "pkc-carousel";
    document.body.append(root);
    root.addEventListener("click", ev => {
      const btn = ev.target.closest("[data-pkc-cc]");
      if (btn) {
        ev.preventDefault();
        ev.stopPropagation();
        const action = btn.dataset.pkcCc;
        if (action === "roll") {
          const c = game.combat?.combatants.get(btn.dataset.id);
          if (c?.isOwner && c.initiative === null) game.combat.rollInitiative([c.id]);
        }
        else if (action === "start" && game.user.isGM) game.combat?.startCombat();
        else if (action === "end") battleActions.endTurn();
        else if (action === "prev" && game.user.isGM) game.combat?.previousTurn();
        else if (action === "round" && game.user.isGM) battleActions.endRound();
        return;
      }
      const portrait = ev.target.closest(".pkc-cc-portrait");
      if (portrait) battleActions.focus(ev, portrait);
    });
    root.addEventListener("dblclick", ev => {
      const portrait = ev.target.closest(".pkc-cc-portrait");
      const c = portrait ? game.combat?.combatants.get(portrait.dataset.combatantId) : null;
      if (c?.actor?.testUserPermission(game.user, "OBSERVER")) c.actor.sheet.render(true);
    });
  }

  const started = combat.started;
  const phase = started && inEndPhase(combat);
  root.classList.toggle("phase", phase);
  const ordered = orderedCombatants(combat);
  const shown = ordered.slice(0, MAX_PORTRAITS);
  const more = ordered.length - shown.length;
  const current = started ? combat.combatant : null;
  const canEnd = game.user.isGM || !!current?.isOwner;

  root.innerHTML = `
    ${started ? `<div class="pkc-cc-round" data-tooltip="${t("HUD.PassTooltip")}">
      <span class="pkc-cc-round-num">${t("HUD.Round")} ${combat.round}</span>
      <span class="pkc-cc-pass">${t("HUD.Pass")} ${getPass(combat)}</span>
    </div>` : `<div class="pkc-cc-round"><span class="pkc-cc-round-num">${t("Carousel.Prepare")}</span>
      <span class="pkc-cc-pass">${t("Carousel.Rolled", { n: combat.turns.filter(c => c.initiative !== null).length, max: combat.turns.length })}</span></div>`}
    <div class="pkc-cc-track">
      ${shown.map(c => portraitHtml(c, combat, c.id === current?.id)).join("")}
      ${more > 0 ? `<div class="pkc-cc-more">+${more}</div>` : ""}
    </div>
    <div class="pkc-cc-buttons">
      ${!started ? (game.user.isGM ? `<button type="button" data-pkc-cc="start" data-tooltip="${t("Carousel.Start")}"><i class="fa-solid fa-play"></i></button>` : "") : `
      ${game.user.isGM ? `<button type="button" data-pkc-cc="prev" data-tooltip="${t("HUD.PrevTurn")}"><i class="fa-solid fa-backward-step"></i></button>` : ""}
      ${canEnd && !phase ? `<button type="button" data-pkc-cc="end" data-tooltip="${t("HUD.EndTurn")}"><i class="fa-solid fa-forward"></i></button>` : ""}
      ${game.user.isGM ? `<button type="button" data-pkc-cc="round" data-tooltip="${t("HUD.EndRound")}"><i class="fa-solid fa-flag-checkered"></i></button>` : ""}`}
    </div>`;

  if (phase) {
    const banner = buildPhaseBanner(combat);
    if (banner) root.append(banner);
  }
}

export function registerCarousel() {
  const refresh = foundry.utils.debounce(() => {
    try { renderCarousel(); } catch (err) { console.error(`${MOD} | carousel`, err); }
  }, 60);
  for (const hook of ["updateCombat", "createCombat", "deleteCombat", "combatStart", "updateCombatant",
    "createCombatant", "deleteCombatant", "updateActor", "updateToken", "canvasReady"]) {
    Hooks.on(hook, refresh);
  }
  Hooks.once("ready", refresh);
  return refresh;
}

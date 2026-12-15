import { MOD, setting, isActive, t } from "./state.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

const COLLAPSIBLE = new Set(["round", "roundEnd", "endPhase", "statusCheck"]);
const opened = new Set();

function enabled() {
  try { return setting("chatCollapse") !== false; } catch (e) { return true; }
}

function isOld(data) {
  const combat = game.combat;
  if (!isActive(combat)) return true;
  if (data.combatId && data.combatId !== combat.id) return true;
  const round = Number(data.round);
  if (!Number.isFinite(round)) return false;
  return (data.card === "roundEnd" ? round + 1 : round) < combat.round;
}

function apply(message, el) {
  const data = message?.flags?.[HOST_ID];
  if (!data || !COLLAPSIBLE.has(data.card)) return;
  const card = el.querySelector(".pkc-card");
  const title = card?.querySelector(".pkc-card-title");
  if (!card || !title) return;
  const collapsed = enabled() && isOld(data) && !opened.has(message.id);
  card.classList.toggle("pkc-collapsible", enabled() && isOld(data));
  card.classList.toggle("pkc-collapsed", collapsed);
  if (!title.dataset.pkcCollapse) {
    title.dataset.pkcCollapse = "1";
    title.addEventListener("click", ev => {
      if (!card.classList.contains("pkc-collapsible")) return;
      ev.preventDefault();
      if (opened.has(message.id)) opened.delete(message.id); else opened.add(message.id);
      card.classList.toggle("pkc-collapsed", !opened.has(message.id));
    });
  }
  title.dataset.tooltip = card.classList.contains("pkc-collapsible") ? t("Chat.CollapseHint") : "";
}

export function refreshCollapse() {
  for (const el of document.querySelectorAll(".chat-message[data-message-id], li.message[data-message-id]")) {
    const message = game.messages.get(el.dataset.messageId);
    if (message) apply(message, el);
  }
}

export function registerCollapseHooks() {
  Hooks.on("preCreateChatMessage", (message, data) => {
    const flags = data.flags?.[HOST_ID] ?? message.flags?.[HOST_ID];
    if (!flags?.card || !COLLAPSIBLE.has(flags.card) || flags.combatId) return;
    const combat = game.combat;
    if (!combat) return;
    const update = { [`flags.${HOST_ID}.combatId`]: combat.id };
    if (flags.round === undefined) update[`flags.${HOST_ID}.round`] = combat.round;
    message.updateSource(update);
  });

  Hooks.on("renderChatMessageHTML", (message, html) => apply(message, html));

  const refresh = foundry.utils.debounce(refreshCollapse, 50);
  Hooks.on("updateCombat", (combat, changes) => { if ("round" in changes || "active" in changes) refresh(); });
  Hooks.on("deleteCombat", refresh);
  Hooks.on("combatStart", refresh);
}

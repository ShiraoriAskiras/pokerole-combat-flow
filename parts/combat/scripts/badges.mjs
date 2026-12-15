import { setting } from "./state.mjs";
import { rechargeInfo } from "./recharge.mjs";
import { chargeInfo, shieldInfo } from "./moves.mjs";
import { timerInfos } from "./rounds.mjs";
import { trainerBadges } from "./trainers.mjs";

export function badgesFor(actor, combatant = null, combat = game.combat) {
  if (!actor) return [];
  const owner = actor.isOwner;
  const list = [];
  const extra = combatant ? trainerBadges(combatant, combat) : [];

  const rc = rechargeInfo(actor);
  if (rc) list.push({ cls: "pkc-badge pkc-recharge", icon: "fa-solid fa-battery-quarter", color: "#f0883e",
    tooltip: rc.tooltip, action: "removeRecharge", text: rc.multi ? String(rc.count) : "" });

  const ch = chargeInfo(actor);
  if (ch) list.push({ cls: `pkc-badge ${ch.cls}`, icon: ch.icon, color: ch.ready ? "#5ec8ff" : "#3b82c4",
    tooltip: ch.tooltip, action: "cancelCharge", text: "" });

  const sh = shieldInfo(actor);
  if (sh) list.push({ cls: `pkc-badge ${sh.cls}`, icon: sh.icon, color: "#b48cff",
    tooltip: sh.tooltip, action: null, text: "" });

  for (const tm of timerInfos(actor)) {
    list.push({ cls: `pkc-badge pkc-timer${tm.ongoing ? " ongoing" : ""}`,
      icon: tm.ongoing ? "fa-solid fa-fire-flame-curved" : "fa-solid fa-stopwatch",
      color: tm.ongoing ? "#ff6b4a" : "#c9a227",
      tooltip: tm.tooltip, action: "removeTimer", timerId: tm.id, text: String(tm.rounds) });
  }

  try { Hooks.callAll("pokeroleCombatFlow.badges", { actor, combatant, combat, badges: list }); }
  catch (err) { console.warn("pokerole-combat-flow | badges", err); }

  for (const b of list) b.clickable = !!b.action && owner;
  return [...extra, ...list];
}

export function canAddTimer(actor) {
  return setting("timers") && !!actor && game.user.isGM;
}

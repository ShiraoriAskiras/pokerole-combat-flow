import { actsInOwnPokemonTurn } from "./trainers.mjs";
import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("combat");

export const MOD = "pokerole-combat";
export const QUERY_NEXT_TURN = `${MOD}.nextTurn`;

export function setting(key) {
  try {
    return __settings.get(key);
  } catch (e) {
    return undefined;
  }
}

export function getPass(combat) {
  return Number(combat?.getFlag(HOST_ID, "pass")) || 1;
}

export function passKey(combat) {
  return `${combat.round}.${getPass(combat)}`;
}

export function turnKey(combat) {
  return `${combat.round}.${getPass(combat)}.${combat.combatant?.id ?? "none"}`;
}

export function isActive(combat) {
  return !!combat && combat.started && combat.round > 0;
}

export function actionInfo(combatant) {
  const ac = combatant?.actor?.system?.actionCount;
  const max = Number(ac?.max ?? 5) || 5;
  const used = Math.min(Number(ac?.value ?? 0) || 0, max);
  return { used, max, remaining: Math.max(max - used, 0) };
}

export function hasPassed(combatant, combat) {
  const r = combatant?.getFlag(HOST_ID, "passedRound");
  return r !== undefined && r !== null && Number(r) === combat.round;
}

export function canTakeTurn(combatant, combat) {
  if (!combatant.actor) return true;
  if (actionInfo(combatant).remaining <= 0) return false;
  if (hasPassed(combatant, combat)) return false;
  return true;
}

export function reactedThisTurn(combatant, combat) {
  return combatant?.getFlag(HOST_ID, "reactionTurn") === turnKey(combat);
}

export function actionsThisTurn(combatant, combat) {
  const t = combatant?.getFlag(HOST_ID, "turnActs");
  return t?.key === turnKey(combat) ? Number(t.n) || 0 : 0;
}

export function passHadAction(combat, key = passKey(combat)) {
  return combat.combatants.some(c => c.getFlag(HOST_ID, "actedPass") === key);
}

export function combatantsForActor(actor, combat = game.combat) {
  if (!actor || !combat) return [];
  return combat.combatants.filter(c => {
    const a = c.actor;
    if (!a) return false;
    return a === actor || a.uuid === actor.uuid;
  });
}

export function reactionStateForActor(actor, combat = game.combat) {
  if (!isActive(combat)) return null;
  const combatants = combatantsForActor(actor, combat);
  if (!combatants.length) return null;
  const currentId = combat.combatant?.id;
  const isReaction = !combatants.some(c => c.id === currentId) && !actsInOwnPokemonTurn(combatants, combat);
  const used = isReaction && combatants.some(c => reactedThisTurn(c, combat));
  return { isReaction, used, combatants };
}

export function nextActionDifficulty(used) {
  const n = used + 1;
  const labels = ["", "Troublesome", "Challenging", "Hard", "VeryHard", "AlmostImpossible"];
  const label = labels[Math.min(n, 5)] ?? "AlmostImpossible";
  return { successes: n, label: game.i18n.localize(`PKCOMBAT.Difficulty.${label}`) };
}

export function t(key, data) {
  return data ? game.i18n.format(`PKCOMBAT.${key}`, data) : game.i18n.localize(`PKCOMBAT.${key}`);
}

export function reactionState(combatant, combat) {
  if (combatant.isDefeated || actionInfo(combatant).remaining <= 0) {
    return reactedThisTurn(combatant, combat) ? "used" : "none";
  }
  return reactedThisTurn(combatant, combat) ? "used" : "ready";
}

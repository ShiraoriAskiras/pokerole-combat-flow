import { isActive, t } from "./state.mjs";
import { advanceRound, togglePass, toggleReaction } from "./flow.mjs";
import { removeRecharge } from "./recharge.mjs";
import { cancelCharge } from "./moves.mjs";
import { addTimerDialog, removeTimer } from "./rounds.mjs";
import { toggleBattleMode, toggleTrainerPosition, linkTrainerDialog } from "./trainers.mjs";
import { endPhaseApplies, inEndPhase, startEndPhase, finishEndPhase, requestEndPhaseTurn } from "./endphase.mjs";

function combatantFrom(target) {
  const id = target?.closest("[data-combatant-id]")?.dataset.combatantId;
  return id ? game.combat?.combatants.get(id) : null;
}

export const battleActions = {
  async endTurn() {
    const combat = game.combat;
    if (!isActive(combat)) return;
    if (!(game.user.isGM || combat.combatant?.isOwner)) return;
    await combat.nextTurn();
  },

  async pass() {
    const c = game.combat?.combatant;
    if (c) await togglePass(c, { endTurn: true });
  },

  async togglePass(event, target) {
    const c = combatantFrom(target);
    if (c) await togglePass(c, { endTurn: true });
  },

  async toggleReaction(event, target) {
    const c = combatantFrom(target);
    if (c) await toggleReaction(c);
  },

  async removeRecharge(event, target) {
    const c = combatantFrom(target);
    if (c?.actor) await removeRecharge(c.actor);
  },

  async cancelCharge(event, target) {
    const c = combatantFrom(target);
    if (c?.actor) await cancelCharge(c.actor);
  },

  async addTimer(event, target) {
    const c = combatantFrom(target);
    if (c?.actor) await addTimerDialog(c.actor);
  },

  async removeTimer(event, target) {
    const c = combatantFrom(target);
    const id = target?.closest("[data-timer-id]")?.dataset.timerId;
    if (c?.actor && id) await removeTimer(c.actor, id);
  },

  async toggleMode() {
    await toggleBattleMode(game.combat);
  },

  async togglePosition(event, target) {
    const uuid = target?.closest("[data-trainer-uuid]")?.dataset.trainerUuid;
    const actor = uuid ? fromUuidSync(uuid) : combatantFrom(target)?.actor;
    if (actor) await toggleTrainerPosition(actor, game.combat);
  },

  async linkTrainer(event, target) {
    const c = combatantFrom(target);
    if (c) await linkTrainerDialog(c);
  },

  async endTrainerTurn() {
    await requestEndPhaseTurn(game.combat);
  },

  async finishPhase() {
    if (game.user.isGM) await finishEndPhase(game.combat);
  },

  async toggleTrainers() {
    await game.settings.set("pokerole-combat-flow", "trainerListCollapsed", !game.settings.get("pokerole-combat-flow", "trainerListCollapsed"));
  },

  async prevTurn() {
    if (game.user.isGM) await game.combat?.previousTurn();
  },

  async endRound() {
    if (!game.user.isGM) return;
    const combat = game.combat;
    if (!isActive(combat)) return;
    if (inEndPhase(combat)) return finishEndPhase(combat);
    if (endPhaseApplies(combat)) return startEndPhase(combat, "manual");
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Dialog.RoundEndTitle", { round: combat.round }) },
      content: `<p>${t("Dialog.RoundEndContent", { round: combat.round + 1 })}</p>`,
      rejectClose: false
    });
    if (ok) await advanceRound(combat, "manual");
  },

  async focus(event, target) {
    const c = combatantFrom(target);
    const token = c?.token?.object;
    if (!token || !token.visible) return;
    if (token.isOwner) token.control({ releaseOthers: true });
    canvas.animatePan({ x: token.center.x, y: token.center.y, duration: 250 });
  }
};

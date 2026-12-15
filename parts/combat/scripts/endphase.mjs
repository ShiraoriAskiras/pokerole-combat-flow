import { notifyTrainer } from "./notify.mjs";
import { MOD, setting, isActive, t } from "./state.mjs";
import { trainerRules, trainersInCombat, trainerActorOf } from "./trainers.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

export function endPhaseEnabled() {
  return trainerRules() && !!setting("trainerEndPhase");
}

export function inEndPhase(combat) {
  return !!combat && Number(combat.getFlag(HOST_ID, "endPhase")) === combat.round;
}

export function endPhaseApplies(combat) {
  return endPhaseEnabled() && isActive(combat) && trainersInCombat(combat).length > 0;
}

export function phaseOrder(combat) {
  const order = combat?.getFlag(HOST_ID, "endPhaseOrder");
  return Array.isArray(order) ? order : [];
}

export function phaseIndex(combat) {
  return Number(combat?.getFlag(HOST_ID, "endPhaseIndex")) || 0;
}

export function currentPhaseTrainer(combat) {
  if (!inEndPhase(combat)) return null;
  const uuid = phaseOrder(combat)[phaseIndex(combat)];
  return uuid ? fromUuidSync(uuid) : null;
}

export async function startEndPhase(combat, reason = "manual") {
  if (!game.user.isGM || !combat || inEndPhase(combat)) return;
  const order = trainersInCombat(combat).map(e => e.actor.uuid);
  await combat.update({
    [`flags.${HOST_ID}.endPhase`]: combat.round,
    [`flags.${HOST_ID}.endPhaseReason`]: reason,
    [`flags.${HOST_ID}.endPhaseOrder`]: order,
    [`flags.${HOST_ID}.endPhaseIndex`]: 0
  });
  await ChatMessage.implementation.create({
    speaker: { alias: game.i18n.localize("PKCOMBAT.Chat.Speaker") },
    content: `<p>Trainer phase, round ${combat.round}</p>`,
    flags: { [HOST_ID]: { card: "endPhase", round: combat.round, reason } }
  });
}

export function canEndPhaseTurn(user, combat) {
  if (user?.isGM) return true;
  const trainer = currentPhaseTrainer(combat);
  return !!trainer?.testUserPermission(user, "OWNER");
}

export async function advanceEndPhase(combat) {
  if (!game.user.isGM || !inEndPhase(combat)) return;
  const next = phaseIndex(combat) + 1;
  if (next >= phaseOrder(combat).length) {
    await finishEndPhase(combat, { ask: setting("roundEndMode") === "ask" });
    return;
  }
  await combat.setFlag(HOST_ID, "endPhaseIndex", next);
}

export async function requestEndPhaseTurn(combat = game.combat) {
  if (!inEndPhase(combat) || !canEndPhaseTurn(game.user, combat)) return;
  if (game.user.isGM) return advanceEndPhase(combat);
  return combat.nextTurn();
}

let finishing = false;

export async function finishEndPhase(combat, { ask = false } = {}) {
  if (!game.user.isGM || !inEndPhase(combat) || finishing) return false;
  finishing = true;
  try {
    if (ask) {
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: t("EndPhase.FinishTitle", { round: combat.round }) },
        content: `<p>${t("EndPhase.AllReady")}</p><p>${t("Dialog.RoundEndContent", { round: combat.round + 1 })}</p>`,
        rejectClose: false
      });
      if (!ok) return false;
    }
    const { advanceRound } = await import("./flow.mjs");
    await advanceRound(combat, combat.getFlag(HOST_ID, "endPhaseReason") ?? "manual");
    return true;
  } finally {
    finishing = false;
  }
}

export function endPhaseContext(combat) {
  if (!inEndPhase(combat)) return null;
  const order = phaseOrder(combat);
  const index = phaseIndex(combat);
  const trainer = currentPhaseTrainer(combat);
  let current = null;
  if (trainer) {
    const ac = trainer.system?.actionCount ?? {};
    const max = Number(ac.max ?? 5) || 5;
    const used = Math.min(Number(ac.value ?? 0) || 0, max);
    current = {
      uuid: trainer.uuid,
      name: trainer.name,
      img: trainer.img,
      pips: Array.from({ length: max }, (_, i) => ({ used: i < used })),
      remaining: max - used,
      max,
      canEnd: canEndPhaseTurn(game.user, combat)
    };
  }
  const nextUuid = order[index + 1];
  return {
    round: combat.round,
    current,
    position: index + 1,
    total: order.length,
    nextName: nextUuid ? fromUuidSync(nextUuid)?.name ?? null : null,
    isGM: game.user.isGM
  };
}

export function phaseStatus(trainerUuid, combat) {
  const i = phaseOrder(combat).indexOf(trainerUuid);
  if (i < 0) return null;
  const cur = phaseIndex(combat);
  return i < cur ? "done" : i === cur ? "current" : "waiting";
}

export function registerEndPhaseHooks() {
  Hooks.on("updateCombat", (combat, changes) => {
    const f = changes.flags?.[HOST_ID];
    if (!f || !("endPhaseIndex" in f) || game.user.isGM) return;
    notifyTrainer(currentPhaseTrainer(combat), combat);
  });

  Hooks.on("createCombatant", async (combatant) => {
    const combat = combatant.combat ?? combatant.parent;
    if (!game.users.activeGM?.isSelf || !isActive(combat) || !setting("trainerRules")) return;
    const update = { [`flags.${HOST_ID}.switchedIn`]: combat.round };
    const midRound = !inEndPhase(combat) && !!trainerActorOf(combatant, combat);
    if (midRound) update[`flags.${HOST_ID}.passedRound`] = combat.round;
    await combatant.update(update);
    if (midRound) {
      ui.notifications.info(t("EndPhase.SwitchedInMidRound", { name: combatant.name }));
    }
  });

  Hooks.on("updateCombat", async (combat, changes) => {
    if (!("round" in changes) || !game.users.activeGM?.isSelf || !isActive(combat)) return;
    const ids = combat.combatants
      .filter(c => {
        const r = c.getFlag(HOST_ID, "switchedIn");
        return r !== undefined && r !== null && Number(r) < combat.round;
      })
      .map(c => c.id);
    if (!ids.length) return;
    for (const id of ids) await combat.combatants.get(id)?.unsetFlag(HOST_ID, "switchedIn");
    const missing = ids.filter(id => {
      const c = combat.combatants.get(id);
      return c && (c.initiative === null || c.initiative === undefined);
    });
    if (missing.length && setting("switchInitiative")) {
      try { await combat.rollInitiative(missing); } catch (err) { console.error(`${MOD} | switch-in initiative`, err); }
    }
  });
}

export function renderEndPhaseCard(data) {
  const reason = data.reason && data.reason !== "manual"
    ? `<div class="pkc-card-reason">${t(`Reason.${data.reason}`)}</div>` : "";
  return `<div class="pkc-card pkc-card-endphase">
    ${reason}
    <div class="pkc-card-title"><i class="fa-solid fa-right-left"></i> ${t("EndPhase.Title", { round: data.round })}</div>
    <ul class="pkc-endphase-list">
      <li>${t("EndPhase.Switch")}</li>
      <li>${t("EndPhase.Initiative")}</li>
      <li>${t("EndPhase.Fray")}</li>
      <li>${t("EndPhase.Actions")}</li>
    </ul>
    <div class="pkc-card-hint">${t("EndPhase.Order")}</div>
  </div>`;
}

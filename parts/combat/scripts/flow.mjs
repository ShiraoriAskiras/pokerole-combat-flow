import {
  MOD, QUERY_NEXT_TURN, setting, getPass, passKey, turnKey, isActive, canTakeTurn,
  hasPassed, passHadAction, reactionStateForActor, reactedThisTurn, t
} from "./state.mjs";
import { postRoundCard, postReactionWarning } from "./chat.mjs";
import { notifyTurn } from "./notify.mjs";
import {
  chargeCommand, takesInitiativeTurn
} from "./trainers.mjs";
import { endPhaseApplies, inEndPhase, startEndPhase, advanceEndPhase, canEndPhaseTurn } from "./endphase.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

let pendingRoundEndReason = null;
export function consumeRoundEndReason() {
  const r = pendingRoundEndReason;
  pendingRoundEndReason = null;
  return r;
}

export function patchSystem() {
  const CombatCls = CONFIG.Combat.documentClass;
  const ActorCls = CONFIG.Actor.documentClass;

  const originalNextTurn = CombatCls.prototype.nextTurn;
  CombatCls.prototype.nextTurn = async function (...args) {
    if (!setting("smartTurns") || !isActive(this)) return originalNextTurn.apply(this, args);

    if (!game.user.isGM) {
      const gm = game.users.activeGM;
      if (!gm) return originalNextTurn.apply(this, args);
      try {
        await gm.query(QUERY_NEXT_TURN, { combatId: this.id, userId: game.user.id }, { timeout: 30000 });
        return this;
      } catch (err) {
        console.warn(`${MOD} | GM query failed, falling back to system turn order`, err);
        return originalNextTurn.apply(this, args);
      }
    }
    return gmAdvanceTurn(this);
  };

  const originalNextRound = CombatCls.prototype.nextRound;
  CombatCls.prototype.nextRound = async function (...args) {
    if (game.user.isGM && endPhaseApplies(this)) {
      if (!inEndPhase(this)) await startEndPhase(this, "manual");
      else await advanceRound(this, this.getFlag(HOST_ID, "endPhaseReason") ?? "manual");
      return this;
    }
    return originalNextRound.apply(this, args);
  };

  if (typeof ActorCls.prototype.increaseActionCount === "function") {
    const originalIncrease = ActorCls.prototype.increaseActionCount;
    ActorCls.prototype.increaseActionCount = function (...args) {
      const before = Number(this.system?.actionCount?.value ?? 0);
      const max = Number(this.system?.actionCount?.max ?? 5);
      const extra = args[0] ?? {};
      const defensive = ("system.canClash" in extra) || ("system.canEvade" in extra)
        || extra.system?.canClash === false || extra.system?.canEvade === false;
      const result = originalIncrease.apply(this, args);
      if (before < max) {
        setTimeout(() => recordAction(this, { defensive }).catch(err => console.error(`${MOD} |`, err)), 250);
      }
      return result;
    };
  }

  Hooks.on("preUpdateItem", (item, changes) => {
    const used = foundry.utils.getProperty(changes, "system.usedInRound") ?? changes["system.usedInRound"];
    if (used === true && item.parent) recentMoves.set(item.parent.uuid, { id: item.id, time: Date.now() });
  });

  if (typeof ActorCls.prototype.hasAvailableActions === "function") {
    const originalHas = ActorCls.prototype.hasAvailableActions;
    ActorCls.prototype.hasAvailableActions = function (...args) {
      const base = originalHas.apply(this, args);
      if (!base || setting("reactionLimit") !== "block") return base;
      const state = reactionStateForActor(this);
      return !(state?.isReaction && state.used);
    };
  }
}

const recentMoves = new Map();

function recentMoveId(actor) {
  const entry = recentMoves.get(actor.uuid);
  recentMoves.delete(actor.uuid);
  return entry && Date.now() - entry.time < 2000 ? entry.id : null;
}

async function recordAction(actor, { defensive = false } = {}) {
  const combat = game.combat;
  const state = reactionStateForActor(actor, combat);
  if (!state) return;
  const moveId = recentMoveId(actor);

  const pk = passKey(combat);
  const tk = turnKey(combat);
  const mode = setting("reactionLimit");
  let warned = false;

  for (const c of state.combatants) {
    if (!c.isOwner) continue;
    const update = { [`flags.${HOST_ID}.actedPass`]: pk };

    let isReaction = state.isReaction || defensive;
    const acts = c.getFlag(HOST_ID, "turnActs");
    const turnActs = acts?.key === tk ? acts : null;
    if (!isReaction && turnActs?.n > 0 && moveId && turnActs.move && moveId !== turnActs.move) {
      isReaction = true;
    }

    if (isReaction) {
      if (reactedThisTurn(c, combat) && mode !== "off") warned = true;
      update[`flags.${HOST_ID}.reactionTurn`] = tk;
    } else {
      update[`flags.${HOST_ID}.turnActs`] = {
        key: tk,
        n: (turnActs?.n ?? 0) + 1,
        move: turnActs?.move ?? moveId ?? null
      };
    }
    await c.update(update);
  }

  if (warned) {
    ui.notifications.warn(t("Notify.SecondReaction", { name: actor.name }));
    await postReactionWarning(actor, combat);
  }

  await chargeCommand(state.combatants, combat);
}

export async function toggleReaction(combatant) {
  const combat = combatant?.combat ?? combatant?.parent ?? game.combat;
  if (!isActive(combat) || !combatant.isOwner) return;
  const used = reactedThisTurn(combatant, combat);
  await combatant.setFlag(HOST_ID, "reactionTurn", used ? null : turnKey(combat));
}

export async function onNextTurnQuery(data, options) {
  const combat = game.combats.get(data?.combatId);
  if (!combat) return false;
  const user = options?.user ?? game.users.get(data?.userId);
  const allowed = inEndPhase(combat)
    ? canEndPhaseTurn(user, combat)
    : (user?.isGM || combat.combatant?.testUserPermission(user, "OWNER"));
  if (!allowed) return false;
  gmAdvanceTurn(combat, { fromQuery: true }).catch(err => console.error(`${MOD} |`, err));
  return true;
}

async function handleFlinch(actor) {
  if (!actor?.hasAilment?.("flinch")) return false;
  const ac = actor.system.actionCount;
  const speaker = ChatMessage.implementation.getSpeaker({ actor });
  await Promise.all([
    actor.removeAilment("flinch"),
    actor.update({ "system.actionCount.value": Math.min((ac?.value ?? 0) + 1, ac?.max ?? 5) }),
    ChatMessage.implementation.create({ speaker, content: `${actor.name} flinched!` })
  ]);
  return true;
}

export async function gmAdvanceTurn(combat, { fromQuery = false } = {}) {
  const turns = combat.turns;
  if (!turns.length) return combat;

  if (inEndPhase(combat)) {
    await advanceEndPhase(combat);
    return combat;
  }

  const current = combat.turn ?? -1;
  let next = current;
  let wrapped = current < 0;
  let found = null;

  for (let i = 0; i < turns.length; i++) {
    next += 1;
    if (next >= turns.length) {
      next = 0;
      wrapped = true;
    }
    const c = turns[next];
    if (c.isDefeated && combat.settings.skipDefeated) continue;
    if (!canTakeTurn(c, combat)) continue;
    if (!takesInitiativeTurn(c, combat)) continue;
    if (await handleFlinch(c.actor)) continue;
    found = next;
    break;
  }

  const finishedPass = passKey(combat);
  const exhausted = found === null;
  const idle = wrapped && setting("idleRoundEnd") && !passHadAction(combat, finishedPass);

  if ((exhausted || idle) && setting("roundEndMode") !== "off") {
    if (endPhaseApplies(combat)) {
      await startEndPhase(combat, exhausted ? "exhausted" : "idle");
      return combat;
    }
    const ended = await maybeEndRound(combat, exhausted ? "exhausted" : "idle");
    if (ended) return combat;
  }

  if (found === null) {
    found = turns.findIndex(c => !(c.isDefeated && combat.settings.skipDefeated));
    if (found < 0) found = 0;
    wrapped = true;
  }

  const updateData = { round: combat.round, turn: found };
  if (wrapped) updateData[`flags.${HOST_ID}.pass`] = getPass(combat) + 1;
  const updateOptions = { advanceTime: CONFIG.time.turnTime, direction: 1 };
  Hooks.callAll("combatTurn", combat, updateData, updateOptions);
  await combat.update(updateData, updateOptions);
  return combat;
}

async function maybeEndRound(combat, reason, { force = false } = {}) {
  const mode = setting("roundEndMode");
  if (mode === "off" && !force) return false;
  let go = mode === "auto" || mode === "off";
  if (mode === "ask") {
    go = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Dialog.RoundEndTitle", { round: combat.round }) },
      content: `<p>${t(`Reason.${reason}`)}</p><p>${t("Dialog.RoundEndContent", { round: combat.round + 1 })}</p>`,
      rejectClose: false
    });
  }
  if (go) await advanceRound(combat, reason);
  return !!go;
}

export async function advanceRound(combat, reason = "manual") {
  if (!game.user.isGM || !combat) return;
  pendingRoundEndReason = reason;

  if (typeof combat.handleAilmentDamage === "function") await combat.handleAilmentDamage();

  const CoreCombat = foundry.documents?.Combat ?? globalThis.Combat;
  await CoreCombat.prototype.nextRound.call(combat);

  if (combat.getFlag(HOST_ID, "pass") !== 1) await combat.setFlag(HOST_ID, "pass", 1);
  if (combat.getFlag(HOST_ID, "endPhase")) await combat.update({ [`flags.${HOST_ID}.endPhase`]: null, [`flags.${HOST_ID}.endPhaseReason`]: null });

  let automation = true;
  try { automation = game.settings.get("pokerole", "combatResourceAutomation"); } catch (e) {  }
  if (automation && typeof combat.resetActionCounters === "function") combat.resetActionCounters();
}

export async function togglePass(combatant, { endTurn = true } = {}) {
  const combat = combatant?.combat ?? combatant?.parent ?? game.combat;
  if (!isActive(combat) || !combatant.isOwner) return;
  const passed = hasPassed(combatant, combat);
  await combatant.setFlag(HOST_ID, "passedRound", passed ? -1 : combat.round);
  if (!passed && endTurn && combat.combatant?.id === combatant.id) await combat.nextTurn();
}

export function registerFlowHooks() {
  Hooks.on("combatRound", (combat, updateData) => {
    if (game.user.isGM) {
      foundry.utils.setProperty(updateData, `flags.${HOST_ID}.pass`, 1);
      foundry.utils.setProperty(updateData, `flags.${HOST_ID}.endPhase`, null);
    }
  });
  Hooks.on("combatStart", (combat, updateData) => {
    if (game.user.isGM && updateData) foundry.utils.setProperty(updateData, `flags.${HOST_ID}.pass`, 1);
  });

  Hooks.on("updateCombat", (combat, changes) => {
    if ("round" in changes && combat.round > 0 && game.users.activeGM?.isSelf && setting("chatRoundCards")) {
      postRoundCard(combat, consumeRoundEndReason());
    }
    if (("turn" in changes || "round" in changes) && !inEndPhase(combat)) notifyTurn(combat);
  });
}

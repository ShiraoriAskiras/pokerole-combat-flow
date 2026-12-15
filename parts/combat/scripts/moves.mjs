import { MOD, setting, isActive, turnKey, t } from "./state.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

export function shieldsByBattleRules() {
  try {
    return !!game.modules.get("pokerole-battle-rules")?.active && !!game.settings.get("pokerole-battle-rules", "shields_enabled");
  } catch { return false; }
}

export function shieldPenaltyFor(streak) {
  if (streak <= 0) return 0;
  return setting("shieldProgression") === "linear" ? 2 * streak : 2 ** streak;
}

export function shieldState(actor, combat = game.combat) {
  const s = actor?.getFlag(HOST_ID, "shield");
  if (!s || !isActive(combat) || s.combatId !== combat.id) return { usedThisRound: false, penalty: 0, streak: 0 };
  if (s.round === combat.round) {
    return { usedThisRound: true, penalty: shieldPenaltyFor(s.streak - 1), streak: s.streak, nextPenalty: shieldPenaltyFor(s.streak) };
  }
  if (s.round === combat.round - 1) return { usedThisRound: false, penalty: shieldPenaltyFor(s.streak), streak: s.streak };
  return { usedThisRound: false, penalty: 0, streak: 0 };
}

async function recordShieldUse(actor, combat) {
  const s = actor.getFlag(HOST_ID, "shield");
  let streak = 1;
  if (s && s.combatId === combat.id) {
    if (s.round === combat.round) return;
    if (s.round === combat.round - 1) streak = s.streak + 1;
  }
  await actor.setFlag(HOST_ID, "shield", { round: combat.round, streak, combatId: combat.id });
}

export function shieldInfo(actor) {
  if (!setting("shieldMoves") || shieldsByBattleRules()) return null;
  const st = shieldState(actor);
  if (st.usedThisRound) {
    return { icon: "fa-solid fa-shield-halved", cls: "pkc-shield used",
      tooltip: t("Shield.UsedTooltip", { streak: st.streak, next: st.nextPenalty }) };
  }
  if (st.penalty > 0) {
    return { icon: "fa-solid fa-shield-halved", cls: "pkc-shield streak",
      tooltip: t("Shield.StreakTooltip", { streak: st.streak, penalty: st.penalty }) };
  }
  return null;
}

export function getCharging(actor, combat = game.combat) {
  const c = actor?.getFlag(HOST_ID, "charging");
  if (!c || !isActive(combat) || c.combatId !== combat.id) return null;
  return c;
}

export function chargeModeOf(actor, item) {
  const data = { actor, item, mode: "normal", reason: "" };
  try { Hooks.callAll("pokeroleCombatFlow.chargeMode", data); } catch (err) { console.error(`${MOD} | chargeMode`, err); }
  return data;
}

const chargeReady = (c, combat) => c.turn !== turnKey(combat) && (c.count ?? 1) >= (c.need ?? 1);

export function chargeInfo(actor) {
  if (!setting("chargeMoves")) return null;
  const c = getCharging(actor);
  if (!c) return null;
  const ready = chargeReady(c, game.combat);
  return {
    icon: "fa-solid fa-hourglass-half",
    cls: `pkc-charge${ready ? " ready" : ""}`,
    tooltip: t("Charge.Tooltip", { move: c.moveName }) + (actor.isOwner ? ` – ${t("Charge.Click")}` : ""),
    moveName: c.moveName,
    ready
  };
}

export async function cancelCharge(actor) {
  if (!actor?.isOwner) return;
  await actor.setFlag(HOST_ID, "charging", null);
}

export function accuracySucceeded(message) {
  const html = message?.content ?? "";
  const got = html.match(/<b>\s*(\d+)\s+success/i);
  const req = html.match(/\((\d+)\s+success(?:es)?\s+required\)/i);
  if (!got || !req) return true;
  return Number(got[1]) >= Number(req[1]);
}

export async function resolveCard(ItemCls, button) {
  const card = button?.closest(".chat-card");
  if (!card) return {};
  const messageId = card.closest(".message")?.dataset.messageId;
  const message = game.messages.get(messageId);
  const { actor } = await ItemCls._getChatCardActor(card);
  if (!actor) return {};
  const stored = message?.getFlag("pokerole", "itemData");
  const item = actor.items.get(card.dataset.itemId) ?? (stored ? { id: card.dataset.itemId, name: stored.name, system: stored.system } : null);
  return { actor, item, messageId };
}

async function announce(actor, flags, { author } = {}) {
  await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<p>${actor.name}</p>`,
    flags: { [HOST_ID]: flags },
    ...(author ? { author } : {})
  });
}

function ownerUser(actor) {
  const owners = game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER"));
  return owners.find(u => u.active) ?? owners[0] ?? game.user;
}

export function patchMoves() {
  const ItemCls = CONFIG.Item.documentClass;
  if (typeof ItemCls._onChatCardAction !== "function") return;
  const original = ItemCls._onChatCardAction;

  ItemCls._onChatCardAction = async function (event, ...args) {
    const button = event?.currentTarget;
    const action = button?.dataset?.action;
    const combat = game.combat;
    if (!["accuracy", "damage"].includes(action) || !isActive(combat)) return original.call(this, event, ...args);

    let ctx = {};
    try { ctx = await resolveCard(this, button); } catch (e) {  }
    const { actor, item } = ctx;
    const attrs = item?.system?.attributes ?? {};
    const isShield = !!attrs.shieldMove && setting("shieldMoves") && !shieldsByBattleRules();
    const chargeMode = attrs.charge && setting("chargeMoves") ? chargeModeOf(actor, item) : null;
    const isCharge = !!attrs.charge && setting("chargeMoves") && chargeMode?.mode !== "skip";
    if (chargeMode?.mode === "skip" && action === "accuracy" && actor?.isOwner) {
      ui.notifications.info(t("Charge.Skip", { move: item.name, reason: chargeMode.reason }));
    }
    if (!actor?.isOwner || (!isShield && !isCharge)) return original.call(this, event, ...args);

    const lastBefore = game.messages.contents.at(-1)?.id;
    const rolled = () => game.messages.contents.at(-1)?.id !== lastBefore;

    if (action === "accuracy") {
      let penalty = 0;
      let mod = null;
      if (isShield) {
        const st = shieldState(actor, combat);
        if (st.usedThisRound) ui.notifications.warn(t("Shield.AlreadyUsed", { name: actor.name }));
        penalty = st.penalty;
        if (penalty > 0) {
          ui.notifications.info(t("Shield.PenaltyApplied", { name: actor.name, penalty }));
          mod = actor.system?.accuracyMod;
          if (mod) mod.value = (Number(mod.value) || 0) - penalty;
        }
      }
      let result;
      try {
        result = await original.call(this, event, ...args);
      } finally {
        if (mod && penalty > 0) mod.value = (Number(mod.value) || 0) + penalty;
      }
      if (!rolled()) return result;

      try {
        if (isShield) {
          await recordShieldUse(actor, combat);
          if (penalty > 0) await announce(actor, { card: "shield", name: actor.name, move: item.name, penalty });
        }
        if (isCharge) {
          const msg = game.messages.contents.at(-1);
          if (accuracySucceeded(msg)) {
            const need = chargeMode?.mode === "double" ? 2 : 1;
            await actor.setFlag(HOST_ID, "charging", {
              move: item.id ?? null, moveName: item.name, turn: turnKey(combat), round: combat.round, combatId: combat.id,
              count: 1, need
            });
            await announce(actor, { card: "chargeStart", name: actor.name, move: item.name });
            if (need > 1) ui.notifications.info(t("Charge.Double", { move: item.name, reason: chargeMode.reason }));
          }
        }
      } catch (err) {
        console.error(`${MOD} | moves`, err);
      }
      return result;
    }

    if (action === "damage" && isCharge) {
      const charging = getCharging(actor, combat);
      if (!charging) ui.notifications.warn(t("Charge.NotCharged", { move: item.name }));
      else if (charging.turn === turnKey(combat)) ui.notifications.warn(t("Charge.SameTurn", { move: item.name }));
      else if ((charging.count ?? 1) < (charging.need ?? 1)) ui.notifications.warn(t("Charge.StillCharging", { move: item.name }));

      const result = await original.call(this, event, ...args);
      if (!rolled()) return result;
      if (charging && chargeReady(charging, combat)) {
        try {
          await actor.setFlag(HOST_ID, "charging", null);
          if (typeof actor.increaseActionCount === "function") actor.increaseActionCount();
        } catch (err) {
          console.error(`${MOD} | moves`, err);
        }
      }
      return result;
    }

    return original.call(this, event, ...args);
  };
}

export function registerMoveHooks() {
  Hooks.on("updateCombat", async (combat, changes) => {
    if (!("turn" in changes || "round" in changes) || !setting("chargeMoves") || !isActive(combat)) return;
    const actor = combat.combatant?.actor;
    const charging = getCharging(actor, combat);
    if (!charging || charging.turn === turnKey(combat)) return;
    const primaryGM = game.users.activeGM?.isSelf ?? game.user.isGM;
    const stillCharging = (charging.count ?? 1) < (charging.need ?? 1);

    if (primaryGM) {
      try {
        if (stillCharging) {
          await actor.setFlag(HOST_ID, "charging", { ...charging, count: (charging.count ?? 1) + 1, turn: turnKey(combat) });
          if (typeof actor.increaseActionCount === "function") await actor.increaseActionCount();
          await announce(actor, { card: "chargeContinue", name: actor.name, move: charging.moveName });
        } else if (charging.announced !== turnKey(combat)) {
          await actor.setFlag(HOST_ID, "charging", { ...charging, announced: turnKey(combat) });
          await announce(actor, {
            card: "chargeReady", name: actor.name, move: charging.moveName,
            actorId: actor.id, tokenUuid: combat.combatant?.token?.uuid ?? null, itemId: charging.move ?? null
          }, { author: ownerUser(actor).id });
        }
      } catch (err) { console.error(`${MOD} | charge`, err); }
    }
    if (actor.isOwner && !game.user.isGM) {
      ui.notifications.info(t(stillCharging ? "Charge.Continue" : "Charge.Unleash", { name: actor.name, move: charging.moveName }));
    }
  });
}


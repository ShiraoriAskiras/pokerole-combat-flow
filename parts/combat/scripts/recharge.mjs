import { MOD, setting, isActive, t } from "./state.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

export const RECHARGE = "recharge";
export const RECHARGE_ICON = `modules/${HOST_ID}/parts/combat/images/recharge.svg`;
const LEGACY_FLAG = "recharge";

export function registerRechargeCondition() {
  const P = CONFIG.POKEROLE;
  if (!P?.getAilments || P.getAilments.__pkcPatched) return;

  const original = P.getAilments;
  const patched = function (...args) {
    const list = original.apply(this, args);
    if (!list[RECHARGE]) {
      list[RECHARGE] = {
        label: game.i18n.localize("PKCOMBAT.Recharge.Condition"),
        icon: RECHARGE_ICON,
        tint: "#E0782F",
        tooltip: "Recharge",
        volatile: false
      };
    }
    return list;
  };
  patched.__pkcPatched = true;
  P.getAilments = patched;

  if (P.i18n?.ailments) P.i18n.ailments[RECHARGE] = "PKCOMBAT.Recharge.Condition";

  if (Array.isArray(CONFIG.statusEffects) && !CONFIG.statusEffects.some(e => e.id === RECHARGE)) {
    const label = game.i18n.localize("PKCOMBAT.Recharge.Condition");
    CONFIG.statusEffects.push({ id: RECHARGE, label, name: label, icon: RECHARGE_ICON, img: RECHARGE_ICON, tint: "#E0782F", volatile: false });
  }
}

export function registerRechargeSheet() {
  const patchedProtos = new Set();
  for (const typeSheets of Object.values(CONFIG.Actor.sheetClasses ?? {})) {
    for (const entry of Object.values(typeSheets ?? {})) {
      let proto = entry?.cls?.prototype;
      while (proto && !Object.prototype.hasOwnProperty.call(proto, "_populateAilmentList")) proto = Object.getPrototypeOf(proto);
      if (!proto || patchedProtos.has(proto)) continue;
      patchedProtos.add(proto);
      const original = proto._populateAilmentList;
      proto._populateAilmentList = function (context, ...args) {
        const result = original.call(this, context, ...args);
        try {
          if (setting("recharge") && Array.isArray(context?.quickAilmentList) && this.actor?.type !== "trainer") {
            const def = CONFIG.POKEROLE.getAilments()[RECHARGE];
            const list = context.quickAilmentList;
            const entryData = { key: RECHARGE, buttonDisabled: false, ...def };
            const faintedIdx = list.findIndex(a => a.key === "fainted");
            if (faintedIdx >= 0) list.splice(faintedIdx, 0, entryData);
            else list.push(entryData);
          }
        } catch (err) {
          console.error(`${MOD} | recharge sheet`, err);
        }
        return result;
      };
    }
  }

  const HudProto = foundry.applications?.hud?.TokenHUD?.prototype;
  if (HudProto?._getStatusEffectChoices && !HudProto._getStatusEffectChoices.__pkcPatched) {
    const originalChoices = HudProto._getStatusEffectChoices;
    const patchedChoices = function (...args) {
      const choices = originalChoices.apply(this, args) ?? {};
      try {
        const actor = this.object?.actor;
        if (setting("recharge") && actor && actor.type !== "trainer" && !choices[RECHARGE]) {
          const def = CONFIG.POKEROLE.getAilments()[RECHARGE];
          const isActive = !!getRecharge(actor);
          choices[RECHARGE] = {
            id: RECHARGE,
            title: def.label,
            src: def.icon,
            isActive,
            isOverlay: false,
            cssClass: isActive ? "active" : ""
          };
        }
      } catch (err) {
        console.error(`${MOD} | recharge token HUD`, err);
      }
      return choices;
    };
    patchedChoices.__pkcPatched = true;
    HudProto._getStatusEffectChoices = patchedChoices;
  }

  Hooks.on("renderActorSheetV2", (app, html) => {
    const actor = app.actor ?? app.document;
    const r = getRecharge(actor);
    if (!r) return;
    const root = html instanceof HTMLElement ? html : app.element;
    const link = root?.querySelector(`[data-action="removeAilment"][data-ailment="${RECHARGE}"]`);
    const prop = link?.closest("li")?.querySelector(".item-prop");
    if (prop) prop.textContent = describe(r);
  });
}

function legacy(actor) {
  const r = actor?.getFlag?.(HOST_ID, LEGACY_FLAG);
  return r && r.count > 0 ? r : null;
}

export function getRecharge(actor) {
  const a = actor?.system?.ailments?.find?.(x => x.type === RECHARGE);
  if (a) return { ...a, count: Math.max(Number(a.count) || 1, 1), names: a.names ?? [], sources: a.sources ?? [] };
  return legacy(actor);
}

function describe(r) {
  const names = [...new Set(r.names ?? [])].join(", ");
  return t("Recharge.Description", { count: r.count, moves: names || "–" });
}

export function rechargeInfo(actor) {
  if (!setting("recharge")) return null;
  const r = getRecharge(actor);
  if (!r) return null;
  return {
    count: r.count,
    multi: r.count > 1,
    tooltip: t("Recharge.Tooltip", { count: r.count, moves: [...new Set(r.names ?? [])].join(", ") || "?" })
      + (actor.isOwner ? ` – ${t("Recharge.Click")}` : "")
  };
}

async function writeRecharge(actor, data) {
  const ailments = (actor.system.ailments ?? []).filter(a => a.type !== RECHARGE);
  if (data && data.count > 0) ailments.push({ ...data, type: RECHARGE });
  const update = { "system.ailments": ailments };
  if (legacy(actor)) update[`flags.${HOST_ID}.${LEGACY_FLAG}`] = null;
  await actor.update(update);
}

async function addRecharge(actor, item, messageId) {
  const combat = game.combat;
  if (!isActive(combat)) return;
  const current = getRecharge(actor) ?? { count: 0, names: [], sources: [] };
  if (messageId && current.sources?.includes(messageId)) return;
  const data = {
    count: current.count + 1,
    round: combat.round,
    combatId: combat.id,
    names: [...(current.names ?? []), item.name],
    sources: [...(current.sources ?? []), messageId].filter(Boolean).slice(-10)
  };
  await writeRecharge(actor, data);
  await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<p>${actor.name} must recharge</p>`,
    flags: { [HOST_ID]: { card: "rechargeAdd", name: actor.name, move: item.name, count: data.count } }
  });
}

export async function removeRecharge(actor) {
  if (!actor?.isOwner) return;
  const r = getRecharge(actor);
  if (!r) return;
  if (r.count <= 1) await writeRecharge(actor, null);
  else await writeRecharge(actor, { ...r, count: r.count - 1, names: (r.names ?? []).slice(0, -1) });
}

async function consumeRecharge(actor) {
  if (!setting("recharge")) return;
  const combat = game.combat;
  const r = getRecharge(actor);
  if (!r || !isActive(combat)) return;
  const due = !r.round || r.combatId !== combat.id || r.round < combat.round;
  if (!due) return;

  const max = Number(actor.system?.actionCount?.max ?? 5);
  const n = Math.min(r.count, max);
  const update = {
    "system.actionCount.value": n,
    "system.ailments": (actor.system.ailments ?? []).filter(a => a.type !== RECHARGE)
  };
  if (legacy(actor)) update[`flags.${HOST_ID}.${LEGACY_FLAG}`] = null;
  await actor.update(update);
  await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<p>${actor.name} recharges (${n})</p>`,
    flags: { [HOST_ID]: { card: "rechargeSpent", name: actor.name, count: n, moves: [...new Set(r.names ?? [])].join(", ") } }
  });
}

export function patchRecharge() {
  const ItemCls = CONFIG.Item.documentClass;
  const ActorCls = CONFIG.Actor.documentClass;

  if (typeof ActorCls.prototype.applyAilment === "function") {
    const originalApply = ActorCls.prototype.applyAilment;
    ActorCls.prototype.applyAilment = async function (type, options, ...rest) {
      if (type === RECHARGE && !(options?.count > 0)) {
        const combat = game.combat;
        const current = getRecharge(this);
        options = {
          ...options,
          count: (current?.count ?? 0) + 1,
          names: current?.names ?? [],
          sources: current?.sources ?? [],
          round: isActive(combat) ? combat.round : null,
          combatId: isActive(combat) ? combat.id : null
        };
      }
      return originalApply.call(this, type, options, ...rest);
    };
  }

  if (typeof ItemCls._onChatCardAction === "function") {
    const original = ItemCls._onChatCardAction;
    ItemCls._onChatCardAction = async function (event, ...args) {
      const button = event?.currentTarget;
      const isDamage = button?.dataset?.action === "damage";
      const lastBefore = game.messages.contents.at(-1)?.id;
      const result = await original.call(this, event, ...args);
      if (!isDamage || !setting("recharge")) return result;
      try {
        const card = button.closest(".chat-card");
        const messageId = card?.closest(".message")?.dataset.messageId;
        const message = game.messages.get(messageId);
        const { actor } = await this._getChatCardActor(card);
        if (!actor?.isOwner) return result;
        const stored = message?.getFlag("pokerole", "itemData");
        const item = actor.items.get(card.dataset.itemId) ?? (stored ? { name: stored.name, system: stored.system } : null);
        if (!item?.system?.attributes?.mustRecharge) return result;
        if (game.messages.contents.at(-1)?.id === lastBefore) return result;
        await addRecharge(actor, item, messageId);
      } catch (err) {
        console.error(`${MOD} | recharge`, err);
      }
      return result;
    };
  }

  if (typeof ActorCls.prototype.resetRoundBasedResources === "function") {
    const originalReset = ActorCls.prototype.resetRoundBasedResources;
    ActorCls.prototype.resetRoundBasedResources = async function (...args) {
      const result = await originalReset.apply(this, args);
      try {
        await consumeRecharge(this);
      } catch (err) {
        console.error(`${MOD} | recharge`, err);
      }
      return result;
    };
  }
}

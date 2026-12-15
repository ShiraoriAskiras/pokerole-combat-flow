import { MOD, setting, t } from "./state.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

let pending = null;

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

function enabled() {
  try { return setting("damageUndo") !== false; } catch (e) { return true; }
}

async function resolveTarget(ref) {
  const token = ref.tokenUuid ? await fromUuid(ref.tokenUuid) : null;
  const actor = token?.actor ?? (ref.actorId ? game.actors.get(ref.actorId) : null);
  return { token, actor };
}

function resolveTargetSync(ref) {
  const token = ref.tokenUuid ? fromUuidSync(ref.tokenUuid) : null;
  const actor = token?.actor ?? (ref.actorId ? game.actors.get(ref.actorId) : null);
  return { token, actor };
}

function hasFainted(actor) {
  return (actor?.system?.ailments ?? []).some(a => a.type === "fainted");
}

function snapshot(refs) {
  const entries = [];
  for (const u of refs ?? []) {
    const { token, actor } = resolveTargetSync(u);
    if (!actor) continue;
    entries.push({
      tokenUuid: token?.uuid ?? null,
      actorId: actor.id,
      name: token?.name ?? actor.name,
      oldHp: Number(actor.system?.hp?.value ?? 0),
      hadFainted: hasFainted(actor),
      damage: u.damage === undefined || u.damage === null ? null : Math.max(0, Number(u.damage) || 0),
      pain: actor.system?.painPenalty ?? "none"
    });
  }
  return entries;
}

function finalize(entry, content) {
  let damage = entry.damage;
  if (damage === null) {
    const m = String(content).match(/Applied\s+(\d+)\s+damage/i);
    damage = m ? Number(m[1]) : 0;
  }
  const newHp = Math.max(entry.oldHp - damage, 0);
  return {
    tokenUuid: entry.tokenUuid, actorId: entry.actorId, name: entry.name,
    applied: entry.oldHp - newHp,
    faintedAdded: entry.oldHp > 0 && newHp === 0 && !entry.hadFainted,
    pain: entry.pain
  };
}

function canUndo(message, data) {
  if (!data || data.undone) return false;
  if (!game.user.isGM && message.author?.id !== game.user.id) return false;
  return data.targets.every(ref => {
    const { token, actor } = resolveTargetSync(ref);
    if (!actor) return false;
    return (!token || token.canUserModify(game.user, "update")) && actor.canUserModify(game.user, "update");
  });
}

async function undo(message) {
  const data = message.getFlag(HOST_ID, "undo");
  if (!data || data.undone) return;
  const names = [];
  for (const ref of data.targets) {
    const { actor } = await resolveTarget(ref);
    if (!actor) continue;
    const max = Number(actor.system?.hp?.max ?? 0);
    const now = Number(actor.system?.hp?.value ?? 0);
    const hp = max > 0 ? Math.min(max, now + ref.applied) : now + ref.applied;
    const update = { "system.hp.value": hp };
    if (ref.pain && actor.system?.painPenalty !== ref.pain) update["system.painPenalty"] = ref.pain;
    await actor.update(update, { pkcUndo: true });
    if (ref.faintedAdded && hp > 0 && hasFainted(actor)) {
      try { await actor.removeAilment("fainted"); } catch (err) { console.warn(`${MOD} | undo faint`, err); }
    }
    names.push(ref.name);
  }
  await message.setFlag(HOST_ID, "undo", { ...data, undone: true, by: game.user.name });
}

function onApplyDamageCapture(event) {
  const button = event.target?.closest?.('button.chat-action[data-action="applyDamage"], button.chat-action[data-action="recoil"]');
  if (!button || !enabled()) return;
  try {
    const refs = button.dataset.action === "recoil"
      ? [{ tokenUuid: button.dataset.tokenUuid ?? null, actorId: button.dataset.actorId ?? null, damage: null }]
      : JSON.parse(button.dataset.damageUpdates ?? "[]");
    pending = { targets: snapshot(refs), time: Date.now() };
  } catch (err) {
    pending = null;
  }
}

export function registerUndoHooks() {
  document.addEventListener("click", onApplyDamageCapture, true);

  Hooks.on("preCreateChatMessage", (message, data, options, userId) => {
    if (!pending || userId !== game.user.id) return;
    if (Date.now() - pending.time > 15000) { pending = null; return; }
    const content = String(data.content ?? message.content ?? "");
    if (!/Applied\s+\d+\s+damage/i.test(content)) return;
    const targets = pending.targets.map(e => finalize(e, content)).filter(e => e.applied > 0 || e.faintedAdded);
    pending = null;
    if (!targets.length) return;
    message.updateSource({ [`flags.${HOST_ID}.undo`]: { targets, undone: false } });
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    const data = message.flags?.[HOST_ID]?.undo;
    if (!data) return;
    const content = html.querySelector(".message-content");
    if (!content) return;
    const line = [...content.querySelectorAll("p")].find(p => /Applied\s+\d+\s+damage/i.test(p.textContent ?? ""))
      ?? content.querySelector("p") ?? content;
    let el;
    if (data.undone) {
      el = document.createElement("i");
      el.className = "fa-solid fa-rotate-left pkc-undo-icon done";
      el.dataset.tooltip = t("Undo.Done", { name: data.by ?? "" });
      line.classList?.add("pkc-undone-line");
    } else if (canUndo(message, data)) {
      el = document.createElement("a");
      el.className = "pkc-undo-icon";
      el.innerHTML = `<i class="fa-solid fa-rotate-left"></i>`;
      const sum = data.targets.map(e => `${e.name}: +${e.applied}`).join(", ");
      el.dataset.tooltip = `${t("Undo.Button")} – ${t("Undo.Tooltip", { list: sum })}`;
      el.addEventListener("click", async ev => {
        ev.preventDefault();
        if (el.dataset.busy) return;
        el.dataset.busy = "1";
        try {
          await undo(message);
        } catch (err) {
          console.error(`${MOD} | undo`, err);
          ui.notifications.error(t("Undo.Failed"));
          delete el.dataset.busy;
        }
      });
    } else {
      return;
    }
    line.append(" ", el);
  });
}

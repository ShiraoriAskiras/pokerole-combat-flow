import { MOD } from "./state.mjs";
import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("combat");

const CATEGORY_ICONS = {
  physical: "fa-solid fa-hand-fist",
  special: "fa-solid fa-wand-magic-sparkles",
  support: "fa-solid fa-circle-half-stroke"
};

function categoryIcon(category) {
  const key = String(category ?? "").split("/")[0];
  return CATEGORY_ICONS[key] ?? "fa-solid fa-circle";
}

function localizeType(type) {
  const key = CONFIG.POKEROLE?.i18n?.types?.[type];
  return key ? game.i18n.localize(key) : type;
}

function plain(html, max = 220) {
  const div = document.createElement("div");
  div.innerHTML = html ?? "";
  const text = (div.textContent ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function moveBarFor(actor) {
  let enabled = true;
  try { enabled = __settings.get("moveBar"); } catch (e) {  }
  if (!enabled || !actor?.isOwner || actor.type === "trainer") return null;

  const moves = actor.items
    .filter(i => i.type === "move" && i.system?.learned && i.system?.rank !== "maneuver")
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  if (!moves.length) return null;

  return moves.map(move => {
    const sys = move.system ?? {};
    const attrs = sys.attributes ?? {};
    const reaction = Math.max(Number(attrs.reactionMove) || 0, Number(attrs.lateReactionMove) || 0);
    let pool = null;
    try { pool = actor.getAccuracyPoolForMove?.(move); } catch (e) { pool = null; }
    const disabled = (() => { try { return !!actor.isMoveDisabled?.(move); } catch (e) { return false; } })();
    const used = !!sys.usedInRound;
    const parts = [
      move.name,
      `${localizeType(sys.type)} · ${game.i18n.localize(`PKCOMBAT.MoveBar.Category.${String(sys.category ?? "").split("/")[0]}`)}`
        + (sys.power ? ` · ${game.i18n.localize("PKCOMBAT.MoveBar.Power")} ${sys.power}` : ""),
      Number.isFinite(pool) ? game.i18n.format("PKCOMBAT.MoveBar.Accuracy", { dice: pool })
        + (attrs.accuracyReduction ? ` (−${attrs.accuracyReduction})` : "") : null,
      reaction ? game.i18n.format("PKCOMBAT.MoveBar.Reaction", { n: reaction }) : null,
      used ? game.i18n.localize("PKCOMBAT.MoveBar.Used") : null,
      disabled ? game.i18n.localize("PKCOMBAT.MoveBar.Disabled") : null,
      plain(sys.effect)
    ].filter(Boolean);
    return {
      uuid: move.uuid,
      name: move.name,
      type: sys.type ?? "none",
      icon: categoryIcon(sys.category),
      used,
      disabled,
      reaction,
      tooltip: parts.join(" — ")
    };
  });
}

export async function useMove(uuid) {
  const item = uuid ? fromUuidSync(uuid) : null;
  if (!item?.isOwner) return;
  if (item.parent?.isMoveDisabled?.(item)) {
    ui.notifications.warn(game.i18n.format("PKCOMBAT.MoveBar.DisabledWarn", { move: item.name }));
    return;
  }
  return item.use();
}

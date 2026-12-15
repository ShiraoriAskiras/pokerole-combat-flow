import {
  setting, getPass, isActive, actionInfo, hasPassed, canTakeTurn, reactionState,
  actionsThisTurn, nextActionDifficulty, t
} from "./state.mjs";
import { badgesFor, canAddTimer } from "./badges.mjs";
import { chargeInfo, shieldState } from "./moves.mjs";
import {
  battleMode, trainerRules, takesInitiativeTurn, isTrainer, commandNote, trainerPanel, trainerActorOf
} from "./trainers.mjs";
import { endPhaseContext, phaseStatus, inEndPhase } from "./endphase.mjs";

function pips(info) {
  return Array.from({ length: info.max }, (_, i) => ({ used: i < info.used }));
}

export function dispositionClass(combatant) {
  const d = combatant.token?.disposition;
  const D = CONST.TOKEN_DISPOSITIONS;
  if (d === D.FRIENDLY) return "friendly";
  if (d === D.HOSTILE) return "hostile";
  if (d === D.SECRET) return "secret";
  return "neutral";
}

function isSpritesheet(c) {
  const read = (flags) => flags?.["dylans-animated-tokens"]?.spritesheet ?? flags?.["pokemon-assets"]?.spritesheet;
  const own = read(c.token?.flags);
  if (own !== undefined) return !!own;
  return !!read(c.actor?.prototypeToken?.flags);
}

export function combatantImg(c) {
  const actorImg = c.actor?.img;
  const tokenImg = c.token?.texture?.src ?? c.img;
  const hasActorImg = actorImg && !actorImg.includes("mystery-man");
  let mode = "auto";
  try { mode = setting("portraitSource") ?? "auto"; } catch (e) {  }
  if (mode === "actor" && hasActorImg) return actorImg;
  if (mode === "token") return tokenImg ?? actorImg;
  if (hasActorImg && isSpritesheet(c)) return actorImg;
  return tokenImg ?? actorImg;
}

export function buildBattleContext(combat = game.combat) {
  const isGM = game.user.isGM;
  if (!isActive(combat)) return { hasCombat: false, isGM, notStarted: !!combat };

  const current = combat.combatant;
  const allowPass = setting("allowPass");
  const ordered = [...combat.turns];

  let nextName = null;
  const idx = combat.turn ?? 0;
  for (let i = 1; i <= ordered.length; i++) {
    const c = ordered[(idx + i) % ordered.length];
    if (c.isDefeated && combat.settings.skipDefeated) continue;
    if (!canTakeTurn(c, combat)) continue;
    if (!takesInitiativeTurn(c, combat)) continue;
    if (!c.visible) continue;
    nextName = c.id === current?.id ? null : c.name;
    break;
  }

  const rows = [];
  for (const c of ordered) {
    if (!isGM && !c.visible) continue;
    const info = actionInfo(c);
    const reaction = reactionState(c, combat);
    rows.push({
      id: c.id,
      name: c.name,
      img: combatantImg(c),
      isCurrent: c.id === current?.id,
      hidden: c.hidden,
      defeated: c.isDefeated,
      passed: hasPassed(c, combat),
      exhausted: info.remaining <= 0,
      pips: pips(info),
      remaining: info.remaining,
      max: info.max,
      reaction,
      reactionTooltip: t(`HUD.Reaction.${reaction}`) + (c.isOwner ? ` – ${t("HUD.Reaction.click")}` : ""),
      canEdit: c.isOwner,
      badges: badgesFor(c.actor, c, combat),
      canAddTimer: canAddTimer(c.actor),
      disposition: dispositionClass(c),
      canToggle: allowPass && c.isOwner && info.remaining > 0 && !c.isDefeated
    });
  }

  let currentData = null;
  if (current && (isGM || current.visible)) {
    const info = actionInfo(current);
    const diff = nextActionDifficulty(info.used);
    const reaction = reactionState(current, combat);
    currentData = {
      id: current.id,
      name: current.name,
      img: combatantImg(current),
      pips: pips(info),
      remaining: info.remaining,
      max: info.max,
      exhausted: info.remaining <= 0,
      nextSuccesses: diff.successes,
      nextLabel: diff.label,
      turnActions: actionsThisTurn(current, combat),
      reaction,
      reactionTooltip: t(`HUD.Reaction.${reaction}`),
      badges: badgesFor(current.actor, current, combat),
      commandNote: commandNote(current, combat),
      canAddTimer: canAddTimer(current.actor),
      unleash: (() => { const ch = chargeInfo(current.actor); return ch?.ready ? ch.moveName : null; })(),
      shieldPenalty: shieldState(current.actor, combat).penalty,
      canEnd: isGM || current.isOwner,
      canPass: allowPass && (isGM || current.isOwner) && info.remaining > 0,
      passed: hasPassed(current, combat)
    };
  }

  let mode = null;
  if (trainerRules()) {
    const m = battleMode(combat);
    mode = {
      key: m,
      label: t(`Mode.${m}`),
      icon: m === "wild" ? "fa-solid fa-tree" : "fa-solid fa-scale-balanced",
      tooltip: t(`Mode.${m}Tooltip`) + (isGM ? ` – ${t("Mode.Toggle")}` : ""),
      canToggle: isGM
    };
  }

  return {
    hasCombat: true, isGM, round: combat.round, pass: getPass(combat), current: currentData, nextName, rows, mode,
    trainers: (() => {
      const activeTrainer = current ? trainerActorOf(current, combat)?.uuid : null;
      return trainerPanel(combat).map(tr => {
        tr.commanding = tr.uuid === activeTrainer;
        if (!inEndPhase(combat)) return tr;
        const status = phaseStatus(tr.uuid, combat);
        return { ...tr, phase: true, phaseStatus: status, phaseCurrent: status === "current", phaseDone: status === "done" };
      });
    })(),
    trainerCompact: setting("trainerListStyle") !== "list",
    trainersCollapsed: !!setting("trainerListCollapsed") && !inEndPhase(combat),
    endPhase: endPhaseContext(combat)
  };
}


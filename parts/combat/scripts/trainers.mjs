import { MOD, setting, isActive, actionInfo, hasPassed, t } from "./state.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

export function trainerRules() {
  return !!setting("trainerRules");
}

export function battleMode(combat = game.combat) {
  return combat?.getFlag(HOST_ID, "mode") ?? setting("defaultBattleMode") ?? "official";
}

const isTrainerActor = a => a?.type === "trainer";

let __teamIdx = null;
function __teamIndex() {
  if (__teamIdx) return __teamIdx;
  __teamIdx = new Map();
  for (const a of game.actors ?? []) {
    if (a?.type !== "trainer" || !Array.isArray(a.system?.team)) continue;
    for (const u of a.system.team) {
      const list = __teamIdx.get(u);
      if (list) list.push(a); else __teamIdx.set(u, [a]);
    }
  }
  return __teamIdx;
}
const __teamReset = () => { __teamIdx = null; };
Hooks.on("createActor", __teamReset);
Hooks.on("deleteActor", __teamReset);
Hooks.on("updateActor", (a, ch) => { if ("type" in ch || foundry.utils.hasProperty(ch, "system.team")) __teamIdx = null; });


export function isTrainer(combatant) {
  return isTrainerActor(combatant?.actor);
}

function resolveActor(ref) {
  if (!ref) return null;
  try {
    const doc = ref.includes(".") ? fromUuidSync(ref) : game.actors.get(ref);
    if (doc?.documentName === "Actor") return doc;
    if (doc?.actor) return doc.actor;
  } catch (e) {  }
  return null;
}

export function trainerActorOf(pokemon, combat = pokemon?.combat ?? game.combat) {
  if (!pokemon || isTrainer(pokemon)) return null;
  const actor = pokemon.actor;
  if (!actor) return null;

  const manual = pokemon.getFlag(HOST_ID, "trainer");
  if (manual === "none") return null;
  if (manual) {
    const byCombatant = combat?.combatants.get(manual)?.actor;
    const linked = byCombatant ?? resolveActor(manual);
    if (isTrainerActor(linked)) return linked;
  }

  const col = game.modules.get("pokerole-collection");
  if (col?.active && typeof col.api?.trainerOf === "function") {
    const t = col.api.trainerOf(actor);
    return isTrainerActor(t) ? t : null;
  }

  const assetsRef = actor.flags?.["pokemon-assets"]?.trainerId ?? actor.baseActor?.flags?.["pokemon-assets"]?.trainerId;
  const byAssets = resolveActor(assetsRef);
  if (isTrainerActor(byAssets)) return byAssets;

  const uuids = new Set([actor.uuid, actor.baseActor?.uuid].filter(Boolean));
  const byTeam = [...uuids].map(u => __teamIndex().get(u)?.[0]).find(Boolean);
  if (byTeam) return byTeam;

  for (const user of game.users) {
    if (user.isGM || !isTrainerActor(user.character)) continue;
    if (actor.testUserPermission(user, "OWNER")) return user.character;
  }
  return null;
}

export function trainerCombatant(trainerActor, combat = game.combat) {
  if (!trainerActor || !combat) return null;
  return combat.combatants.find(c => isTrainer(c)
    && (c.actor === trainerActor || c.actor?.id === trainerActor.id || c.actor?.baseActor?.id === trainerActor.id)) ?? null;
}

export function trainerOf(pokemon, combat = pokemon?.combat ?? game.combat) {
  return trainerCombatant(trainerActorOf(pokemon, combat), combat);
}

export function trainersInCombat(combat = game.combat) {
  if (!combat) return [];
  const map = new Map();
  const entry = actor => {
    const key = actor.uuid;
    if (!map.has(key)) map.set(key, { actor, combatant: trainerCombatant(actor, combat), pokemon: [] });
    return map.get(key);
  };
  for (const c of (combat.turns?.length ? combat.turns : combat.combatants)) {
    if (isTrainer(c)) entry(c.actor);
    else {
      const trainer = trainerActorOf(c, combat);
      if (trainer) entry(trainer).pokemon.push(c);
    }
  }
  return [...map.values()];
}

export function positionOf(trainerActor, combat = game.combat) {
  if (!trainerActor) return null;
  if (battleMode(combat) === "official") return "area";
  const p = trainerActor.getFlag(HOST_ID, "position");
  return p?.combatId === combat?.id && p.value === "fray" ? "fray" : "area";
}

export function trainerPosition(combatant, combat = combatant?.combat ?? game.combat) {
  return isTrainer(combatant) ? positionOf(combatant.actor, combat) : null;
}

export async function toggleTrainerPosition(trainerActor, combat = game.combat) {
  if (!trainerActor?.isOwner || !combat) return;
  if (battleMode(combat) === "official") {
    ui.notifications.info(t("Trainer.OfficialAreaOnly"));
    return;
  }
  const next = positionOf(trainerActor, combat) === "fray" ? "area" : "fray";
  await trainerActor.setFlag(HOST_ID, "position", { combatId: combat.id, value: next });
}

export function isAreaTrainer(combatant, combat) {
  return trainerRules() && !!setting("trainerEndPhase") && trainerPosition(combatant, combat) === "area";
}

export function takesInitiativeTurn(combatant, combat) {
  return !isAreaTrainer(combatant, combat);
}

export function actsInOwnPokemonTurn(actorCombatants, combat) {
  const current = combat.combatant;
  if (!current) return false;
  const trainer = trainerActorOf(current, combat);
  if (!trainer) return false;
  return actorCombatants.some(c => isAreaTrainer(c, combat) && (c.actor === trainer || c.actor?.id === trainer.id));
}

function actorActions(actor) {
  const ac = actor?.system?.actionCount;
  const max = Number(ac?.max ?? 5) || 5;
  const used = Math.min(Number(ac?.value ?? 0) || 0, max);
  return { used, max, remaining: Math.max(max - used, 0) };
}

export async function chargeCommand(pokemonCombatants, combat) {
  if (!trainerRules() || battleMode(combat) !== "wild") return;
  const charged = new Set();
  for (const p of pokemonCombatants) {
    if (isTrainer(p)) continue;
    const trainer = trainerActorOf(p, combat);
    if (!trainer || charged.has(trainer.uuid) || positionOf(trainer, combat) !== "fray") continue;
    charged.add(trainer.uuid);
    const info = actorActions(trainer);
    if (info.remaining <= 0) {
      ui.notifications.warn(t("Trainer.NoCommandLeft", { trainer: trainer.name, pokemon: p.name }));
      continue;
    }
    if (!trainer.isOwner) {
      ui.notifications.warn(t("Trainer.CommandNoPermission", { trainer: trainer.name }));
      continue;
    }
    await trainer.update({ "system.actionCount.value": info.used + 1 });
  }
}

export async function resetOffFieldTrainers(combat) {
  if (!trainerRules() || !combat) return;
  for (const { actor, combatant } of trainersInCombat(combat)) {
    if (combatant || !actor.isOwner) continue;
    if (typeof actor.resetRoundBasedResources === "function") await actor.resetRoundBasedResources();
    else await actor.update({ "system.actionCount.value": 0 });
  }
}

export function patchTrainerReset() {
  const CombatCls = CONFIG.Combat.documentClass;
  if (typeof CombatCls.prototype.resetActionCounters !== "function") return;
  const original = CombatCls.prototype.resetActionCounters;
  CombatCls.prototype.resetActionCounters = function (...args) {
    const result = original.apply(this, args);
    resetOffFieldTrainers(this).catch(err => console.error(`${MOD} | trainer reset`, err));
    return result;
  };
}

export async function toggleBattleMode(combat = game.combat) {
  if (!game.user.isGM || !combat) return;
  await combat.setFlag(HOST_ID, "mode", battleMode(combat) === "wild" ? "official" : "wild");
}

export async function linkTrainerDialog(pokemon) {
  if (!game.user.isGM || !pokemon) return;
  const current = pokemon.getFlag(HOST_ID, "trainer") ?? "";
  const trainers = game.actors.filter(a => isTrainerActor(a)).sort((a, b) => a.name.localeCompare(b.name));
  const options = [
    `<option value="" ${current === "" ? "selected" : ""}>${t("Trainer.LinkAuto")}</option>`,
    `<option value="none" ${current === "none" ? "selected" : ""}>${t("Trainer.LinkNone")}</option>`,
    ...trainers.map(a => `<option value="${a.uuid}" ${current === a.uuid ? "selected" : ""}>${Handlebars.escapeExpression(a.name)}</option>`)
  ].join("");
  const data = await foundry.applications.api.DialogV2.wait({
    window: { title: t("Trainer.LinkTitle", { name: pokemon.name }) },
    classes: ["standard-form"],
    content: `<div class="form-group"><label>${t("Trainer.LinkLabel")}</label><select name="trainer">${options}</select></div>`,
    buttons: [{
      action: "ok", label: t("Trainer.LinkSave"), default: true,
      callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object
    }],
    rejectClose: false
  });
  if (!data) return;
  await pokemon.setFlag(HOST_ID, "trainer", data.trainer || null);
}

export function trainerPanel(combat) {
  if (!trainerRules() || !isActive(combat)) return [];
  const isGM = game.user.isGM;
  const wild = battleMode(combat) === "wild";
  const list = [];
  for (const { actor, combatant, pokemon } of trainersInCombat(combat)) {
    const visiblePokemon = pokemon.filter(p => isGM || p.visible);
    if (!isGM && !visiblePokemon.length && !combatant?.visible) continue;
    const info = actorActions(actor);
    const pos = positionOf(actor, combat);
    const active = visiblePokemon.filter(p => !p.isDefeated);
    list.push({
      uuid: actor.uuid,
      name: actor.name,
      img: actor.img,
      pips: Array.from({ length: info.max }, (_, i) => ({ used: i < info.used })),
      remaining: info.remaining,
      max: info.max,
      position: pos,
      positionIcon: pos === "fray" ? "fa-solid fa-person-running" : "fa-solid fa-flag",
      positionTooltip: t(pos === "fray" ? "Trainer.FrayTooltip" : "Trainer.AreaTooltip", { count: active.length })
        + (wild && actor.isOwner ? ` – ${t("Trainer.ToggleHint")}` : ""),
      canToggle: wild && actor.isOwner,
      pokemon: active.map(p => p.name).join(", "),
      tooMany: active.length >= 3,
      fray: pos === "fray",
      chipTooltip: [
        actor.name + (active.length ? ` (${active.map(p => p.name).join(", ")})` : ""),
        t("Trainer.ChipActions", { remaining: info.remaining, max: info.max }),
        t(pos === "fray" ? "Trainer.ChipFray" : "Trainer.ChipArea")
          + (wild && actor.isOwner ? ` – ${t("Trainer.ToggleHint")}` : ""),
        active.length >= 3 ? t("Trainer.ChipMany", { count: active.length }) : null
      ].filter(Boolean).join(" · ")
    });
  }
  return list;
}

export function trainerBadges(combatant, combat) {
  if (!trainerRules() || !isActive(combat)) return [];
  const list = [];
  if (isTrainer(combatant)) {
    const pos = trainerPosition(combatant, combat);
    list.push({
      cls: `pkc-badge pkc-position ${pos}`,
      icon: pos === "fray" ? "fa-solid fa-person-running" : "fa-solid fa-flag",
      color: pos === "fray" ? "#ff6b4a" : "#4caf7a",
      tooltip: t(pos === "fray" ? "Trainer.FrayTooltip" : "Trainer.AreaTooltip", { count: trainersInCombat(combat).find(e => e.combatant?.id === combatant.id)?.pokemon.length ?? 0 }),
      action: battleMode(combat) === "wild" ? "togglePosition" : null,
      text: ""
    });
  } else if (battleMode(combat) === "wild") {
    const trainer = trainerActorOf(combatant, combat);
    if (trainer || game.user.isGM) {
      const fray = trainer && positionOf(trainer, combat) === "fray";
      list.push({
        cls: `pkc-badge pkc-trainer-link${trainer ? "" : " none"}${fray ? " costs" : ""}`,
        icon: trainer ? "fa-solid fa-user" : "fa-solid fa-link-slash",
        color: fray ? "#ff6b4a" : "#9aa5b1",
        tooltip: trainer
          ? t(fray ? "Trainer.CommandCosts" : "Trainer.CommandFree", { trainer: trainer.name })
          : t("Trainer.NoTrainer"),
        action: game.user.isGM ? "linkTrainer" : null,
        text: ""
      });
    }
  }
  for (const b of list) b.clickable = !!b.action && (combatant.isOwner || game.user.isGM);
  return list;
}

export function commandNotes(combat) {
  if (!trainerRules()) return [];
  const official = battleMode(combat) === "official";
  return trainersInCombat(combat)
    .map(e => ({ name: e.actor.name, count: e.pokemon.filter(p => !p.isDefeated).length, hidden: e.pokemon.every(p => p.hidden) }))
    .filter(n => n.count >= 3)
    .map(n => ({ ...n, official }));
}

export function commandNote(combatant, combat) {
  if (!trainerRules() || battleMode(combat) !== "wild" || isTrainer(combatant)) return null;
  const trainer = trainerActorOf(combatant, combat);
  if (!trainer || positionOf(trainer, combat) !== "fray") return null;
  const info = actorActions(trainer);
  return info.remaining > 0
    ? t("Trainer.CommandNote", { trainer: trainer.name, remaining: info.remaining })
    : t("Trainer.CommandNoneLeft", { trainer: trainer.name });
}

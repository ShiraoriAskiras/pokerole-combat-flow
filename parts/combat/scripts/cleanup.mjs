import { MOD, setting, t } from "./state.mjs";
import { trainersInCombat } from "./trainers.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

const CONDITIONS = ["flinch", "confused", "disabled", "recharge", "infatuated"];
const DEFAULT_ON = new Set(["flinch", "confused", "disabled", "recharge"]);
const MODULE_FLAGS = ["shield", "charging", "timers", "statusProgress", "statusRolled", "position"];
const STATS = ["strength", "dexterity", "special", "def", "spDef"];

let pendingActors = null;

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

function mode() {
  try { return setting("combatCleanup") ?? "ask"; } catch (e) { return "ask"; }
}

function statChanged(actor) {
  const sc = actor.system?.statChanges ?? {};
  const acc = actor.system?.accuracyMod ?? {};
  return STATS.some(k => (sc[k]?.plus ?? 0) || (sc[k]?.minus ?? 0)) || !!(acc.plus || acc.minus);
}

function analyse(actor) {
  const types = new Set((actor.system?.ailments ?? []).map(a => a.type));
  return {
    actor,
    stats: statChanged(actor),
    conditions: CONDITIONS.filter(c => types.has(c)),
    flags: MODULE_FLAGS.filter(f => actor.flags?.[HOST_ID]?.[f] !== undefined)
  };
}

function actorsOf(combat) {
  const list = [];
  for (const c of combat.combatants) {
    const actor = c.token?.actor ?? c.actor;
    if (actor && !list.includes(actor)) list.push(actor);
  }
  try {
    for (const { actor } of trainersInCombat(combat)) if (actor && !list.includes(actor)) list.push(actor);
  } catch (e) {  }
  return list;
}

async function clean(entry, opts) {
  const { actor } = entry;
  const update = {};
  if (opts.stats && entry.stats) {
    for (const k of STATS) {
      update[`system.statChanges.${k}.plus`] = 0;
      update[`system.statChanges.${k}.minus`] = 0;
    }
    update["system.accuracyMod.plus"] = 0;
    update["system.accuracyMod.minus"] = 0;
  }
  const remove = entry.conditions.filter(c => opts[c]);
  if (remove.length) {
    update["system.ailments"] = (actor.system?.ailments ?? []).filter(a => !remove.includes(a.type));
  }
  for (const f of entry.flags) update[`flags.${HOST_ID}.-=${f}`] = null;
  if (Object.keys(update).length) await actor.update(update);
}

async function runCleanup(actors) {
  const entries = actors.map(analyse).filter(e => e.stats || e.conditions.length || e.flags.length);
  if (!entries.length) return;
  const visible = entries.filter(e => e.stats || e.conditions.length);

  let opts = { stats: true, ...Object.fromEntries(CONDITIONS.map(c => [c, DEFAULT_ON.has(c)])) };
  if (mode() === "ask" && visible.length) {
    const label = c => t(`Cleanup.Cond.${c}`);
    const count = key => visible.filter(e => key === "stats" ? e.stats : e.conditions.includes(key)).length;
    const opt = key => {
      const n = count(key);
      if (!n) return "";
      const names = visible.filter(e => key === "stats" ? e.stats : e.conditions.includes(key)).map(e => e.actor.name).join(", ");
      return `<label class="pkc-cleanup-opt" data-tooltip="${esc(names)}">
        <input type="checkbox" name="${key}" ${opts[key] ? "checked" : ""}>
        ${esc(key === "stats" ? t("Cleanup.Stats") : label(key))} <span class="pkc-cleanup-n">(${n})</span></label>`;
    };
    const content = `<p>${t("Cleanup.Intro")}</p>
      <div class="pkc-cleanup">${["stats", ...CONDITIONS].map(opt).join("")}</div>
      <p class="hint">${t("Cleanup.Hint")}</p>`;
    const data = await foundry.applications.api.DialogV2.wait({
      window: { title: t("Cleanup.Title") },
      position: { width: 420 },
      content,
      buttons: [
        { action: "ok", label: t("Cleanup.Apply"), icon: "fa-solid fa-broom", default: true,
          callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object },
        { action: "skip", label: t("Cleanup.Skip"), callback: () => "skip" }
      ],
      rejectClose: false
    });
    if (!data) return;
    if (data === "skip") opts = { stats: false };
    else opts = { stats: !!data.stats, ...Object.fromEntries(CONDITIONS.map(c => [c, !!data[c]])) };
  }

  for (const entry of entries) {
    try { await clean(entry, opts); } catch (err) { console.error(`${MOD} | cleanup`, entry.actor?.name, err); }
  }
}

export function registerCleanupHooks() {
  Hooks.on("preDeleteCombat", (combat, options, userId) => {
    if (userId !== game.user.id || !game.user.isGM || mode() === "off" || !combat.started) { pendingActors = null; return; }
    pendingActors = { id: combat.id, actors: actorsOf(combat) };
  });
  Hooks.on("deleteCombat", (combat, options, userId) => {
    if (userId !== game.user.id || !pendingActors || pendingActors.id !== combat.id) return;
    const actors = pendingActors.actors;
    pendingActors = null;
    runCleanup(actors).catch(err => console.error(`${MOD} | cleanup`, err));
  });
}

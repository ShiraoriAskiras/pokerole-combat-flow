import { MOD, setting, t } from "./state.mjs";
import { battleMode, trainerRules, trainerActorOf, trainersInCombat } from "./trainers.mjs";
import { maneuverIssues, fixManeuvers } from "./maneuvers.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

function enabled() {
  try { return setting("startAssistant") !== false; } catch (e) { return false; }
}

function namesList(list) {
  return list.map(c => `<span class="pkc-sa-name">${esc(c.name)}</span>`).join("");
}

async function resetActor(actor) {
  await actor.update({ "system.actionCount.value": 0, "system.canClash": true, "system.canEvade": true });
  const moves = actor.items.filter(i => i.type === "move" && i.system?.usedInRound)
    .map(i => ({ _id: i.id, "system.usedInRound": false }));
  if (moves.length) await actor.updateEmbeddedDocuments("Item", moves);
}

async function startAssistant(combat) {
  const combatants = [...combat.combatants];
  const npcNoInit = combatants.filter(c => !c.hasPlayerOwner && c.initiative === null);
  const pcNoInit = combatants.filter(c => c.hasPlayerOwner && c.initiative === null);
  const noTrainer = trainerRules()
    ? combatants.filter(c => c.hasPlayerOwner && c.actor?.type === "pokemon" && !trainerActorOf(c, combat))
    : [];
  const actors = [...new Set(combatants.map(c => c.token?.actor ?? c.actor).filter(Boolean))];
  let issues = [];
  try { issues = await maneuverIssues(actors); } catch (e) { issues = []; }
  const mode = battleMode(combat);

  const section = (icon, cls, title, body) => `<div class="pkc-sa-sec ${cls}"><div class="pkc-sa-head"><i class="fa-solid ${icon}"></i> ${title}</div>${body}</div>`;

  const content = `<div class="pkc-sa">
    ${section("fa-flag", "", t("Assistant.Mode"), `<div class="pkc-sa-modes">
      <label><input type="radio" name="mode" value="official" ${mode !== "wild" ? "checked" : ""}> ${t("Mode.official")}</label>
      <label><input type="radio" name="mode" value="wild" ${mode === "wild" ? "checked" : ""}> ${t("Mode.wild")}</label></div>`)}
    ${section("fa-rotate", "", t("Assistant.Reset"), `<label class="pkc-sa-check">
      <input type="checkbox" name="reset" checked> ${t("Assistant.ResetLabel", { n: actors.length })}</label>`)}
    ${npcNoInit.length ? section("fa-dice-d6", "", t("Assistant.NpcInit"), `<label class="pkc-sa-check">
      <input type="checkbox" name="rollNpc" checked> ${t("Assistant.RollNpc", { n: npcNoInit.length })}</label>
      <div class="pkc-sa-names">${namesList(npcNoInit)}</div>`) : ""}
    ${pcNoInit.length ? section("fa-hourglass-half", "warn", t("Assistant.PcInit", { n: pcNoInit.length }), `<div class="pkc-sa-names">${namesList(pcNoInit)}</div>`) : ""}
    ${noTrainer.length ? section("fa-user-slash", "warn", t("Assistant.NoTrainer", { n: noTrainer.length }),
      `<div class="pkc-sa-names">${namesList(noTrainer)}</div><div class="hint">${t("Assistant.NoTrainerHint")}</div>`) : ""}
    ${issues.length ? section("fa-person-running", "", t("Assistant.Maneuvers"), `<label class="pkc-sa-check">
      <input type="checkbox" name="fixManeuvers" checked> ${t("Assistant.FixManeuvers", { n: issues.length })}</label>
      <div class="pkc-sa-names">${issues.map(r => `<span class="pkc-sa-name" data-tooltip="${esc([...r.toFlag.map(m => m.name), ...r.missing.map(m => m.name)].join(", "))}">${esc(r.actor.name)}</span>`).join("")}</div>`) : ""}
  </div>`;

  const data = await foundry.applications.api.DialogV2.wait({
    window: { title: t("Assistant.Title"), icon: "fa-solid fa-swords" },
    position: { width: 440 },
    content,
    buttons: [
      { action: "start", label: t("Assistant.Start"), icon: "fa-solid fa-play", default: true,
        callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object },
      { action: "cancel", label: t("Assistant.Cancel"), callback: () => null }
    ],
    rejectClose: false
  });
  if (!data) return false;

  if (data.mode && data.mode !== combat.getFlag(HOST_ID, "mode")) await combat.setFlag(HOST_ID, "mode", data.mode);
  if (data.fixManeuvers && issues.length) {
    try { await fixManeuvers(issues); } catch (err) { console.error(`${MOD} | maneuvers`, err); }
  }
  if (data.reset) {
    let all = [...actors];
    try { for (const { actor } of trainersInCombat(combat)) if (actor && !all.includes(actor)) all.push(actor); } catch (e) {  }
    for (const actor of all) {
      try { await resetActor(actor); } catch (err) { console.error(`${MOD} | reset`, actor.name, err); }
    }
  }
  if (data.rollNpc && npcNoInit.length) {
    try { await combat.rollInitiative(npcNoInit.map(c => c.id)); } catch (err) { console.error(`${MOD} | npc initiative`, err); }
  }
  return true;
}

export function patchStartAssistant() {
  const Cls = CONFIG.Combat.documentClass;
  const original = Cls.prototype.startCombat;
  if (typeof original !== "function") return;
  Cls.prototype.startCombat = async function (...args) {
    if (!game.user.isGM || !enabled() || this.started) return original.apply(this, args);
    let go = true;
    try { go = await startAssistant(this); } catch (err) { console.error(`${MOD} | start assistant`, err); }
    if (!go) return this;
    return original.apply(this, args);
  };
}

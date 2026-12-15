import { MOD, setting, isActive, t } from "./state.mjs";
import { getRecharge } from "./recharge.mjs";
import { getCharging, shieldState, shieldPenaltyFor } from "./moves.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

export function getTimers(actor) {
  const list = actor?.getFlag(HOST_ID, "timers");
  return Array.isArray(list) ? list.filter(x => x && x.rounds > 0) : [];
}

export function timerInfos(actor) {
  if (!setting("timers")) return [];
  return getTimers(actor).map(x => ({
    id: x.id,
    label: x.label,
    rounds: x.rounds,
    ongoing: !!x.ongoing,
    tooltip: t(x.ongoing ? "Timer.TooltipOngoing" : "Timer.Tooltip", { label: x.label, rounds: x.rounds })
      + (actor.isOwner ? ` – ${t("Timer.Click")}` : "")
  }));
}

export async function addTimerDialog(actor) {
  if (!actor?.isOwner) return;
  const DialogV2 = foundry.applications.api.DialogV2;
  const content = `
    <div class="form-group"><label>${t("Timer.Label")}</label>
      <input type="text" name="label" placeholder="${t("Timer.LabelPlaceholder")}" autofocus></div>
    <div class="form-group"><label>${t("Timer.Rounds")}</label>
      <input type="number" name="rounds" value="4" min="1" max="99" step="1"></div>
    <div class="form-group"><label>${t("Timer.Ongoing")}</label>
      <input type="checkbox" name="ongoing"></div>
    <p class="hint">${t("Timer.OngoingHint")}</p>`;
  const data = await DialogV2.wait({
    window: { title: t("Timer.AddTitle", { name: actor.name }) },
    classes: ["standard-form"],
    content,
    buttons: [{
      action: "ok", label: t("Timer.Add"), default: true,
      callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object
    }],
    rejectClose: false
  });
  if (!data) return;
  const rounds = Math.max(1, Math.min(99, Number(data.rounds) || 1));
  const label = String(data.label ?? "").trim() || t(data.ongoing ? "Timer.DefaultOngoing" : "Timer.DefaultLabel");
  const list = getTimers(actor);
  list.push({ id: foundry.utils.randomID(), label, rounds, ongoing: !!data.ongoing });
  await actor.setFlag(HOST_ID, "timers", list);
}

export async function removeTimer(actor, id) {
  if (!actor?.isOwner) return;
  const timer = getTimers(actor).find(x => x.id === id);
  if (!timer) return;
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: t("Timer.RemoveTitle") },
    content: `<p>${t("Timer.RemoveContent", { label: Handlebars.escapeExpression(timer.label), name: Handlebars.escapeExpression(actor.name) })}</p>`,
    rejectClose: false
  });
  if (!ok) return;
  await actor.setFlag(HOST_ID, "timers", getTimers(actor).filter(x => x.id !== id));
}

const processed = new Set();

async function rollOngoing() {
  const roll = await new Roll("2d6cs>=4").evaluate();
  const faces = roll.dice[0]?.results.map(r => r.result) ?? [];
  return { damage: Number(roll.total) || 0, faces };
}

export async function processRoundEnd(combat, endedRound) {
  const key = `${combat.id}:${endedRound}`;
  if (processed.has(key)) return;
  processed.add(key);

  const data = { card: "roundEnd", round: endedRound, ongoing: [], expired: [], recharge: [], charging: [], shields: [] };
  const damageUpdates = [];
  const seenActors = new Set();
  const timerWork = [];

  for (const c of combat.turns) {
    const actor = c.actor;
    if (!actor || seenActors.has(actor.uuid)) continue;
    seenActors.add(actor.uuid);
    const name = c.name ?? actor.name;
    const hidden = c.hidden;

    if (setting("timers")) {
      const timers = getTimers(actor);
      if (timers.length) timerWork.push({ c, actor, name, hidden, timers });
    }
    const r = setting("recharge") ? getRecharge(actor) : null;
    if (r) data.recharge.push({ name, count: r.count, hidden });
    const ch = setting("chargeMoves") ? getCharging(actor, combat) : null;
    if (ch) data.charging.push({ name, move: ch.moveName, hidden });
    if (setting("shieldMoves")) {
      const st = shieldState(actor, combat);
      if (st.usedThisRound) data.shields.push({ name, penalty: shieldPenaltyFor(st.streak), hidden });
    }
  }

  for (const { c, actor, name, hidden, timers } of timerWork) {
    const ongoing = timers.find(x => x.ongoing);
    if (ongoing && !c.isDefeated) {
      const { damage, faces } = await rollOngoing();
      data.ongoing.push({ name, label: ongoing.label, damage, faces, hidden });
      if (damage > 0) damageUpdates.push({ tokenUuid: c.token?.uuid, actorId: actor.id, damage });
    }
    const next = [];
    for (const x of timers) {
      const rounds = x.rounds - 1;
      if (rounds > 0) next.push({ ...x, rounds });
      else data.expired.push({ name, label: x.label, hidden });
    }
    await actor.setFlag(HOST_ID, "timers", next);
  }

  data.damageUpdates = damageUpdates;
  const empty = !data.ongoing.length && !data.expired.length && !data.recharge.length
    && !data.charging.length && !data.shields.length;
  if (empty && !setting("roundEndAlways")) return;

  await ChatMessage.implementation.create({
    speaker: { alias: game.i18n.localize("PKCOMBAT.Chat.Speaker") },
    content: `<p>End of round ${endedRound}</p>`,
    flags: { [HOST_ID]: data }
  });
}

export function registerRoundHooks() {
  Hooks.on("combatRound", (combat, updateData, updateOptions) => {
    if (!game.user.isGM || !setting("roundEndSummary") || !isActive(combat)) return;
    if ((updateOptions?.direction ?? 1) < 0) return;
    processRoundEnd(combat, combat.round).catch(err => console.error(`${MOD} | round end`, err));
  });
}

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

export function renderRoundEndCard(data) {
  const isGM = game.user.isGM;
  const visible = list => (list ?? []).filter(e => isGM || !e.hidden);
  const section = (icon, title, items) => items.length
    ? `<div class="pkc-re-section"><div class="pkc-re-title"><i class="${icon}"></i> ${title}</div><ul>${items.map(i => `<li>${i}</li>`).join("")}</ul></div>`
    : "";

  const ongoing = visible(data.ongoing).map(o => {
    const dice = (o.faces ?? []).map(f => `<span class="pkc-die ${f >= 4 ? "hit" : ""}">${f}</span>`).join("");
    return `${t("RoundEnd.OngoingLine", { name: esc(o.name), label: esc(o.label), damage: o.damage })} ${dice}`;
  });
  const expired = visible(data.expired).map(e => t("RoundEnd.ExpiredLine", { name: esc(e.name), label: esc(e.label) }));
  const recharge = visible(data.recharge).map(e => t("RoundEnd.RechargeLine", { name: esc(e.name), count: e.count }));
  const charging = visible(data.charging).map(e => t("RoundEnd.ChargingLine", { name: esc(e.name), move: esc(e.move) }));
  const shields = visible(data.shields).map(e => t("RoundEnd.ShieldLine", { name: esc(e.name), penalty: e.penalty }));

  let button = "";
  const updates = data.damageUpdates ?? [];
  if (updates.length && ongoing.length) {
    button = `<div class="pokerole"><div class="action-buttons">
      <button class="chat-action" data-action="applyDamage" data-damage-updates='${esc(JSON.stringify(updates))}'>${t("RoundEnd.ApplyDamage")}</button>
    </div></div>`;
  }

  return `<div class="pkc-card pkc-card-roundend">
    <div class="pkc-card-title"><i class="fa-solid fa-hourglass-end"></i> ${t("RoundEnd.Title", { round: data.round })}</div>
    ${section("fa-solid fa-fire-flame-curved", t("RoundEnd.Ongoing"), ongoing)}
    ${button}
    ${section("fa-solid fa-stopwatch", t("RoundEnd.Expired"), expired)}
    ${section("fa-solid fa-battery-quarter", t("RoundEnd.Recharge"), recharge)}
    ${section("fa-solid fa-hourglass-half", t("RoundEnd.Charging"), charging)}
    ${section("fa-solid fa-shield-halved", t("RoundEnd.Shields"), shields)}
    <div class="pkc-card-hint"><i class="fa-solid fa-right-left"></i> ${t("RoundEnd.SwitchHint")}</div>
  </div>`;
}

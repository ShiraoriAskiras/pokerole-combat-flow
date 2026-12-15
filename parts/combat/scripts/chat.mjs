import { MOD, t } from "./state.mjs";
import { renderRoundEndCard } from "./rounds.mjs";
import { renderEndPhaseCard } from "./endphase.mjs";
import { renderReportCard } from "./report.mjs";
import { renderStatusCard } from "./statuschecks.mjs";
import { commandNotes, battleMode, trainerRules } from "./trainers.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

function speaker() {
  return { alias: game.i18n.localize("PKCOMBAT.Chat.Speaker") };
}

export async function postRoundCard(combat, reason) {
  await ChatMessage.implementation.create({
    speaker: speaker(),
    content: `<p>Round ${combat.round}</p>`,
    flags: { [HOST_ID]: {
      card: "round", round: combat.round, reason: reason ?? null,
      mode: trainerRules() ? battleMode(combat) : null,
      commands: commandNotes(combat)
    } }
  });
}

export async function postReactionWarning(actor, combat) {
  await ChatMessage.implementation.create({
    speaker: speaker(),
    whisper: ChatMessage.implementation.getWhisperRecipients("GM").map(u => u.id),
    content: `<p>${actor.name}: second reaction</p>`,
    flags: { [HOST_ID]: { card: "reaction", name: actor.name, round: combat.round } }
  });
}

function renderCard(data) {
  if (data.card === "round") {
    const reason = data.reason && data.reason !== "manual"
      ? `<div class="pkc-card-reason">${t(`Reason.${data.reason}`)}</div>` : "";
    return `<div class="pkc-card pkc-card-round">
      ${reason}
      <div class="pkc-card-title"><i class="fa-solid fa-flag-checkered"></i> ${t("Chat.RoundStarts", { round: data.round })}</div>
      ${data.mode ? `<div class="pkc-card-mode ${data.mode}">${t(`Mode.${data.mode}`)}</div>` : ""}
      <div class="pkc-card-hint">${t("Chat.RoundHint")}</div>
      ${(data.commands ?? []).filter(n => game.user.isGM || !n.hidden).map(n => `<div class="pkc-card-command">
        <i class="fa-solid fa-bullhorn"></i> ${t("Trainer.CommandThree", { name: esc(n.name), count: n.count })}
        ${n.official ? `<div class="pkc-card-warn">${t("Trainer.OfficialTooMany", { name: esc(n.name) })}</div>` : ""}
      </div>`).join("")}
    </div>`;
  }
  if (data.card === "reaction") {
    return `<div class="pkc-card pkc-card-warn">
      <i class="fa-solid fa-triangle-exclamation"></i> ${t("Notify.SecondReaction", { name: Handlebars.escapeExpression(data.name ?? "") })}
    </div>`;
  }
  if (data.card === "roundEnd") return renderRoundEndCard(data);
  if (data.card === "endPhase") return renderEndPhaseCard(data);
  if (data.card === "report") return renderReportCard(data);
  if (data.card === "statusCheck") return renderStatusCard(data);
  if (data.card === "shield") {
    return `<div class="pkc-card pkc-card-shield">
      <i class="fa-solid fa-shield-halved"></i> ${t("Shield.Card", { name: esc(data.name), move: esc(data.move), penalty: data.penalty })}
    </div>`;
  }
  if (data.card === "chargeStart") {
    return `<div class="pkc-card pkc-card-charge">
      <i class="fa-solid fa-hourglass-half"></i> ${t("Charge.Card", { name: esc(data.name), move: esc(data.move) })}
    </div>`;
  }
  if (data.card === "chargeReady") {
    const attrs = data.itemId
      ? ` data-actor-id="${esc(data.actorId ?? "")}" data-item-id="${esc(data.itemId)}"${data.tokenUuid ? ` data-token-id="${esc(data.tokenUuid)}"` : ""}`
      : "";
    const btn = data.itemId
      ? `<div class="card-buttons"><button type="button" data-action="damage"><i class="fa-solid fa-burst"></i> ${t("Charge.RollDamage", { move: esc(data.move) })}</button></div>`
      : "";
    return `<div class="pkc-card pkc-card-charge${data.itemId ? " chat-card" : ""}"${attrs}>
      <i class="fa-solid fa-burst"></i> ${t("Charge.Unleash", { name: esc(data.name), move: esc(data.move) })}
      ${btn}
    </div>`;
  }
  if (data.card === "chargeContinue") {
    return `<div class="pkc-card pkc-card-charge">
      <i class="fa-solid fa-hourglass-half"></i> ${t("Charge.Continue", { name: esc(data.name), move: esc(data.move) })}
    </div>`;
  }
  if (data.card === "rechargeAdd") {
    return `<div class="pkc-card pkc-card-recharge">
      <i class="fa-solid fa-battery-quarter"></i> ${t("Recharge.Added", { name: esc(data.name), move: esc(data.move), count: data.count })}
    </div>`;
  }
  if (data.card === "rechargeSpent") {
    return `<div class="pkc-card pkc-card-recharge">
      <i class="fa-solid fa-battery-full"></i> ${t("Recharge.Spent", { name: esc(data.name), count: data.count, moves: esc(data.moves) })}
    </div>`;
  }
  return null;
}

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

export function registerChatHooks() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const data = message.flags?.[HOST_ID];
    if (!data?.card) return;
    const content = html.querySelector(".message-content");
    const rendered = renderCard(data);
    if (content && rendered) content.innerHTML = rendered;
  });
}

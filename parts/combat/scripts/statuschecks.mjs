import { MOD, setting, isActive, turnKey, t } from "./state.mjs";
import { trainerActorOf } from "./trainers.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

const SLEEP_NEEDED = 5;
const LOVE_NEEDED = 3;
const CONFUSION_NEEDED = 2;
const BURN_NEEDED = { burn1: 4, burn2: 6, burn3: 8 };

function attr(actor, name) {
  return Number(actor.getAnyAttribute?.(name)?.value ?? 0) || 0;
}

function skill(actor, name) {
  return Number(actor.getSkill?.(name)?.value ?? 0) || 0;
}

function pain(actor) {
  const key = actor.system?.painPenalty ?? "none";
  return Number(CONFIG.POKEROLE?.painPenalties?.[key] ?? 0) || 0;
}

function confusionRemoval(actor) {
  const rank = actor.system?.rank ?? "starter";
  if (["master", "champion"].includes(rank)) return 3;
  if (["advanced", "expert", "ace"].includes(rank)) return 2;
  return 1;
}

function progress(actor, combat) {
  const p = actor.getFlag(HOST_ID, "statusProgress");
  return p?.combatId === combat?.id ? p : { combatId: combat?.id, sleep: 0, burn: 0 };
}

function burnLevel(actor) {
  return ["burn3", "burn2", "burn1"].find(b => actor.hasAilment?.(b)) ?? null;
}

export function commandCount(actor, combat) {
  if (!combat || !actor) return 0;
  const own = combat.combatants.find(c => c.actor === actor);
  if (!own) return 0;
  const trainer = trainerActorOf(own, combat);
  if (!trainer) return 0;
  return combat.combatants.filter(c => !c.isDefeated && c.actor && c.actor !== trainer
    && trainerActorOf(c, combat)?.uuid === trainer.uuid).length;
}

export function checksFor(actor, combat) {
  if (!actor || actor.type === "trainer") return [];
  const has = type => !!actor.hasAilment?.(type);
  const p = progress(actor, combat);
  const painDice = pain(actor);
  const list = [];

  if (has("frozen")) list.push({ kind: "frozen" });
  let commandOn = true;
  try { commandOn = setting("commandCheck") !== false; } catch (e) {  }
  const commanded = commandOn ? commandCount(actor, combat) : 0;
  if (commanded >= 3) {
    list.push({ kind: "command", dice: Math.max(attr(actor, "insight") - painDice, 0), needed: commanded });
  }
  if (has("sleep")) {
    list.push({ kind: "sleep", dice: Math.max(attr(actor, "insight") - painDice, 0), needed: SLEEP_NEEDED, total: p.sleep ?? 0, action: true });
  }
  if (has("confused")) {
    list.push({ kind: "confusion", dice: Math.max(attr(actor, "insight") - painDice, 0), needed: CONFUSION_NEEDED, removed: confusionRemoval(actor), perRound: true });
  }
  if (has("infatuated")) {
    list.push({ kind: "love", dice: Math.max(Math.max(attr(actor, "loyalty"), attr(actor, "insight")) - painDice, 0), needed: LOVE_NEEDED });
  }
  const burn = burnLevel(actor);
  if (burn) {
    list.push({ kind: "burn", burn, dice: Math.max(attr(actor, "dexterity") + skill(actor, "athletic") - painDice, 0), needed: BURN_NEEDED[burn], total: p.burn ?? 0, action: true, optional: true });
  }
  return list;
}

function rollKey(kind, combat) {
  return kind === "confusion" ? `${combat.id}.${combat.round}` : turnKey(combat);
}

const posted = new Set();

async function postChecks(combat) {
  const c = combat.combatant;
  const actor = c?.actor;
  if (!actor) return;
  const checks = checksFor(actor, combat);
  if (!checks.length) return;
  const key = `${combat.id}.${turnKey(combat)}`;
  if (posted.has(key)) return;
  posted.add(key);
  await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<p>${actor.name}: status check</p>`,
    flags: { [HOST_ID]: { card: "statusCheck", actorUuid: actor.uuid, name: c.name, round: combat.round, combatId: combat.id } }
  });
}

export function registerStatusChecks() {
  Hooks.on("updateCombat", (combat, changes) => {
    if (!setting("statusChecks") || !game.users.activeGM?.isSelf || !isActive(combat)) return;
    if (!("turn" in changes) && !("round" in changes)) return;
    postChecks(combat).catch(err => console.error(`${MOD} | status checks`, err));
  });
  Hooks.on("combatStart", combat => {
    if (!setting("statusChecks") || !game.users.activeGM?.isSelf) return;
    setTimeout(() => postChecks(combat).catch(() => {}), 500);
  });
}

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

export function renderStatusCard(data, message) {
  const actor = fromUuidSync(data.actorUuid);
  const combat = game.combats.get(data.combatId);
  if (!actor || !combat) return `<div class="pkc-card">${esc(data.name)}</div>`;
  const checks = checksFor(actor, combat);
  const canRoll = actor.isOwner;
  const rolled = actor.getFlag(HOST_ID, "statusRolled") ?? {};
  const lines = checks.map(ch => {
    const label = t(`Status.${ch.kind}.Label`, { needed: ch.needed, removed: ch.removed ?? 0, total: ch.total ?? 0 });
    const done = rolled[ch.kind] === rollKey(ch.kind, combat);
    let button = "";
    if (ch.kind === "frozen") {
      button = canRoll ? `<button type="button" data-pkc-status="thaw">${t("Status.frozen.Button")}</button>` : "";
    } else if (done) {
      button = `<span class="pkc-status-done"><i class="fa-solid fa-check"></i> ${t("Status.Rolled")}</span>`;
    } else if (canRoll) {
      button = `<button type="button" data-pkc-status="${ch.kind}"><i class="fa-solid fa-dice"></i> ${t("Status.Roll", { dice: ch.dice })}</button>`;
    }
    const notes = [ch.action ? t("Status.CountsAsAction") : null, ch.optional ? t("Status.Optional") : null].filter(Boolean).join(" · ");
    return `<div class="pkc-status-line pkc-status-${ch.kind}">
      <div class="pkc-status-label">${label}${notes ? `<div class="pkc-status-note">${notes}</div>` : ""}</div>
      ${button}
    </div>`;
  }).join("");
  return `<div class="pkc-card pkc-card-status" data-actor-uuid="${esc(data.actorUuid)}" data-combat-id="${esc(data.combatId)}">
    <div class="pkc-card-title"><i class="fa-solid fa-heart-pulse"></i> ${t("Status.Title", { name: esc(data.name) })}</div>
    ${lines || `<div class="pkc-status-note">${t("Status.NothingLeft")}</div>`}
  </div>`;
}

export async function rollCheck(actor, combat, kind) {
  const check = checksFor(actor, combat).find(c => c.kind === kind);
  if (!check) return;
  const rolled = foundry.utils.deepClone(actor.getFlag(HOST_ID, "statusRolled") ?? {});
  const key = rollKey(kind, combat);
  if (rolled[kind] === key) {
    ui.notifications.warn(t("Status.AlreadyRolled"));
    return;
  }

  const roll = await new Roll(`${Math.max(check.dice, 0)}d6cs>=4`).evaluate();
  let successes = Number(roll.total) || 0;
  let resultText = "";
  const p = progress(actor, combat);
  const update = { [`flags.${HOST_ID}.statusRolled`]: { ...rolled, [kind]: key } };

  switch (kind) {
    case "sleep": {
      const total = (p.sleep ?? 0) + successes;
      if (total >= SLEEP_NEEDED) {
        resultText = t("Status.sleep.Woke", { total });
        update[`flags.${HOST_ID}.statusProgress`] = { ...p, sleep: 0 };
        await actor.update(update);
        await actor.removeAilment?.("sleep");
      } else {
        resultText = t("Status.sleep.Still", { total, needed: SLEEP_NEEDED });
        update[`flags.${HOST_ID}.statusProgress`] = { ...p, sleep: total };
        await actor.update(update);
      }
      break;
    }
    case "confusion": {
      const net = Math.max(successes - check.removed, 0);
      resultText = net >= CONFUSION_NEEDED
        ? t("Status.confusion.Ok", { net, removed: check.removed })
        : t("Status.confusion.Fail", { net, removed: check.removed });
      await actor.update(update);
      break;
    }
    case "command": {
      resultText = successes >= check.needed
        ? t("Status.command.Ok", { n: successes, needed: check.needed })
        : t("Status.command.Fail", { n: successes, needed: check.needed });
      await actor.update(update);
      break;
    }
    case "love": {
      resultText = successes >= LOVE_NEEDED ? t("Status.love.Ok", { n: successes }) : t("Status.love.Fail", { n: successes });
      await actor.update(update);
      break;
    }
    case "burn": {
      const total = (p.burn ?? 0) + successes;
      if (total >= check.needed) {
        resultText = t("Status.burn.Out", { total });
        update[`flags.${HOST_ID}.statusProgress`] = { ...p, burn: 0 };
        await actor.update(update);
        await actor.removeAilment?.(check.burn);
      } else {
        resultText = t("Status.burn.Still", { total, needed: check.needed });
        update[`flags.${HOST_ID}.statusProgress`] = { ...p, burn: total };
        await actor.update(update);
      }
      break;
    }
  }

  await roll.toMessage({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    flavor: `<strong>${t(`Status.${kind}.Name`)}</strong> – ${resultText}`
  });
  if (check.action && typeof actor.increaseActionCount === "function") actor.increaseActionCount();
}

export function registerStatusCardListeners() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (message.flags?.[HOST_ID]?.card !== "statusCheck") return;
    html.querySelectorAll("[data-pkc-status]").forEach(btn => btn.addEventListener("click", async ev => {
      ev.preventDefault();
      const card = btn.closest(".pkc-card-status");
      const actor = fromUuidSync(card?.dataset.actorUuid);
      const combat = game.combats.get(card?.dataset.combatId);
      if (!actor?.isOwner || !combat) return;
      btn.disabled = true;
      try {
        if (btn.dataset.pkcStatus === "thaw") {
          await actor.removeAilment?.("frozen");
          await ChatMessage.implementation.create({
            speaker: ChatMessage.implementation.getSpeaker({ actor }),
            content: `<p>${t("Status.frozen.Thawed", { name: esc(actor.name) })}</p>`
          });
        } else {
          await rollCheck(actor, combat, btn.dataset.pkcStatus);
        }
      } catch (err) {
        console.error(`${MOD} | status check`, err);
        btn.disabled = false;
      }
    }));
  });
}

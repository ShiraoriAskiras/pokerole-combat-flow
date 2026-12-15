import { MOD, setting, isActive, reactionStateForActor, t } from "./state.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

let root = null;
const cards = new Map();

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

function mode() {
  try { return setting("reactPrompt") ?? "players"; } catch (e) { return "players"; }
}

function typeLabel(type) {
  const key = CONFIG.POKEROLE?.i18n?.types?.[type];
  return key ? game.i18n.localize(key) : (type ?? "");
}

const isManeuver = i => !!i.system?.attributes?.maneuver || i.system?.rank === "maneuver";

function parseSuccesses(content) {
  const clash = content.match(/data-expected-successes="(\d+)"/);
  if (clash) return Number(clash[1]);
  const m = content.match(/(\d+)\s+success(?:es)?(?!\s*required)/i);
  return m ? Number(m[1]) : null;
}

function onPreCreate(message, data, options, userId) {
  if (userId !== game.user.id) return;
  const acc = data.flags?.pokerole?.accuracyData ?? message.flags?.pokerole?.accuracyData;
  if (!acc) return;
  const content = String(data.content ?? message.content ?? "");
  const hit = /data-action="(clash|evade)"/.test(content);
  if (!hit) return;
  const targets = [...(game.user.targets ?? [])].map(tk => tk.document?.uuid).filter(Boolean);
  if (!targets.length) return;
  const moveUuid = content.match(/data-move-id="([^"]+)"/)?.[1] ?? null;
  const move = moveUuid ? fromUuidSync(moveUuid) : null;
  const speaker = data.speaker ?? message.speaker ?? {};
  const attacker = move?.parent ?? (speaker.token ? fromUuidSync(`Scene.${speaker.scene}.Token.${speaker.token}`)?.actor : game.actors.get(speaker.actor));
  message.updateSource({ [`flags.${HOST_ID}.attack`]: {
    targets,
    attackerUuid: attacker?.uuid ?? null,
    attackerName: speaker.alias ?? attacker?.name ?? "?",
    moveName: move?.name ?? String(`${data.flavor ?? message.flavor ?? ""} ${content}`.match(/Accuracy roll:\s*([^<]+)/)?.[1] ?? "").trim(),
    type: move?.system?.type ?? "none",
    successes: parseSuccesses(content),
    canClash: !!acc.canBeClashed && /data-action="clash"/.test(content),
    canEvade: !!acc.canBeEvaded && /data-action="evade"/.test(content)
  } });
}

function shouldPrompt(actor) {
  const m = mode();
  if (m === "off" || !actor) return false;
  if (!actor.isOwner) return false;
  if (!game.user.isGM) return true;
  return m === "all" && !actor.hasPlayerOwner;
}

function reactionMoves(actor) {
  return actor.items.filter(i => i.type === "move" && i.system?.learned && !isManeuver(i) && !i.system?.usedInRound
    && !actor.isMoveDisabled?.(i)
    && ((Number(i.system?.reactionMove) || 0) > 0 || i.system?.attributes?.lateReactionMove || i.system?.attributes?.shieldMove));
}

function blockers(actor) {
  const list = [];
  const has = type => (actor.system?.ailments ?? []).some(a => a.type === type);
  const count = actor.system?.actionCount ?? {};
  if ((count.value ?? 0) >= (count.max ?? 5)) list.push(t("React.NoActions"));
  const state = reactionStateForActor(actor);
  if (state?.isReaction && state.used) list.push(t("React.ReactionUsed"));
  if (has("flinch")) list.push(t("React.Flinched"));
  if (has("frozen") || has("sleep") || has("fainted")) list.push(t("React.CannotAct"));
  return list;
}

function ensureRoot() {
  if (root?.isConnected) return root;
  root = document.createElement("section");
  root.id = "pkc-react";
  document.body.append(root);
  return root;
}

function cardHtml(id, attack, tokenDoc, actor) {
  const blocked = blockers(actor);
  const sys = actor.system ?? {};
  const evadePool = Number(sys.derived?.evade?.value);
  const clashBtn = attack.canClash
    ? `<button type="button" data-pkc-react="clash" ${blocked.length || !sys.canClash ? "disabled" : ""}
        data-tooltip="${esc(sys.canClash ? t("React.ClashTip") : t("React.ClashUsed"))}"><i class="fa-solid fa-burst"></i> ${t("React.Clash")}</button>` : "";
  const evadeBtn = attack.canEvade
    ? `<button type="button" data-pkc-react="evade" ${blocked.length || !sys.canEvade ? "disabled" : ""}
        data-tooltip="${esc(sys.canEvade ? t("React.EvadeTip", { n: Number.isFinite(evadePool) ? evadePool : "?" }) : t("React.EvadeUsed"))}"><i class="fa-solid fa-person-running"></i> ${t("React.Evade")}${Number.isFinite(evadePool) ? ` <span class="pkc-react-pool">${evadePool}</span>` : ""}</button>` : "";
  const moves = reactionMoves(actor).map(m => {
    const prio = Number(m.system?.reactionMove) || 0;
    const shield = !!m.system?.attributes?.shieldMove;
    return `<button type="button" class="pkc-react-move pkmn-type-${esc(m.system?.type)}" data-pkc-react="move" data-item="${m.id}" ${blocked.length ? "disabled" : ""}
      data-tooltip="${esc(`${m.name} · ${typeLabel(m.system?.type)}${prio ? ` · ${t("React.Priority", { n: prio })}` : ""}${shield ? ` · ${t("React.Shield")}` : ""}`)}">
      ${shield ? `<i class="fa-solid fa-shield-halved"></i>` : `<i class="fa-solid fa-arrow-up"></i>${prio || ""}`} <span>${esc(m.name)}</span></button>`;
  }).join("");
  return `<div class="pkc-react-card" data-card="${id}">
    <div class="pkc-react-head pkmn-type-${esc(attack.type)}">
      <i class="fa-solid fa-triangle-exclamation"></i>
      <span class="pkc-react-title">${t("React.Title", { attacker: esc(attack.attackerName), target: esc(tokenDoc?.name ?? actor.name) })}</span>
      <a class="pkc-react-close" data-pkc-react="close" data-tooltip="${t("React.Ignore")}"><i class="fa-solid fa-xmark"></i></a>
    </div>
    <div class="pkc-react-body">
      <div class="pkc-react-attack">
        <span class="pkc-react-move-name">${esc(attack.moveName || t("React.Attack"))}</span>
        ${attack.type && attack.type !== "none" ? `<span class="pkc-react-chip pkmn-type-${esc(attack.type)}">${esc(typeLabel(attack.type))}</span>` : ""}
        ${attack.successes !== null ? `<span class="pkc-react-succ" data-tooltip="${t("React.SuccTip")}">${attack.successes}<small>✔</small></span>` : ""}
      </div>
      ${blocked.length ? `<div class="pkc-react-blocked"><i class="fa-solid fa-ban"></i> ${esc(blocked.join(" · "))}</div>` : ""}
      <div class="pkc-react-buttons">${clashBtn}${evadeBtn}</div>
      ${moves ? `<div class="pkc-react-moves">${moves}</div>` : ""}
    </div>
  </div>`;
}

function removeCard(id) {
  const entry = cards.get(id);
  if (entry?.timer) clearTimeout(entry.timer);
  cards.delete(id);
  root?.querySelector(`[data-card="${id}"]`)?.remove();
}

function controlToken(tokenDoc) {
  const token = tokenDoc?.object;
  if (token && tokenDoc.parent?.id === canvas.scene?.id) token.control({ releaseOthers: true });
  return !!token;
}

function clickSystemButton(messageId, action) {
  const selectors = [`#chat .message[data-message-id="${messageId}"]`, `.chat-popout .message[data-message-id="${messageId}"]`, `.message[data-message-id="${messageId}"]`];
  for (const sel of selectors) {
    const btn = document.querySelector(`${sel} button.chat-action[data-action="${action}"]`);
    if (btn) { btn.click(); return true; }
  }
  return false;
}

async function onCardClick(ev) {
  const btn = ev.target.closest("[data-pkc-react]");
  if (!btn || btn.disabled) return;
  ev.preventDefault();
  const card = btn.closest(".pkc-react-card");
  const id = card?.dataset.card;
  const entry = cards.get(id);
  if (!entry) return;
  const action = btn.dataset.pkcReact;
  if (action === "close") return removeCard(id);
  const tokenDoc = fromUuidSync(entry.tokenUuid);
  const actor = tokenDoc?.actor;
  if (!actor) return removeCard(id);
  if (!controlToken(tokenDoc)) return ui.notifications.warn(t("React.NoToken"));
  await new Promise(r => setTimeout(r, 30));
  if (action === "clash" || action === "evade") {
    if (!clickSystemButton(entry.messageId, action)) return ui.notifications.warn(t("React.NoButton"));
  } else if (action === "move") {
    const move = actor.items.get(btn.dataset.item);
    if (move) await move.use();
  }
  removeCard(id);
}

function showPrompt(message, attack) {
  for (const uuid of attack.targets ?? []) {
    const tokenDoc = fromUuidSync(uuid);
    const actor = tokenDoc?.actor;
    if (!actor || actor.uuid === attack.attackerUuid || !shouldPrompt(actor)) continue;
    const id = `${message.id}-${tokenDoc.id}`;
    if (cards.has(id)) continue;
    const el = ensureRoot();
    el.insertAdjacentHTML("beforeend", cardHtml(id, attack, tokenDoc, actor));
    const timer = setTimeout(() => removeCard(id), 3 * 60 * 1000);
    cards.set(id, { messageId: message.id, tokenUuid: uuid, timer });
    if (!el.dataset.bound) {
      el.dataset.bound = "1";
      el.addEventListener("click", onCardClick);
    }
    try { foundry.audio.AudioHelper.play({ src: "sounds/notify.wav", volume: 0.4, autoplay: true, loop: false }, false); } catch (e) {  }
  }
}

export function registerReactHooks() {
  Hooks.on("preCreateChatMessage", onPreCreate);
  Hooks.on("createChatMessage", message => {
    const attack = message.flags?.[HOST_ID]?.attack;
    if (!attack || mode() === "off" || !isActive(game.combat)) return;
    showPrompt(message, attack);
  });
  Hooks.on("updateCombat", (combat, changes) => {
    if (!("turn" in changes) && !("round" in changes)) return;
    for (const id of [...cards.keys()]) removeCard(id);
  });
  Hooks.on("deleteCombat", () => { for (const id of [...cards.keys()]) removeCard(id); });
}

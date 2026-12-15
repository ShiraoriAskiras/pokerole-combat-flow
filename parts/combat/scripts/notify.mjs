import { MOD, setting, isActive, t } from "./state.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

const SOUND = "sounds/notify.wav";
let lastKey = null;

function opt(key, def) {
  try { return setting(key) ?? def; } catch (e) { return def; }
}

function ownsActor(actor) {
  return !!actor?.testUserPermission?.(game.user, "OWNER");
}

function ping() {
  if (!opt("turnSound", true)) return;
  try {
    foundry.audio.AudioHelper.play({ src: SOUND, volume: 0.6, autoplay: true, loop: false }, false);
  } catch (err) {  }
}

function focusToken(tokenDoc) {
  if (!opt("turnPan", true)) return;
  const token = tokenDoc?.object;
  if (!token || tokenDoc.parent?.id !== canvas.scene?.id) return;
  try {
    token.control({ releaseOthers: true });
    canvas.animatePan({ x: token.center.x, y: token.center.y, duration: 400 });
  } catch (err) {  }
}

export function notifyTurn(combat) {
  if (game.user.isGM || !opt("turnNotify", true) || !isActive(combat)) return;
  const c = combat.combatant;
  if (!c || !ownsActor(c.actor)) return;
  const key = `${combat.id}.${combat.round}.${combat.turn}.${combat.getFlag(HOST_ID, "pass") ?? 1}`;
  if (key === lastKey) return;
  lastKey = key;
  ui.notifications.info(t("Notify.YourTurn", { name: c.name }));
  ping();
  focusToken(c.token);
}

export function notifyTrainer(trainer, combat) {
  if (game.user.isGM || !opt("turnNotify", true) || !trainer?.isOwner) return;
  ui.notifications.info(t("EndPhase.YourTurn", { name: trainer.name }));
  ping();
  const token = trainer.getActiveTokens?.(true, true)?.[0];
  if (token) focusToken(token);
}

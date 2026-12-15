import { SOCKET } from "./constants.mjs";
import { playVS, stopVS } from "./overlay.mjs";
import { HOST_ID, partSocket } from "../../../scripts/merged/shared.mjs";
const __socket = partSocket("vsScreen");

export function broadcastPlay(payload, { broadcast = true } = {}) {
  if (broadcast) {
    if (!game.user.isGM) return ui.notifications.warn(game.i18n.localize("PRVS.Notify.GMOnly"));
    __socket.emit({ action: "play", payload });
  }
  return playVS(payload, { shared: broadcast });
}

export function broadcastStop({ broadcast = true } = {}) {
  if (broadcast && game.user.isGM) __socket.emit({ action: "stop" });
  stopVS();
}

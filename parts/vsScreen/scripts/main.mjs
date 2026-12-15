import { MODULE_ID, SOCKET, defaultConfig, normalizeConfig } from "./constants.mjs";
import { playVS, stopVS } from "./overlay.mjs";
import { broadcastPlay, broadcastStop } from "./net.mjs";
import { VSScreenConfig, buildPayload } from "./config-app.mjs";
import { HOST_ID, partHandle, partSettings, partSocket } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("vsScreen");
const __part = partHandle("vsScreen");
const __socket = partSocket("vsScreen");

Hooks.once("init", () => {
  __settings.register("lastConfig", {
    scope: "world", config: false, type: Object, default: defaultConfig()
  });
  __settings.register("presets", {
    scope: "world", config: false, type: Object, default: {}
  });
});

Hooks.once("ready", () => {
  __socket.on((msg) => {
    if (msg?.action === "play") playVS(msg.payload);
    else if (msg?.action === "stop") stopVS();
  });

  const api = {
    open: () => VSScreenConfig.show(),
    play: async (what, { broadcast = true } = {}) => {
      let cfg = what;
      if (typeof what === "string") {
        cfg = __settings.get("presets")[what];
        if (!cfg) return ui.notifications.warn(game.i18n.format("PRVS.Notify.PresetMissing", { name: what }));
      }
      cfg = normalizeConfig(cfg ?? {});
      const payload = await buildPayload(cfg);
      return broadcastPlay(payload, { broadcast });
    },
    stop: (opts) => broadcastStop(opts),
    presets: () => Object.keys(__settings.get("presets"))
  };
  __part.api = api;
});

Hooks.on("getSceneControlButtons", (controls) => {
  const tokens = controls.tokens;
  if (!tokens) return;
  tokens.tools.prvsScreen = {
    name: "prvsScreen",
    title: "PRVS.Control",
    icon: "fa-solid fa-bolt-lightning",
    order: Object.keys(tokens.tools).length,
    button: true,
    visible: game.user.isGM,
    onChange: () => VSScreenConfig.show()
  };
});

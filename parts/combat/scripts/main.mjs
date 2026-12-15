import { MOD, QUERY_NEXT_TURN, setting, isActive } from "./state.mjs";
import { patchSystem, registerFlowHooks, onNextTurnQuery, advanceRound, togglePass } from "./flow.mjs";
import { BattleHud } from "./hud.mjs";
import { registerTrackerHooks } from "./tracker.mjs";
import { registerChatHooks } from "./chat.mjs";
import { registerDockIntegration, registerDockHooks } from "./dock.mjs";
import { patchRecharge, registerRechargeCondition, registerRechargeSheet } from "./recharge.mjs";
import { patchMoves, registerMoveHooks } from "./moves.mjs";
import { registerRoundHooks } from "./rounds.mjs";
import { patchTrainerReset } from "./trainers.mjs";
import { registerEndPhaseHooks } from "./endphase.mjs";
import { patchReport, registerReportHooks, QUERY_REPORT, onReportQuery } from "./report.mjs";
import { registerMoveMenu, renderMoveMenu } from "./movemenu.mjs";
import { registerManeuverHooks, repairManeuvers } from "./maneuvers.mjs";
import { registerStatusChecks, registerStatusCardListeners } from "./statuschecks.mjs";
import { registerUndoHooks } from "./undo.mjs";
import { registerCollapseHooks } from "./collapse.mjs";
import { registerCleanupHooks } from "./cleanup.mjs";
import { patchStartAssistant } from "./assistant.mjs";
import { registerCarousel, renderCarousel } from "./carousel.mjs";
import { registerReactHooks } from "./react.mjs";
import { battleActions } from "./actions.mjs";
import { HOST_ID, partKeybindings, partHandle, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("combat");
const __keys = partKeybindings("combat");
const __part = partHandle("combat");

registerDockIntegration();

function isPokerole() {
  return game.system?.id === "pokerole";
}

function registerSettings() {
  const world = (key, type, def, extra = {}) => __settings.register(key, {
    name: `PKCOMBAT.Settings.${key}.Name`,
    hint: `PKCOMBAT.Settings.${key}.Hint`,
    scope: "world",
    config: true,
    type,
    default: def,
    onChange: () => { ui.combat?.render(); BattleHud.refresh(); },
    ...extra
  });

  world("smartTurns", Boolean, true);
  world("roundEndMode", String, "ask", {
    choices: {
      off: "PKCOMBAT.Settings.roundEndMode.off",
      ask: "PKCOMBAT.Settings.roundEndMode.ask",
      auto: "PKCOMBAT.Settings.roundEndMode.auto"
    }
  });
  world("idleRoundEnd", Boolean, true);
  world("reactionLimit", String, "warn", {
    choices: {
      off: "PKCOMBAT.Settings.reactionLimit.off",
      warn: "PKCOMBAT.Settings.reactionLimit.warn",
      block: "PKCOMBAT.Settings.reactionLimit.block"
    }
  });
  world("allowPass", Boolean, true);
  world("trainerRules", Boolean, true);
  world("statusChecks", Boolean, true);
  world("damageUndo", Boolean, true);
  world("startAssistant", Boolean, true);
  world("commandCheck", Boolean, true);
  __settings.register("reactPrompt", {
    name: "PKCOMBAT.Settings.reactPrompt.Name", hint: "PKCOMBAT.Settings.reactPrompt.Hint",
    scope: "client", config: true, type: String, default: "players",
    choices: { players: "PKCOMBAT.Settings.reactPrompt.players", all: "PKCOMBAT.Settings.reactPrompt.all", off: "PKCOMBAT.Settings.reactPrompt.off" }
  });
  world("combatCleanup", String, "ask", {
    choices: {
      ask: "PKCOMBAT.Settings.combatCleanup.ask",
      auto: "PKCOMBAT.Settings.combatCleanup.auto",
      off: "PKCOMBAT.Settings.combatCleanup.off"
    }
  });
  world("autoManeuver", Boolean, true);
  world("battleReport", Boolean, true);
  world("battleReportJournal", Boolean, true);
  world("battleReportPublic", Boolean, true);
  world("trainerEndPhase", Boolean, true);
  world("switchInitiative", Boolean, true);
  world("defaultBattleMode", String, "official", {
    choices: {
      official: "PKCOMBAT.Mode.official",
      wild: "PKCOMBAT.Mode.wild"
    }
  });
  world("recharge", Boolean, true);
  world("shieldMoves", Boolean, true);
  world("shieldProgression", String, "double", {
    choices: {
      double: "PKCOMBAT.Settings.shieldProgression.double",
      linear: "PKCOMBAT.Settings.shieldProgression.linear"
    }
  });
  world("chargeMoves", Boolean, true);
  world("timers", Boolean, true);
  world("roundEndSummary", Boolean, true);
  world("roundEndAlways", Boolean, false);
  world("chatRoundCards", Boolean, true);
  world("trackerEnhance", Boolean, true);
  world("trackerPanel", Boolean, true);
  world("dockPhase", Boolean, true, {
    onChange: () => import("./dock.mjs").then(m => m.renderDockPhase())
  });
  world("dockIcons", Boolean, true, {
    onChange: () => { ui.combatDock?.updateCombatants?.(); }
  });

  __settings.register("hudAutoOpen", {
    name: "PKCOMBAT.Settings.hudAutoOpen.Name",
    hint: "PKCOMBAT.Settings.hudAutoOpen.Hint",
    scope: "client", config: true, type: Boolean, default: false
  });
  __settings.register("turnNotify", {
    name: "PKCOMBAT.Settings.turnNotify.Name",
    hint: "PKCOMBAT.Settings.turnNotify.Hint",
    scope: "client", config: true, type: Boolean, default: true
  });
  for (const key of ["turnSound", "turnPan", "chatCollapse"]) {
    __settings.register(key, {
      name: `PKCOMBAT.Settings.${key}.Name`, hint: `PKCOMBAT.Settings.${key}.Hint`,
      scope: "client", config: true, type: Boolean, default: true
    });
  }
  __settings.register("ownCarousel", {
    name: "PKCOMBAT.Settings.ownCarousel.Name",
    hint: "PKCOMBAT.Settings.ownCarousel.Hint",
    scope: "world", config: true, type: String, default: "auto",
    choices: {
      auto: "PKCOMBAT.Settings.ownCarousel.auto",
      on: "PKCOMBAT.Settings.ownCarousel.on",
      off: "PKCOMBAT.Settings.ownCarousel.off"
    },
    onChange: () => renderCarousel()
  });
  __settings.register("portraitSource", {
    name: "PKCOMBAT.Settings.portraitSource.Name",
    hint: "PKCOMBAT.Settings.portraitSource.Hint",
    scope: "world", config: true, type: String, default: "auto",
    choices: {
      auto: "PKCOMBAT.Settings.portraitSource.auto",
      actor: "PKCOMBAT.Settings.portraitSource.actor",
      token: "PKCOMBAT.Settings.portraitSource.token"
    },
    onChange: () => { renderCarousel(); ui.combat?.render(); }
  });
  __settings.register("moveMenu", {
    name: "PKCOMBAT.Settings.moveMenu.Name",
    hint: "PKCOMBAT.Settings.moveMenu.Hint",
    scope: "client", config: true, type: String, default: "auto",
    choices: {
      auto: "PKCOMBAT.Settings.moveMenu.auto",
      on: "PKCOMBAT.Settings.moveMenu.on",
      off: "PKCOMBAT.Settings.moveMenu.off"
    },
    onChange: () => renderMoveMenu()
  });
  __settings.register("moveMenuTargetHint", {
    name: "PKCOMBAT.Settings.moveMenuTargetHint.Name",
    hint: "PKCOMBAT.Settings.moveMenuTargetHint.Hint",
    scope: "client", config: true, type: Boolean, default: true
  });
  __settings.register("moveMenuHideUi", {
    name: "PKCOMBAT.Settings.moveMenuHideUi.Name",
    hint: "PKCOMBAT.Settings.moveMenuHideUi.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => renderMoveMenu()
  });
  __settings.register("moveMenuView", {
    scope: "client", config: false, type: String, default: "moves",
    onChange: () => renderMoveMenu()
  });
  __settings.register("moveMenuPos", {
    scope: "client", config: false, type: Object, default: {},
    onChange: () => renderMoveMenu()
  });
  __settings.register("moveMenuCollapsed", {
    scope: "client", config: false, type: Boolean, default: false,
    onChange: () => renderMoveMenu()
  });
  __settings.register("trainerListStyle", {
    name: "PKCOMBAT.Settings.trainerListStyle.Name",
    hint: "PKCOMBAT.Settings.trainerListStyle.Hint",
    scope: "client", config: true, type: String, default: "compact",
    choices: {
      compact: "PKCOMBAT.Settings.trainerListStyle.compact",
      list: "PKCOMBAT.Settings.trainerListStyle.list"
    },
    onChange: () => { ui.combat?.render(); BattleHud.refresh(); }
  });
  __settings.register("trainerListCollapsed", {
    scope: "client", config: false, type: Boolean, default: false,
    onChange: () => { ui.combat?.render(); BattleHud.refresh(); }
  });
  __settings.register("hudPosition", {
    scope: "client", config: false, type: Object, default: {}
  });
}

Hooks.once("init", () => {
  if (!isPokerole()) return;
  registerSettings();
  registerRechargeCondition();

  foundry.applications.handlebars.loadTemplates([
    `modules/${HOST_ID}/parts/combat/templates/current.hbs`,
    `modules/${HOST_ID}/parts/combat/templates/legend.hbs`,
    `modules/${HOST_ID}/parts/combat/templates/badges.hbs`,
    `modules/${HOST_ID}/parts/combat/templates/tracker-panel.hbs`,
    `modules/${HOST_ID}/parts/combat/templates/hud.hbs`
  ]);

  CONFIG.queries ??= {};
  CONFIG.queries[QUERY_NEXT_TURN] = onNextTurnQuery;
  CONFIG.queries[QUERY_REPORT] = onReportQuery;

  const keys = {
    endTurn: () => battleActions.endTurn(),
    toggleMoveMenu: () => __settings.set("moveMenuCollapsed", !setting("moveMenuCollapsed")),
    rollInitiative: () => {
      const combat = game.combat;
      if (!combat) return;
      const ids = canvas.tokens.controlled
        .map(tk => combat.combatants.find(c => c.tokenId === tk.id))
        .filter(c => c?.isOwner && c.initiative === null).map(c => c.id);
      if (ids.length) combat.rollInitiative(ids);
    },
    panCurrent: () => {
      const token = game.combat?.combatant?.token?.object;
      if (token) canvas.animatePan({ x: token.center.x, y: token.center.y, duration: 300 });
    }
  };
  for (const [key, fn] of Object.entries(keys)) {
    __keys.register(key, {
      name: `PKCOMBAT.Keybind.${key}`,
      editable: [],
      onDown: () => { fn(); return true; }
    });
  }

  __keys.register("toggleHud", {
    name: "PKCOMBAT.Keybind.ToggleHud",
    editable: [{ key: "KeyK", modifiers: ["Shift"] }],
    onDown: () => { BattleHud.toggle(); return true; }
  });
});

Hooks.once("setup", () => {
  if (!isPokerole()) return;
  patchSystem();
  patchRecharge();
  registerRechargeSheet();
  patchMoves();
  patchTrainerReset();
  patchReport();
  registerFlowHooks();
  registerTrackerHooks();
  registerChatHooks();
  registerDockHooks();
  registerMoveHooks();
  registerRoundHooks();
  registerEndPhaseHooks();
  registerReportHooks();
  registerMoveMenu();
  registerManeuverHooks();
  registerStatusChecks();
  registerStatusCardListeners();
  registerUndoHooks();
  registerCollapseHooks();
  registerCleanupHooks();
  patchStartAssistant();
  registerReactHooks();
  registerCarousel();
});

Hooks.once("ready", () => {
  if (!isPokerole()) return;

  __part.api = {
    toggleHud: () => BattleHud.toggle(),
    endRound: () => advanceRound(game.combat, "manual"),
    togglePass,
    repairManeuvers
  };

  const refresh = foundry.utils.debounce(() => BattleHud.refresh(), 75);
  for (const hook of ["updateCombat", "updateCombatant", "createCombatant", "deleteCombatant",
    "updateActor", "updateToken", "canvasReady", "createCombat"]) {
    Hooks.on(hook, refresh);
  }

  const maybeOpen = () => {
    if (setting("hudAutoOpen") && isActive(game.combat) && !BattleHud.instance.rendered) {
      BattleHud.instance.render({ force: true });
    }
  };
  Hooks.on("updateCombat", (combat, changes) => {
    if (combat === game.combat && ("round" in changes || "active" in changes)) maybeOpen();
  });
  Hooks.on("deleteCombat", () => {
    if (!isActive(game.combat) && BattleHud.instance.rendered) BattleHud.instance.close();
    else refresh();
  });
  maybeOpen();
});

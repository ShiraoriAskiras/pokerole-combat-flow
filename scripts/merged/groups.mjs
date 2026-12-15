export const GROUPS = {
  "visible": [],
  "groups": [
    {
      "id": "flow",
      "icon": "fa-solid fa-arrows-rotate",
      "label": {
        "de": "Kampfablauf",
        "en": "Battle flow"
      },
      "keys": [
        "smartTurns",
        "roundEndMode",
        "idleRoundEnd",
        "reactionLimit",
        "allowPass",
        "trainerRules",
        "trainerEndPhase",
        "switchInitiative",
        "defaultBattleMode",
        "startAssistant",
        "combatCleanup",
        "autoManeuver"
      ]
    },
    {
      "id": "rules",
      "icon": "fa-solid fa-scale-balanced",
      "label": {
        "de": "Regeln & Automatik",
        "en": "Rules & automation"
      },
      "keys": [
        "statusChecks",
        "damageUndo",
        "commandCheck",
        "reactPrompt",
        "recharge",
        "shieldMoves",
        "shieldProgression",
        "chargeMoves",
        "timers"
      ]
    },
    {
      "id": "report",
      "icon": "fa-solid fa-scroll",
      "label": {
        "de": "Berichte, Chat & Hinweise",
        "en": "Reports, chat & notices"
      },
      "keys": [
        "battleReport",
        "battleReportJournal",
        "battleReportPublic",
        "roundEndSummary",
        "roundEndAlways",
        "chatRoundCards",
        "chatCollapse",
        "turnNotify",
        "turnSound"
      ]
    },
    {
      "id": "display",
      "icon": "fa-solid fa-display",
      "label": {
        "de": "Anzeige",
        "en": "Display"
      },
      "keys": [
        "trackerEnhance",
        "trackerPanel",
        "dockPhase",
        "dockIcons",
        "hudAutoOpen",
        "turnPan",
        "ownCarousel",
        "portraitSource",
        "moveMenu",
        "moveMenuTargetHint",
        "moveMenuHideUi",
        "trainerListStyle"
      ]
    },
    {
      "id": "wille",
      "icon": "fa-solid fa-fire",
      "label": {
        "de": "Wille",
        "en": "Will"
      },
      "parts": [
        "wille"
      ]
    },
    {
      "id": "vs",
      "icon": "fa-solid fa-bolt-lightning",
      "label": {
        "de": "VS-Screen",
        "en": "VS Screen"
      },
      "parts": [
        "vsScreen"
      ]
    }
  ],
  "fallback": {
    "id": "more",
    "icon": "fa-solid fa-ellipsis",
    "label": {
      "de": "Weitere Einstellungen",
      "en": "More settings"
    }
  }
};

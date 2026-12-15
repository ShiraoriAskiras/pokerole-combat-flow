import { MOD, setting } from "./state.mjs";
import { buildBattleContext } from "./context.mjs";
import { battleActions } from "./actions.mjs";
import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("combat");

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class BattleHud extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "pokerole-combat-hud",
    classes: ["pkc-hud"],
    tag: "section",
    window: {
      title: "PKCOMBAT.HUD.Title",
      icon: "fa-solid fa-swords",
      minimizable: true,
      resizable: false
    },
    position: { width: 300, height: "auto" },
    actions: {
      endTurn: (e, t) => battleActions.endTurn(e, t),
      pass: (e, t) => battleActions.pass(e, t),
      togglePass: (e, t) => battleActions.togglePass(e, t),
      toggleReaction: (e, t) => battleActions.toggleReaction(e, t),
      removeRecharge: (e, t) => battleActions.removeRecharge(e, t),
      cancelCharge: (e, t) => battleActions.cancelCharge(e, t),
      addTimer: (e, t) => battleActions.addTimer(e, t),
      removeTimer: (e, t) => battleActions.removeTimer(e, t),
      toggleMode: (e, t) => battleActions.toggleMode(e, t),
      togglePosition: (e, t) => battleActions.togglePosition(e, t),
      linkTrainer: (e, t) => battleActions.linkTrainer(e, t),
      endTrainerTurn: (e, t) => battleActions.endTrainerTurn(e, t),
      toggleTrainers: (e, t) => battleActions.toggleTrainers(e, t),
      finishPhase: (e, t) => battleActions.finishPhase(e, t),
      prevTurn: (e, t) => battleActions.prevTurn(e, t),
      endRound: (e, t) => battleActions.endRound(e, t),
      focus: (e, t) => battleActions.focus(e, t)
    }
  };

  static PARTS = {
    body: { template: `modules/${HOST_ID}/parts/combat/templates/hud.hbs` }
  };

  static #instance;
  static get instance() {
    if (!this.#instance) this.#instance = new this();
    return this.#instance;
  }

  constructor(options = {}) {
    const stored = setting("hudPosition") ?? {};
    const position = {
      left: Number.isFinite(stored.left) ? stored.left : Math.max(window.innerWidth - 650, 100),
      top: Number.isFinite(stored.top) ? stored.top : 80
    };
    super(foundry.utils.mergeObject({ position }, options));
  }

  static toggle() {
    const hud = this.instance;
    if (hud.rendered) hud.close();
    else hud.render({ force: true });
  }

  static refresh() {
    const hud = this.#instance;
    if (hud?.rendered) hud.render();
  }

  setPosition(position) {
    const result = super.setPosition(position);
    if (this.rendered && result) this.#savePosition(result);
    return result;
  }

  #savePosition = foundry.utils.debounce(pos => {
    __settings.set("hudPosition", { left: pos.left, top: pos.top });
  }, 500);

  async _prepareContext() {
    return buildBattleContext(game.combat);
  }
}

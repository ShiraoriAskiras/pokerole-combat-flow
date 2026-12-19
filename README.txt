Pokérole – Combat Flow
by Shiraori Askiras · Foundry VTT V13–V14 · Pokérole system 0.6.8+ · English / German

Makes the Pokérole battle flow easy to follow: rounds, actions, reactions,
trainers, a move menu, Will and a VS screen. Every feature can be switched off.

Support my work: https://ko-fi.com/shiraori_askiras

INSTALL
Paste this manifest URL into Foundry (Add-on Modules → Install Module):
https://github.com/ShiraoriAskiras/pokerole-combat-flow/releases/latest/download/module.json

BATTLE FLOW
- Panel in the combat tracker: round, pass, whose turn it is, actions left and
  required successes for the next action.
- Rounds with several passes through the initiative; one reaction per turn
  (display, warn or block).
- Recharge, Charge Moves, Shield Move streaks and round timers (e.g. Fire Spin)
  are tracked; an end-of-round checklist posts what's due.
- Turn-start checks for Sleep, Confusion, In Love, Burn and Frozen.
- Undo button for applied damage.
- Automatic end of round when nobody can act any more.

TRAINERS
- Official and wild battles. Trainers act during their Pokémon's turns and get
  a trainer phase before the round ends (free switching, items, entering the
  fray). Command roll when commanding 3+ Pokémon.

MOVE MENU
A game-style move menu at the bottom of the screen for your active Pokémon:
moves in type colours, maneuvers and items; click to use.

MORE
- Combat start assistant (GM), "your turn" notice, reaction prompt with Clash
  and Evade buttons, battle report journal when the combat ends.
- Own carousel tracker, or icons for theripper93's Carousel Combat Tracker.

WILLPOWER (rulebook p. 28)
- Pushing Fate: before Accuracy, Clash and Evade rolls, spend Will for an
  automatic success (not on damage rolls). These successes cannot be removed:
  penalties (pain, low accuracy, lowered accuracy) only reduce rolled
  successes. Max. Will per roll is a setting.
- Take your chances: 1 Will gives one reroll of a failed die on every action
  roll for the rest of the round (not on damage or chance dice rolls). Each
  die can only be rerolled once. The rerolls are entered in the roll dialog
  automatically; you can buy them in the dialog or after a roll. Not in the
  same round as Pushing Fate.
- Optional: classic mode (1 Will per rerolled die), the trainer paying Will
  for its Pokémon, rerolls on damage rolls, rerolling already rerolled dice.

VS SCREEN
A battle intro like the big trainer battles in the games: up to 7 trainers
and Pokémon per side, title, colours, music. Lightning button in the token
controls; presets for gym battles.

MACROS
game.modules.get("pokerole-combat-flow").api  (combat functions, .wille, .vsScreen)

// Snapshots, selection previews and connection updates must not replay haptics.
export function createTurnNotifier({ show, hide, vibrate }) {
  let key, moves = [], playable = false, pendingVibration = false;
  return {
    update(next) {
      const sameGame = key === next.key;
      const changed = !sameGame || moves.length !== next.moves.length || moves.some((move, i) => move !== next.moves[i]);
      const appended = sameGame && next.moves.length > moves.length && moves.every((move, i) => move === next.moves[i]);
      const lastPlayer = (next.moves.length - 1) % 2 + 1;
      if (changed) pendingVibration = appended && (next.local || lastPlayer !== next.human);
      const canPlay = next.available && !next.ended && (next.local || next.turn === next.human);
      if (!next.visible || !canPlay || changed) hide();
      if (next.visible && pendingVibration) {
        vibrate();
        pendingVibration = false;
      }
      if (next.visible && canPlay && (changed || !playable)) {
        show(next.local ? `Đến lượt ${next.turn === 1 ? 'X' : 'O'}` : 'Đến lượt bạn', next.turn);
      }
      key = next.key;
      moves = [...next.moves];
      playable = next.visible && canPlay;
    },
    reset() {
      key = undefined; moves = []; playable = false; pendingVibration = false;
      hide();
    },
  };
}

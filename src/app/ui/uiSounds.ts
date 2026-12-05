// Interface sounds — the original's ADOPT_WAVE/PlayUISound set mapped onto
// the sound queue's dedicated 'ui' channel. Call sites pass the wav's
// basename under public/snd/ ('cover', 'sectool', 'recframe', ...); the
// queue lazily fetches, decodes, and plays it through the master gain so
// the studio volume slider and mute toggle apply to UI sounds too.
import { appState } from '../appState.ts';

/** Every UI wav in use — play()/loop() args plus the clickSound/openSound/
 *  stepSound fields elements set. warm() decodes them all on the first
 *  gesture so a click never waits on a fetch+decode; keep in sync when
 *  adding sounds. */
const NAMES = ['acesory', 'brwzbtn', 'brwzpic', 'cancel', 'cbackr', 'cbacks',
  'costume', 'cover', 'cut', 'dropdn', 'dropsn', 'ezlopen', 'fnew', 'fsave',
  'fsaveas', 'gemtip', 'gofrstf', 'gofrsts', 'golastf', 'golasts', 'gonextf', 'gonexts',
  'goprevf', 'goprevs', 'grabsn', 'ilglclk', 'mike', 'move', 'move1', 'moveall',
  'nukesn', 'ok', 'mapopen', 'pagedn', 'pageup', 'pbrowse', 'pfopen', 'play', 'pselect',
  'random', 'recframe', 'redo', 'remactr', 'remaftr', 'rembfr', 'remwbox',
  'rotate', 'rplay', 'rswitch', 'sact', 'sectool', 'sfreeze', 'sloop',
  'splay', 'spin', 'splot', 'squash', 'stateoff', 'stateon', 'stretch',
  'systepb', 'systepf', 'tbkopen', 'tbpageb1', 'tbpageb2', 'tbpagef1', 'tbpagef2',
  'undo', 'wbgclr', 'wcolor', 'wfont', 'wscroff', 'wscron', 'wsize', 'wstyle'];

/** Interface-sound facade — `play` one-shots, `loop` repeats until `stop`,
 *  `stop` ends a held tool sound (rotate drone, recording tick). All calls
 *  are safe before the sound queue exists or while muted — they're no-ops. */
class UiSounds {
  _warmed = false;
  /** One-shot interface sound — button clicks, opens, picks, tool applies. */
  play(name: string) { this._warm(); appState.soundQueue?.playUi(name); }
  /** Loop an interface sound until `stop()` — rotate/transform drones. */
  loop(name: string) { this._warm(); appState.soundQueue?.playUi(name, { loop: true }); }
  /** Stop the current interface sound — end a held loop on release. */
  stop() { appState.soundQueue?.stopUi(); }
  /** Decode every UI wav in the background — the AudioContext needs a
   *  gesture to exist, and a play/loop call is exactly that. */
  _warm() {
    if (this._warmed) return;
    this._warmed = true;
    for (const n of NAMES) appState.soundQueue?.warmUi?.(n);
  }
}

export const uiSounds = new UiSounds();

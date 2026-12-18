export interface QuizStartInterstitialOptions {
  /** Analytics placement. Both paths use the same native ad unit. */
  placement?: 'quiz_post_results_interstitial';
  /**
   * Optional quiz event identifier. Allows repeat daily quiz players to see a
   * quiz interstitial on later distinct events once the cooldown elapses,
   * while never repeating within the same quiz event.
   */
  eventId?: string;
  /**
   * Runs after a loaded interstitial passes the cancellation check and
   * before native presentation. Hosts cover their interactive screen
   * with a short "ad break" notice here, so the ad never appears under a
   * finger that was about to tap a button. Cancellation is checked again
   * once it resolves; a rejection abandons the load.
   */
  beforePresent?: () => Promise<void>;
  /**
   * Polled before presenting a loaded interstitial. When it returns true the
   * load is abandoned as `skipped` instead of showing an ad over live play
   * or an unmounted lobby.
   */
  isCancelled?: () => boolean;
  /**
   * Invoked when a presented interstitial closes so hosts can remount
   * banner slots withheld while the full-screen ad owned the screen.
   */
  onClosed?: () => void;
  /**
   * Invoked synchronously when LOADED claims the attempt and presentation
   * begins, before the show() bridge round-trip resolves. Hosts claim
   * fullscreen ownership here so a start boundary landing in that window
   * holds instead of starting behind the presenting ad.
   */
  onPresenting?: () => void;
}

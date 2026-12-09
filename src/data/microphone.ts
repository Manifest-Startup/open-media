/**
 * Who holds the microphone right now. Dictation takes it while recording; anything that would
 * change the audio session (the message tones) checks here first and stays quiet meanwhile.
 */
let holders = 0;

export function microphoneInUse(inUse: boolean): void {
  holders = Math.max(0, holders + (inUse ? 1 : -1));
}

export function microphoneBusy(): boolean {
  return holders > 0;
}

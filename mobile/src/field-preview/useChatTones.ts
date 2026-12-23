import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";
import { setAudioModeAsync, useAudioPlayer } from "expo-audio";
import type { Message } from "../../field-preview/messaging";
import { voicePlaying } from "./ChatMedia";
import { advanceTones, initialToneState } from "./toneRules";

/** Caller must include voice playback, recording and covered UI in quiet. Remount for a new thread. */
export function useChatTones(
  messages: Message[],
  enabled: boolean,
  quiet: boolean,
): () => void {
  const sent = useAudioPlayer(require("./chat-sent.wav"), {
    keepAudioSessionActive: false,
  });
  const received = useAudioPlayer(require("./chat-received.wav"), {
    keepAudioSessionActive: false,
  });
  const state = useRef(initialToneState());
  const latest = useRef({ messages, enabled, quiet });
  latest.current = { messages, enabled, quiet };
  const alive = useRef(true),
    pending = useRef(false),
    generation = useRef(0),
    lastCue = useRef(0);
  const allowed = useCallback(
    () =>
      alive.current &&
      latest.current.enabled &&
      !latest.current.quiet &&
      !voicePlaying() &&
      AppState.currentState === "active",
    [],
  );
  const stop = useCallback(() => {
    generation.current++;
    try {
      sent.pause();
      received.pause();
    } catch {
      /* A released player needs no cleanup. */
    }
  }, [sent, received]);
  const play = useCallback(
    async (player: typeof sent) => {
      if (
        !allowed() ||
        pending.current ||
        sent.playing ||
        received.playing ||
        Date.now() - lastCue.current < 300
      )
        return;
      pending.current = true;
      const version = generation.current;
      const valid = () => allowed() && version === generation.current;
      try {
        // Never request exclusive focus, change volume or disable an active recording session.
        await setAudioModeAsync({
          playsInSilentMode: false,
          interruptionMode: "mixWithOthers",
          shouldPlayInBackground: false,
        });
        if (!valid()) return;
        await player.seekTo(0);
        if (!valid() || !player.isLoaded) return;
        lastCue.current = Date.now();
        player.play();
      } catch {
        /* Optional feedback must never affect a confirmed message. */
      } finally {
        pending.current = false;
      }
    },
    [allowed, sent, received],
  );
  useEffect(() => {
    alive.current = true;
    const subscription = AppState.addEventListener("change", () => {
      stop();
      const current = latest.current;
      // Rebaseline on both background and resume; never replay a queued arrival.
      state.current = advanceTones(
        { ...state.current, allowed: false },
        current.messages,
        {
          enabled: current.enabled,
          quiet: current.quiet,
          active: AppState.currentState === "active",
          now: Date.now(),
        },
      ).state;
    });
    return () => {
      alive.current = false;
      subscription.remove();
      stop();
    };
  }, [stop]);
  useEffect(() => {
    if (!enabled || quiet) stop();
    const next = advanceTones(state.current, messages, {
      enabled,
      quiet,
      active: AppState.currentState === "active",
      now: Date.now(),
    });
    state.current = next.state;
    if (next.receive) void play(received);
  }, [messages, enabled, quiet, play, received, stop]);
  return useCallback(() => {
    void play(sent);
  }, [play, sent]);
}

import React, { useLayoutEffect, useSyncExternalStore } from "react";
import { Alert, AppState, Modal, View } from "react-native";

// Native modals render above the account screen's privacy overlay.
function subscribe(change: () => void) {
  const sub = AppState.addEventListener("change", change);
  return () => sub.remove();
}
function active() {
  return AppState.currentState === "active";
}
export function PrivateSheet({
  children,
  ...props
}: React.ComponentProps<typeof Modal>) {
  const visible = useSyncExternalStore(subscribe, active, () => false);
  return (
    <Modal {...props}>
      {visible ? (
        children
      ) : (
        <View style={{ flex: 1, backgroundColor: "#162339" }} />
      )}
    </Modal>
  );
}

// Only user navigation can ask to discard a draft. Session lock and access
// revocation always clear the workspace immediately, even while an alert is up.
export type ExitGuard = React.MutableRefObject<
  ((leave: () => void) => void) | null
>;
export function useExitGuard(
  ref: ExitGuard | undefined,
  dirty: boolean,
  busy: boolean,
) {
  useLayoutEffect(() => {
    if (!ref) return;
    let current = true;
    ref.current = (leave) => {
      if (busy) {
        Alert.alert(
          "Saving changes",
          "Wait for the save to finish before leaving.",
        );
        return;
      }
      if (!dirty) {
        leave();
        return;
      }
      Alert.alert(
        "Discard unsaved changes?",
        "Leaving will clear your unsent messages and unfinished forms.",
        [
          { text: "Keep editing", style: "cancel" },
          {
            text: "Discard",
            style: "destructive",
            onPress: () => {
              if (current && active()) leave();
            },
          },
        ],
      );
    };
    return () => {
      current = false;
      ref.current = null;
    };
  }, [ref, dirty, busy]);
}

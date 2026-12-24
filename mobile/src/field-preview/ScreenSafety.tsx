import React, {
  createContext,
  useContext,
  useLayoutEffect,
  useSyncExternalStore,
} from "react";
import { Alert, AppState, Modal, View } from "react-native";

// Fixtures without an account gate remain usable. Native sheets must wait for
// both foreground and freshly verified account access before revealing content.
export const PrivacyReady = createContext(true);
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
  preservePicker = false,
  ...props
}: React.ComponentProps<typeof Modal> & { preservePicker?: boolean }) {
  const foreground = useSyncExternalStore(subscribe, active, () => false);
  const ready = useContext(PrivacyReady);
  const visible = foreground && ready;
  return (
    <Modal {...props}>
      {/* Keep the profile editor mounted while the native picker has focus.
          Hide its entire subtree, including from accessibility, until return. */}
      {preservePicker && (visible || systemPickerPending()) ? (
        <View
          accessibilityElementsHidden={!visible}
          importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
          style={{ flex: 1, display: visible ? "flex" : "none" }}
        >
          {children}
        </View>
      ) : visible ? (
        children
      ) : null}
      {!visible && <View style={{ flex: 1, backgroundColor: "#162339" }} />}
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
        "You’ll lose changes that haven’t been saved, including unsent attachments.",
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

// Android's system picker may briefly background the activity. The account
// remains masked and the exception expires even if the OS never responds.
let handoffUntil = 0;
export function systemPickerPending() {
  return Date.now() < handoffUntil;
}
export async function withSystemPicker<T>(
  run: () => Promise<T>,
  expired?: (result: T) => void,
): Promise<T> {
  if (!active() || systemPickerPending()) throw Error("BUSY");
  const until = Date.now() + 90000;
  handoffUntil = until;
  try {
    const result = await run();
    if (!active())
      await new Promise<void>((resolve) => {
        const sub = AppState.addEventListener("change", (state) => {
          if (state === "active") {
            clearTimeout(timer);
            sub.remove();
            resolve();
          }
        });
        const timer = setTimeout(() => {
          sub.remove();
          resolve();
        }, 1500);
      });
    if (!active() || Date.now() >= until || handoffUntil !== until) {
      expired?.(result);
      throw Error("ACCESS");
    }
    return result;
  } finally {
    if (handoffUntil === until) handoffUntil = 0;
  }
}

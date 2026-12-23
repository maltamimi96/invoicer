import React from "react";
import {
  ActivityIndicator,
  Image,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";

export default function BrandLoading({
  label = "Opening Kirei",
}: {
  label?: string;
}) {
  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <View pointerEvents="none" style={styles.top} />
      <View pointerEvents="none" style={styles.bottom} />
      <Image
        source={require("./kirei-logo-reverse.png")}
        accessibilityLabel="Kirei HQ"
        style={styles.wordmark}
        resizeMode="contain"
      />
      <View style={styles.status}>
        <ActivityIndicator color="#95baff" size="small" />
        <Text style={styles.label} accessibilityLiveRegion="polite">
          {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#162339",
    overflow: "hidden",
  },
  wordmark: { width: 198, maxWidth: "70%", height: 42 },
  status: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 28,
    gap: 10,
  },
  label: { fontSize: 14, fontWeight: "500", color: "#d4e3fc" },
  top: {
    position: "absolute",
    right: -128,
    top: -152,
    width: 320,
    height: 320,
    transform: [{ rotate: "45deg" }],
    backgroundColor: "#1d3050",
  },
  bottom: {
    position: "absolute",
    left: -160,
    bottom: -190,
    width: 330,
    height: 330,
    transform: [{ rotate: "45deg" }],
    borderWidth: 36,
    borderColor: "#1d3050",
  },
});

import React, { useState } from "react";
import { Image, View, Text } from "react-native";
export default function BusinessLogo({
  business,
  size = 46,
}: {
  business: { name: string; logo_url?: string | null };
  size?: number;
}) {
  const [failed, fail] = useState("");
  const uri = business.logo_url;
  const initials = business.name
    .trim()
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <View
      style={{
        height: size,
        width: size + 10,
        borderRadius: 13,
        backgroundColor: "white",
        borderWidth: 1,
        borderColor: "#dce5f0",
        justifyContent: "center",
        alignItems: "center",
        overflow: "hidden",
      }}
    >
      {uri && failed !== uri ? (
        <Image
          key={uri}
          accessibilityLabel={business.name + " logo"}
          source={{ uri, cache: "reload" }}
          resizeMode="contain"
          style={{ width: size + 4, height: size - 6 }}
          onError={() => fail(uri)}
        />
      ) : (
        <Text style={{ fontSize: 16, fontWeight: "800", color: "#162339" }}>
          {initials}
        </Text>
      )}
    </View>
  );
}

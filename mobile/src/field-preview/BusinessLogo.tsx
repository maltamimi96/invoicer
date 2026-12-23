import React, { useEffect, useState } from "react";
import { Image, View } from "react-native";
import { SvgCss } from "react-native-svg/css";
import { boundedLogo, maxLogoSize, staticLogo } from "../../field-preview/logo";

// URI is restricted to the configured public logos bucket by accountBusinesses.
function Artwork({
  uri,
  size,
  name,
}: {
  uri?: string;
  size: number;
  name: string;
}) {
  const [failed, fail] = useState(false);
  const [xml, setXml] = useState<string | null>(null);
  const vector = !!uri && /\.svg(?:[?#]|$)/i.test(uri);
  useEffect(() => {
    if (!vector || !uri) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    async function load(url: string) {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Range: "bytes=0-" + maxLogoSize },
        credentials: "omit",
        redirect: "error",
      });
      if (!res.ok || !boundedLogo(res.headers.get("content-length"))) return;
      const safe = staticLogo(await res.text());
      if (!controller.signal.aborted) setXml(safe);
    }
    void load(uri)
      .catch(() => {})
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [uri, vector]);
  const fallback = (
    <Image
      source={require("./mark.png")}
      accessibilityLabel={name}
      resizeMode="contain"
      style={{ width: size * 0.64, height: size * 0.64 }}
    />
  );
  if (!uri || failed) return fallback;
  const dimensions = { width: size + 6, height: size - 6 };
  if (vector)
    return xml ? (
      <SvgCss
        xml={xml}
        {...dimensions}
        preserveAspectRatio="xMidYMid meet"
        fallback={fallback}
        onError={() => {}}
      />
    ) : (
      fallback
    );
  return (
    <Image
      accessibilityLabel={name + " logo"}
      source={{ uri }}
      resizeMode="contain"
      style={dimensions}
      onError={() => fail(true)}
    />
  );
}

export default function BusinessLogo({
  business,
  size = 46,
}: {
  business: { name: string; logo_url?: string | null };
  size?: number;
}) {
  return (
    <View
      accessible
      accessibilityLabel={business.name}
      style={{
        height: size,
        width: size + 12,
        borderRadius: 13,
        backgroundColor: "white",
        borderWidth: 1,
        borderColor: "#dce5f0",
        justifyContent: "center",
        alignItems: "center",
        overflow: "hidden",
      }}
    >
      <Artwork
        key={business.logo_url || business.name}
        uri={business.logo_url || undefined}
        name={business.name}
        size={size}
      />
    </View>
  );
}

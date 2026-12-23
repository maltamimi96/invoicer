import type { SupabaseClient } from "@supabase/supabase-js";

// Only the result of rasterising the cropped preview is persisted. Never
// submit a source URI, an original picker file, metadata or a public URL.
export function thumbnail(raw: string) {
  if (typeof raw !== "string" || raw.length > 365000) throw Error("IMAGE");
  const png = raw.replace(/[\r\n]/g, "");
  if (
    !png.startsWith("iVBORw0KGgoAAAANSUhEUg") ||
    png.length < 60 ||
    png.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(png) ||
    (png.length / 4) * 3 -
      (png.endsWith("==") ? 2 : png.endsWith("=") ? 1 : 0) >
      262144
  )
    throw Error("IMAGE");
  // Decode only the first 24 bytes (through the PNG dimensions). Hermes
  // need not supply a browser atob() global or decode the complete image.
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const header = new DataView(new ArrayBuffer(24));
  for (let i = 0; i < 32; i += 4) {
    const word = Array.from(png.slice(i, i + 4)).reduce(
      (n, c) => n * 64 + alphabet.indexOf(c),
      0,
    );
    const offset = (i / 4) * 3;
    header.setUint8(offset, word >>> 16);
    header.setUint8(offset + 1, word >>> 8);
    header.setUint8(offset + 2, word);
  }
  const width = header.getUint32(16);
  if (!width || width > 512 || width !== header.getUint32(20))
    throw Error("IMAGE");
  return png;
}

export function portraitAPI(
  client: SupabaseClient,
  uid: string,
  business: string,
  current: () => boolean,
) {
  function active() {
    if (!current()) throw Error("ACCESS");
  }
  const table = () => {
    active();
    return client.from("field_member_portraits");
  };
  return {
    uid,
    business,
    async index() {
      const { data } = await table()
        .select("user_id,updated_at")
        .eq("business_id", business)
        .throwOnError();
      active();
      return new Map<string, string>(
        data.map((p) => [p.user_id, p.updated_at]),
      );
    },
    async read(id: string, version: string) {
      const { data } = await table()
        .select("png_base64")
        .eq("business_id", business)
        .eq("user_id", id)
        .eq("updated_at", version)
        .maybeSingle()
        .throwOnError();
      active();
      if (!data) throw Error("ACCESS");
      return "data:image/png;base64," + thumbnail(data.png_base64);
    },
    async save(raw: string | null) {
      const q =
        raw === null
          ? table().delete().eq("business_id", business).eq("user_id", uid)
          : table().upsert(
              {
                business_id: business,
                user_id: uid,
                png_base64: thumbnail(raw),
              },
              { onConflict: "business_id,user_id" },
            );
      const { data } = await q
        .select("business_id,user_id")
        .single()
        .throwOnError();
      active();
      if (data.business_id !== business || data.user_id !== uid)
        throw Error("ACCESS");
    },
  };
}
export type PortraitAPI = ReturnType<typeof portraitAPI>;
